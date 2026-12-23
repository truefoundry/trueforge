/**
 * Backend-agnostic behavioural contract for IAccessControlStore.
 * Runs under jest against a fresh store per test (see backend test files).
 */
import { AgentSpecSchema, type ISessionStore, type Subject } from '@truefoundry/trueforge-core/agent-session';
import type { IAccessControlStore, StoredGrantSubject } from '../../src/db/accessControlStore';
import type { WithTransaction } from '../../src/db/transaction';
import { ROLE_GRANT_MAX_RESOURCE_IDS } from '../../src/schemas/roles';

const TENANT = 'default';
const OTHER_TENANT = 'other-tenant';
const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

const OWNER: Subject = { subject_id: 'owner', subject_type: 'user', subject_display_name: 'Owner' };
const SPEC = AgentSpecSchema.parse({
  model: { type: 'fixed', name: 'test-provider/test-model' },
  instructions: 'test',
});

export interface AccessControlStoreContractEnv<TTransaction> {
  store: IAccessControlStore<TTransaction>;
  withTransaction: WithTransaction<TTransaction>;
  seedSession: (input: { tenant_id: string; session_id: string }) => Promise<void>;
  deleteSession: (input: { tenant_id: string; session_id: string }) => Promise<void>;
  /** Inserts a raw `access_control` row, for resources without a grant writer. */
  seedRoleGrant: (
    input: { tenant_id: string; resource_type: string; resource_id: string; role: string } & StoredGrantSubject,
  ) => Promise<void>;
}

/** Session seeding through the backend's real session store. */
export function sessionSeeding<TTransaction>(
  sessionStore: ISessionStore<TTransaction>,
): Pick<AccessControlStoreContractEnv<TTransaction>, 'seedSession' | 'deleteSession'> {
  return {
    async seedSession({ tenant_id, session_id }) {
      await sessionStore.createSession({
        tenant_id,
        session_id,
        created_by_subject: OWNER,
        agent: { type: 'inline', spec: SPEC },
        custom: null,
        metadata: {},
        external_id: null,
        source: null,
      });
    },
    async deleteSession({ tenant_id, session_id }) {
      await sessionStore.deleteSession({ tenant_id, session_id });
    },
  };
}

function user(subject_id: string) {
  return { subject_type: 'user' as const, subject_id };
}

function tenant(subject_id: string) {
  return { subject_type: 'tenant' as const, subject_id };
}

export function runAccessControlStoreContractSuite<TTransaction>(
  getEnv: () => AccessControlStoreContractEnv<TTransaction>,
): void {
  async function grant(session_id: string, subjects: ReturnType<typeof user | typeof tenant>[]) {
    await getEnv().store.createAccessGrants({ tenant_id: TENANT, session_id, subjects });
  }

  async function subjectIds(session_id: string): Promise<string[]> {
    const grants = await getEnv().store.listAccessGrants({ tenant_id: TENANT, session_ids: [session_id] });
    return grants.map(record => record.subject_id);
  }

  it('creates grants and lists them with an ISO-UTC timestamp', async () => {
    const { store, seedSession } = getEnv();
    await seedSession({ tenant_id: TENANT, session_id: 's1' });

    await grant('s1', [user('alice'), user('bob')]);

    const listed = await store.listAccessGrants({ tenant_id: TENANT, session_ids: ['s1'] });
    expect(listed.map(record => record.subject_id)).toEqual(['alice', 'bob']);
    for (const record of listed) {
      expect(record).toMatchObject({ tenant_id: TENANT, session_id: 's1', subject_type: 'user' });
      expect(record.created_at).toMatch(ISO_UTC);
    }
  });

  it('creating an existing grant keeps the original', async () => {
    const { store, seedSession } = getEnv();
    await seedSession({ tenant_id: TENANT, session_id: 's1' });
    await grant('s1', [user('alice')]);
    const original = await store.listAccessGrants({ tenant_id: TENANT, session_ids: ['s1'] });

    await grant('s1', [user('alice')]);

    expect(await store.listAccessGrants({ tenant_id: TENANT, session_ids: ['s1'] })).toEqual(original);
  });

  it('deletes the listed subjects in one call and ignores ones without a grant', async () => {
    const { store, seedSession } = getEnv();
    await seedSession({ tenant_id: TENANT, session_id: 's1' });
    await grant('s1', [user('alice'), user('bob'), user('carol')]);

    await store.deleteAccessGrants({
      tenant_id: TENANT,
      session_id: 's1',
      subjects: [user('alice'), user('carol'), user('nobody')],
    });

    expect(await subjectIds('s1')).toEqual(['bob']);
  });

  it('deleting the session removes its grants', async () => {
    const { seedSession, deleteSession } = getEnv();
    await seedSession({ tenant_id: TENANT, session_id: 's1' });
    await grant('s1', [user('alice')]);

    await deleteSession({ tenant_id: TENANT, session_id: 's1' });

    expect(await subjectIds('s1')).toEqual([]);
  });

  it('scopes grants to the tenant', async () => {
    const { store, seedSession } = getEnv();
    await seedSession({ tenant_id: TENANT, session_id: 's1' });
    await grant('s1', [user('alice')]);

    expect(await store.listAccessGrants({ tenant_id: OTHER_TENANT, session_ids: ['s1'] })).toEqual([]);
    await store.deleteAccessGrants({ tenant_id: OTHER_TENANT, session_id: 's1', subjects: [user('alice')] });
    expect(await subjectIds('s1')).toEqual(['alice']);
  });

  it('lists the resources granted to a subject with one of the given roles', async () => {
    const { store } = getEnv();
    const roleGrant = (resource_id: string, role: 'agent-access' | 'agent-session-viewer' | 'agent-manager') => ({
      resource_type: 'agent',
      resource_id,
      subject: user('alice'),
      role,
    });
    await store.createRoleGrants({
      tenant_id: TENANT,
      grants: [
        roleGrant('a1', 'agent-access'),
        roleGrant('a2', 'agent-session-viewer'),
        roleGrant('a3', 'agent-manager'),
      ],
    });

    const granted = (roles: ('agent-session-viewer' | 'agent-manager')[], subject = user('alice')) =>
      store.listGrantedResourceIdsByRoles({ tenant_id: TENANT, resource_type: 'agent', roles, subjects: [subject] });

    expect(await granted(['agent-session-viewer'])).toEqual(['a2']);
    expect((await granted(['agent-session-viewer', 'agent-manager'])).sort()).toEqual(['a2', 'a3']);
    expect(await granted([])).toEqual([]);
    expect(await granted(['agent-manager'], user('bob'))).toEqual([]);
  });

  it('lists the agents granted to a subject with a role that allows the action', async () => {
    const { store } = getEnv();
    const roleGrant = (resource_id: string, role: 'agent-access' | 'agent-manager') => ({
      resource_type: 'agent',
      resource_id,
      subject: user('alice'),
      role,
    });
    await store.createRoleGrants({
      tenant_id: TENANT,
      grants: [roleGrant('a1', 'agent-access'), roleGrant('a2', 'agent-manager')],
    });

    const granted = (action: 'USE' | 'MANAGE', subject = user('alice')) =>
      store.listGrantedResourceIds({ tenant_id: TENANT, resource_type: 'agent', action, subjects: [subject] });

    expect((await granted('USE')).sort()).toEqual(['a1', 'a2']);
    expect(await granted('MANAGE')).toEqual(['a2']);
    expect(await granted('USE', user('bob'))).toEqual([]);
  });

  describe('listAccessGrants filters', () => {
    beforeEach(async () => {
      const { seedSession } = getEnv();
      for (const session_id of ['s1', 's2', 's3']) {
        await seedSession({ tenant_id: TENANT, session_id });
      }
      await grant('s1', [user('alice'), tenant(TENANT)]);
      await grant('s2', [user('bob')]);
      await grant('s3', [tenant(TENANT)]);
    });

    it('returns grants for every requested session, ordered by session', async () => {
      const grants = await getEnv().store.listAccessGrants({ tenant_id: TENANT, session_ids: ['s2', 's1'] });

      expect(grants.map(record => [record.session_id, record.subject_type, record.subject_id])).toEqual([
        ['s1', 'tenant', TENANT],
        ['s1', 'user', 'alice'],
        ['s2', 'user', 'bob'],
      ]);
    });

    it('keeps only the requested subjects, matching type and id together', async () => {
      const grants = await getEnv().store.listAccessGrants({
        tenant_id: TENANT,
        session_ids: ['s1', 's2', 's3'],
        subjects: [tenant(TENANT), user('bob'), tenant('alice')],
      });

      expect(grants.map(record => [record.session_id, record.subject_type, record.subject_id])).toEqual([
        ['s1', 'tenant', TENANT],
        ['s2', 'user', 'bob'],
        ['s3', 'tenant', TENANT],
      ]);
    });

    it('returns nothing for no sessions or no subjects', async () => {
      const { store } = getEnv();
      expect(await store.listAccessGrants({ tenant_id: TENANT, session_ids: [] })).toEqual([]);
      expect(await store.listAccessGrants({ tenant_id: TENANT, session_ids: ['s1'], subjects: [] })).toEqual([]);
    });
  });

  describe('role grants', () => {
    beforeEach(async () => {
      const { seedSession } = getEnv();
      for (const session_id of ['s1', 's2']) {
        await seedSession({ tenant_id: TENANT, session_id });
      }
      await grant('s1', [user('alice')]);
      await grant('s1', [user('bob')]);
      await grant('s1', [tenant(TENANT)]);
      await grant('s2', [user('alice')]);
    });

    it('lists the roles the given subjects hold on the given resources', async () => {
      const grants = await getEnv().store.listSubjectRoleGrants({
        tenant_id: TENANT,
        resource_type: 'session',
        resource_ids: ['s1', 's2'],
        subjects: [user('alice'), { subject_type: 'team', subject_id: 'alice' }],
      });

      expect(
        grants.map(record => [record.resource_id, record.subject_type, record.subject_id, record.role]).sort(),
      ).toEqual([
        ['s1', 'user', 'alice', 'session-viewer'],
        ['s2', 'user', 'alice', 'session-viewer'],
      ]);
      for (const record of grants) {
        expect(record.created_at).toMatch(ISO_UTC);
      }
    });

    it('matches a tenant-wide grant through the tenant subject and returns it as that subject', async () => {
      const { store } = getEnv();
      const input = { tenant_id: TENANT, resource_type: 'session', resource_ids: ['s1', 's2'] };

      const grants = await store.listSubjectRoleGrants({ ...input, subjects: [tenant(TENANT)] });
      expect(grants.map(record => [record.resource_id, record.subject_type, record.subject_id, record.role])).toEqual([
        ['s1', 'tenant', TENANT, 'session-viewer'],
      ]);
      expect(await store.listSubjectRoleGrants({ ...input, subjects: [tenant(OTHER_TENANT)] })).toEqual([]);
    });

    it('reads tenant-wide and other subjects on artifacts', async () => {
      const { store, seedRoleGrant } = getEnv();
      const artifactGrant = { tenant_id: TENANT, resource_type: 'artifact', resource_id: 'a1' };
      // Tenant-wide grants are stored as `user` / `*`.
      await seedRoleGrant({ ...artifactGrant, subject_type: 'user', subject_id: '*', role: 'artifact-viewer' });
      await seedRoleGrant({ ...artifactGrant, subject_type: 'team', subject_id: 'eng', role: 'artifact-editor' });

      const shared = await store.listSubjectRoleGrants({
        tenant_id: TENANT,
        resource_type: 'artifact',
        resource_ids: ['a1'],
        subjects: [tenant(TENANT), user('alice')],
      });
      expect(shared.map(record => [record.subject_type, record.subject_id, record.role])).toEqual([
        ['tenant', TENANT, 'artifact-viewer'],
      ]);

      const { data } = await store.listResourceRoleGrants({ ...artifactGrant, limit: 10, page_token: undefined });
      expect(data.map(record => [record.subject_type, record.subject_id, record.role]).sort()).toEqual([
        ['team', 'eng', 'artifact-editor'],
        ['tenant', TENANT, 'artifact-viewer'],
      ]);
    });

    it('lists the same grants for update inside a transaction, locking a resource more than once', async () => {
      const { store, withTransaction } = getEnv();
      const input = {
        tenant_id: TENANT,
        resource_type: 'session',
        resource_ids: ['s2', 's1', 's2'],
        subjects: [user('alice'), tenant(TENANT)],
      };

      const [first, again] = await withTransaction(async transaction => [
        await store.listSubjectRoleGrantsForUpdate(input, transaction),
        await store.listSubjectRoleGrantsForUpdate(input, transaction),
      ]);

      const roles = (grants: typeof first) =>
        grants.map(record => [record.resource_id, record.subject_type, record.subject_id, record.role]).sort();
      expect(roles(first)).toEqual(roles(await store.listSubjectRoleGrants(input)));
      expect(roles(again)).toEqual(roles(first));
      expect(roles(first)).toHaveLength(3);
    });

    it('holds a locked resource until the transaction ends, even with no subjects, without deadlocking', async () => {
      const { store, withTransaction } = getEnv();
      const lock = (resource_ids: string[], transaction: TTransaction) =>
        store.listSubjectRoleGrantsForUpdate(
          { tenant_id: TENANT, resource_type: 'artifact', resource_ids, subjects: [] },
          transaction,
        );
      const events: string[] = [];
      const { promise: firstLocked, resolve: markLocked } = Promise.withResolvers<null>();
      const { promise: released, resolve: release } = Promise.withResolvers<null>();

      const first = withTransaction(async transaction => {
        await lock(['a1', 'a2'], transaction);
        events.push('first locked');
        markLocked(null);
        await released;
        events.push('first done');
      });
      await firstLocked;
      const second = withTransaction(async transaction => {
        await lock(['a2', 'a1'], transaction);
        events.push('second locked');
      });
      await new Promise(resolve => setTimeout(resolve, 100));
      expect(events).toEqual(['first locked']);

      release(null);
      await Promise.all([first, second]);
      expect(events).toEqual(['first locked', 'first done', 'second locked']);
    });

    it('accepts at most ROLE_GRANT_MAX_RESOURCE_IDS distinct resource ids, counting duplicates once', async () => {
      const { store, withTransaction } = getEnv();
      const ids = Array.from({ length: ROLE_GRANT_MAX_RESOURCE_IDS }, (_, index) => `a${String(index)}`);
      const input = { tenant_id: TENANT, resource_type: 'artifact', subjects: [user('alice')] };
      const atMax = { ...input, resource_ids: [...ids, ...ids] };
      const overMax = { ...input, resource_ids: [...ids, 'extra'] };
      const tooMany = `at most ${String(ROLE_GRANT_MAX_RESOURCE_IDS)} distinct resource ids`;

      expect(await store.listSubjectRoleGrants(atMax)).toEqual([]);
      expect(await withTransaction(transaction => store.listSubjectRoleGrantsForUpdate(atMax, transaction))).toEqual(
        [],
      );
      await expect(store.listSubjectRoleGrants(overMax)).rejects.toThrow(tooMany);
      await expect(
        withTransaction(transaction => store.listSubjectRoleGrantsForUpdate(overMax, transaction)),
      ).rejects.toThrow(tooMany);
    });

    it('scopes role grants by tenant and resource type, and returns nothing for no resources or subjects', async () => {
      const { store } = getEnv();
      const input = { tenant_id: TENANT, resource_type: 'session', resource_ids: ['s1'], subjects: [user('alice')] };

      expect(await store.listSubjectRoleGrants({ ...input, tenant_id: OTHER_TENANT })).toEqual([]);
      expect(await store.listSubjectRoleGrants({ ...input, resource_type: 'artifact' })).toEqual([]);
      expect(await store.listSubjectRoleGrants({ ...input, resource_ids: [] })).toEqual([]);
      expect(await store.listSubjectRoleGrants({ ...input, subjects: [] })).toEqual([]);
    });

    it('creates role grants, stores a tenant subject as tenant-wide, and keeps existing grants', async () => {
      const { store } = getEnv();
      const resource = { resource_type: 'artifact', resource_id: 'a1' };
      await store.createRoleGrants({
        tenant_id: TENANT,
        grants: [
          { ...resource, subject: user('alice'), role: 'artifact-editor' },
          { ...resource, subject: tenant(TENANT), role: 'artifact-viewer' },
          { ...resource, subject: tenant(OTHER_TENANT), role: 'artifact-viewer' },
        ],
      });
      const page = { tenant_id: TENANT, ...resource, limit: 10, page_token: undefined };
      const original = await store.listResourceRoleGrants(page);

      await store.createRoleGrants({
        tenant_id: TENANT,
        grants: [{ ...resource, subject: user('alice'), role: 'artifact-editor' }],
      });

      expect(await store.listResourceRoleGrants(page)).toEqual(original);
      expect(original.data.map(record => [record.subject_type, record.subject_id, record.role]).sort()).toEqual([
        ['tenant', TENANT, 'artifact-viewer'],
        ['user', 'alice', 'artifact-editor'],
      ]);
      const shared = await store.listSubjectRoleGrants({
        tenant_id: TENANT,
        resource_type: 'artifact',
        resource_ids: ['a1'],
        subjects: [tenant(TENANT)],
      });
      expect(shared.map(record => record.role)).toEqual(['artifact-viewer']);
    });

    it('rejects a role outside the supported roles without writing any grant', async () => {
      const { store } = getEnv();
      const resource = { resource_type: 'artifact', resource_id: 'a1' };

      await expect(
        store.createRoleGrants({
          tenant_id: TENANT,
          grants: [
            { ...resource, subject: user('alice'), role: 'artifact-viewer' },
            // @ts-expect-error intentional runtime role past the Role contract
            { ...resource, subject: user('bob'), role: 'artifact-owner' },
          ],
        }),
      ).rejects.toThrow();
      const { data } = await store.listResourceRoleGrants({
        tenant_id: TENANT,
        ...resource,
        limit: 10,
        page_token: undefined,
      });
      expect(data).toEqual([]);
    });

    it('deletes every role a subject id holds on a resource id of any type, matching the tenant ID to the tenant-wide grant', async () => {
      const { store, seedRoleGrant } = getEnv();
      const artifact = { tenant_id: TENANT, resource_type: 'artifact', resource_id: 'a1' };
      await seedRoleGrant({ ...artifact, subject_type: 'user', subject_id: 'alice', role: 'artifact-viewer' });
      await seedRoleGrant({ ...artifact, subject_type: 'user', subject_id: 'alice', role: 'artifact-editor' });
      await seedRoleGrant({ ...artifact, subject_type: 'user', subject_id: '*', role: 'artifact-viewer' });
      await seedRoleGrant({ ...artifact, subject_type: 'team', subject_id: 'eng', role: 'artifact-editor' });
      const artifactS1 = { tenant_id: TENANT, resource_type: 'artifact', resource_id: 's1' };
      await seedRoleGrant({ ...artifactS1, subject_type: 'user', subject_id: 'alice', role: 'artifact-viewer' });

      await store.deleteRoleGrants({
        tenant_id: TENANT,
        revocations: [
          { resource_id: 'a1', subject_id: 'alice' },
          { resource_id: 'a1', subject_id: '*' },
          { resource_id: 's1', subject_id: 'alice' },
          { resource_id: 's2', subject_id: 'nobody' },
        ],
      });

      const remaining = await store.listResourceRoleGrants({ ...artifact, limit: 10, page_token: undefined });
      expect(remaining.data.map(record => [record.subject_type, record.subject_id]).sort()).toEqual([
        ['team', 'eng'],
        ['tenant', TENANT],
      ]);
      // The id matches grants of every resource type.
      expect((await store.listResourceRoleGrants({ ...artifactS1, limit: 10, page_token: undefined })).data).toEqual(
        [],
      );
      expect((await subjectIds('s1')).sort()).toEqual(['bob', TENANT]);
      expect(await subjectIds('s2')).toEqual(['alice']);

      await store.deleteRoleGrants({
        tenant_id: OTHER_TENANT,
        revocations: [{ resource_id: 'a1', subject_id: OTHER_TENANT }],
      });
      await store.deleteRoleGrants({ tenant_id: TENANT, revocations: [{ resource_id: 's1', subject_id: TENANT }] });
      expect((await store.listResourceRoleGrants({ ...artifact, limit: 10, page_token: undefined })).data).toHaveLength(
        2,
      );
      expect(await subjectIds('s1')).toEqual(['bob']);
    });

    it('pages every grant on one resource, oldest first', async () => {
      const { store } = getEnv();
      const input = { tenant_id: TENANT, resource_type: 'session', resource_id: 's1', limit: 2 };

      const first = await store.listResourceRoleGrants({ ...input, page_token: undefined });
      expect(first.data).toHaveLength(2);
      expect(first.pagination.next_page_token).toBeDefined();

      const second = await store.listResourceRoleGrants({ ...input, page_token: first.pagination.next_page_token });
      expect(second.data).toHaveLength(1);
      expect(second.pagination.next_page_token).toBeUndefined();

      const all = [...first.data, ...second.data];
      expect(all.map(record => [record.subject_type, record.subject_id]).sort()).toEqual([
        ['tenant', TENANT],
        ['user', 'alice'],
        ['user', 'bob'],
      ]);
      expect(all.map(record => record.created_at)).toEqual(all.map(record => record.created_at).sort());
    });
  });
}
