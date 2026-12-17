import type { Subject } from '@truefoundry/trueforge-core/agent-session';
import type { IAccessControlStore, RoleGrantSubject } from '../../src/db/accessControlStore';
import type { CreateArtifactVersionInput, IArtifactStore, ListArtifactsInput } from '../../src/db/artifactStore';
import type { Role } from '../../src/schemas/roles';
import { newId } from '../../src/utils/id';

const TENANT = 'default';
const OTHER_TENANT = 'other';
const SUBJECT: Subject = { subject_id: 'tester', subject_type: 'user', subject_display_name: 'tester' };
const OTHER_SUBJECT: Subject = { ...SUBJECT, subject_id: 'someone-else' };
const AGENT_ID = 'agent-1';
const USER_GRANT_SUBJECT: RoleGrantSubject = { subject_type: 'user', subject_id: SUBJECT.subject_id };

const LIST_DEFAULTS: ListArtifactsInput = {
  tenant_id: TENANT,
  created_by_subject_id: SUBJECT.subject_id,
  granted_to_subjects: [USER_GRANT_SUBJECT],
  name: undefined,
  limit: 10,
  page_token: undefined,
};

/** Keeps `updated_at` distinct between consecutive writes. */
async function tick(): Promise<void> {
  await new Promise(resolve => setTimeout(resolve, 5));
}

function versionInput(
  overrides: Partial<CreateArtifactVersionInput> & { artifact_id: string },
): CreateArtifactVersionInput {
  return {
    tenant_id: TENANT,
    name: null,
    files_metadata: { entry_point: 'index.html', total_bytes: 100, root_path: 'uploads/index.html' },
    created_by_subject: SUBJECT,
    created_by_session_id: 'session-1',
    created_by_agent_id: AGENT_ID,
    ...overrides,
  };
}

export function runArtifactStoreContractSuite(input: {
  getStore: () => IArtifactStore;
  getAccessControlStore: () => Pick<IAccessControlStore, 'createRoleGrants' | 'listResourceRoleGrants'>;
  clearLatestFileMetadata: (artifactId: string) => Promise<void>;
}): void {
  const { getStore, getAccessControlStore, clearLatestFileMetadata } = input;
  async function createArtifact({
    tenantId = TENANT,
    name = 'Q3 report',
    subject = SUBJECT,
    sessionId = 'session-1',
  }: { tenantId?: string; name?: string; subject?: Subject; sessionId?: string } = {}) {
    const id = newId();
    await getStore().createVersion(
      versionInput({
        artifact_id: id,
        tenant_id: tenantId,
        name,
        created_by_subject: subject,
        created_by_session_id: sessionId,
      }),
    );
    const artifact = await getStore().getArtifact({ tenant_id: tenantId, id });
    if (artifact === undefined) {
      throw new Error('Expected artifact to be created');
    }
    return artifact;
  }

  async function createVersion({
    artifactId,
    entryPoint,
    isDir,
    sessionId = 'session-1',
    agentId = AGENT_ID,
  }: {
    artifactId: string;
    entryPoint: string;
    isDir?: boolean;
    sessionId?: string;
    agentId?: string | null;
  }) {
    const version = await getStore().createVersion(
      versionInput({
        artifact_id: artifactId,
        files_metadata: {
          entry_point: entryPoint,
          total_bytes: 100,
          root_path: `uploads/${entryPoint}`,
          ...(isDir === undefined ? {} : { is_dir: isDir }),
        },
        created_by_session_id: sessionId,
        created_by_agent_id: agentId,
      }),
    );
    if (version === undefined) {
      throw new Error('Expected version to be created');
    }
    return version;
  }

  async function listNames(filters: Partial<ListArtifactsInput>): Promise<string[]> {
    const { data } = await getStore().listArtifacts({ ...LIST_DEFAULTS, ...filters });
    return data.map(a => a.name).sort();
  }

  it('creates a missing artifact with its first version', async () => {
    const store = getStore();
    const id = newId();
    const version = await store.createVersion(versionInput({ artifact_id: id, name: 'Q3 report' }));
    expect(version).toEqual(
      expect.objectContaining({
        artifact_id: id,
        version: 1,
        files_metadata: { entry_point: 'index.html', total_bytes: 100, root_path: 'uploads/index.html' },
        created_by_subject: SUBJECT,
        created_by_session_id: 'session-1',
        created_by_agent_id: AGENT_ID,
      }),
    );
    const created = await store.getArtifact({ tenant_id: TENANT, id });
    expect(created).toEqual(
      expect.objectContaining({
        id,
        name: 'Q3 report',
        latest_file_metadata: version?.files_metadata,
        created_by_subject: SUBJECT,
        updated_at: version?.created_at,
      }),
    );
    if (created === undefined) {
      throw new Error('Expected artifact to be created');
    }
    expect((await store.listArtifacts(LIST_DEFAULTS)).data).toEqual([created]);
  });

  it('allows artifacts with the same name', async () => {
    const first = await createArtifact();
    const second = await createArtifact();
    expect(second.id).not.toBe(first.id);
    expect(await listNames({})).toEqual(['Q3 report', 'Q3 report']);
  });

  it("lists the subject's artifacts in the tenant with pagination", async () => {
    const store = getStore();
    const names = ['a', 'b', 'c'];
    for (const name of names) {
      await createArtifact({ name });
    }
    await createArtifact({ tenantId: OTHER_TENANT });
    await createArtifact({ name: 'other', subject: OTHER_SUBJECT, sessionId: 'session-2' });

    const first = await store.listArtifacts({ ...LIST_DEFAULTS, limit: 2 });
    expect(first.data).toHaveLength(2);
    const second = await store.listArtifacts({
      ...LIST_DEFAULTS,
      limit: 2,
      page_token: first.pagination.next_page_token,
    });
    expect(second.data).toHaveLength(1);
    expect(second.pagination.next_page_token).toBeUndefined();
    expect([...first.data, ...second.data].map(a => a.name).sort()).toEqual(names);
  });

  it('lists artifacts created by the subject or granted to any of its subjects with a read role', async () => {
    const own = await createArtifact({ name: 'own' });
    const others = async (name: string) => {
      await tick();
      return createArtifact({ name, subject: OTHER_SUBJECT, sessionId: 'session-2' });
    };
    const toUser = await others('to user');
    const toTeam = await others('to team');
    const toTenant = await others('to tenant');
    const toOtherUser = await others('to other user');
    const ungranted = await others('ungranted');
    const team: RoleGrantSubject = { subject_type: 'team', subject_id: 'eng' };
    const tenant: RoleGrantSubject = { subject_type: 'tenant', subject_id: TENANT };
    const grant = async (grant: {
      resource_id: string;
      subject: RoleGrantSubject;
      role: Role;
      resource_type?: string;
      tenant_id?: string;
    }) => {
      const { tenant_id = TENANT, resource_type = 'artifact', ...rest } = grant;
      await getAccessControlStore().createRoleGrants({ tenant_id, grants: [{ resource_type, ...rest }] });
    };
    await grant({ resource_id: toUser.id, subject: USER_GRANT_SUBJECT, role: 'artifact-viewer' });
    await grant({ resource_id: toTeam.id, subject: team, role: 'artifact-editor' });
    await grant({ resource_id: toTenant.id, subject: tenant, role: 'artifact-manager' });
    await grant({
      resource_id: toOtherUser.id,
      subject: { subject_type: 'user', subject_id: 'nobody' },
      role: 'artifact-viewer',
    });
    // None of these let the subject read `ungranted`: wrong resource type, non-artifact role, other tenant.
    await grant({
      resource_id: ungranted.id,
      subject: USER_GRANT_SUBJECT,
      role: 'session-viewer',
      resource_type: 'session',
    });
    await grant({ resource_id: ungranted.id, subject: team, role: 'session-viewer' });
    await grant({
      resource_id: ungranted.id,
      subject: USER_GRANT_SUBJECT,
      role: 'artifact-viewer',
      tenant_id: OTHER_TENANT,
    });

    const granted_to_subjects = [tenant, USER_GRANT_SUBJECT, team];
    const { data } = await getStore().listArtifacts({ ...LIST_DEFAULTS, granted_to_subjects });
    expect(data.map(a => a.id)).toEqual([toTenant.id, toTeam.id, toUser.id, own.id]);
    expect(await listNames({})).toEqual(['own', 'to user']);
    expect(await listNames({ granted_to_subjects: [] })).toEqual(['own']);
    expect(await listNames({ granted_to_subjects, name: 'TO T' })).toEqual(['to team', 'to tenant']);
    const first = await getStore().listArtifacts({ ...LIST_DEFAULTS, granted_to_subjects, limit: 3 });
    const second = await getStore().listArtifacts({
      ...LIST_DEFAULTS,
      granted_to_subjects,
      limit: 3,
      page_token: first.pagination.next_page_token,
    });
    expect([...first.data, ...second.data].map(a => a.id)).toEqual(data.map(a => a.id));
    expect(second.pagination.next_page_token).toBeUndefined();
  });

  it('filters the list by case-insensitive name substring', async () => {
    await createArtifact({ name: 'Quarterly Report' });
    await createArtifact({ name: 'Roadmap' });
    expect(await listNames({ name: 'rep' })).toEqual(['Quarterly Report']);
    expect(await listNames({ name: 'MAP' })).toEqual(['Roadmap']);
    expect(await listNames({ name: 'missing' })).toEqual([]);
  });

  it('returns only the ids the subject created in the tenant', async () => {
    const owned = await createArtifact();
    const otherSubject = await createArtifact({ subject: OTHER_SUBJECT, sessionId: 'session-2' });
    const otherTenant = await createArtifact({ tenantId: OTHER_TENANT });

    expect(
      await getStore().getOwnedIds({
        tenant_id: TENANT,
        ids: [owned.id, otherSubject.id, otherTenant.id, 'missing'],
        subject_id: SUBJECT.subject_id,
      }),
    ).toEqual([owned.id]);
    expect(await getStore().getOwnedIds({ tenant_id: TENANT, ids: [], subject_id: SUBJECT.subject_id })).toEqual([]);
  });

  it('returns the creator of each id in the tenant', async () => {
    const owned = await createArtifact();
    const otherSubject = await createArtifact({ subject: OTHER_SUBJECT, sessionId: 'session-2' });
    const otherTenant = await createArtifact({ tenantId: OTHER_TENANT });

    expect(
      await getStore().getCreatorIds({
        tenant_id: TENANT,
        resource_ids: [owned.id, otherSubject.id, otherTenant.id, 'missing'],
      }),
    ).toEqual(
      new Map([
        [owned.id, SUBJECT.subject_id],
        [otherSubject.id, OTHER_SUBJECT.subject_id],
      ]),
    );
    expect(await getStore().getCreatorIds({ tenant_id: TENANT, resource_ids: [] })).toEqual(new Map());
  });

  it('gets an artifact only within its tenant', async () => {
    const store = getStore();
    const artifact = await createArtifact();
    expect(await store.getArtifact({ tenant_id: TENANT, id: artifact.id })).toEqual(artifact);
    expect(await store.getArtifact({ tenant_id: OTHER_TENANT, id: artifact.id })).toBeUndefined();
    expect(await store.getArtifact({ tenant_id: TENANT, id: 'missing' })).toBeUndefined();
  });

  it('renames an artifact within the tenant', async () => {
    const store = getStore();
    const artifact = await createArtifact();
    await tick();
    const renamed = await store.updateArtifact({ tenant_id: TENANT, id: artifact.id, name: 'Renamed' });
    expect(renamed).toEqual({ ...artifact, name: 'Renamed', updated_at: renamed?.updated_at });
    expect(Date.parse(renamed?.updated_at ?? '')).toBeGreaterThan(Date.parse(artifact.updated_at));
    expect((await store.listArtifacts(LIST_DEFAULTS)).data).toEqual([renamed]);
  });

  it('does not rename an artifact from another tenant', async () => {
    const store = getStore();
    const artifact = await createArtifact();
    await tick();
    expect(await store.updateArtifact({ tenant_id: OTHER_TENANT, id: artifact.id, name: 'x' })).toBeUndefined();
    expect((await store.listArtifacts(LIST_DEFAULTS)).data).toEqual([artifact]);
  });

  it('deletes an artifact with its versions and role grants, only within the tenant', async () => {
    const store = getStore();
    const artifact = await createArtifact();
    const kept = await createArtifact({ name: 'kept' });
    await createVersion({ artifactId: artifact.id, entryPoint: 'a.html' });
    await getAccessControlStore().createRoleGrants({
      tenant_id: TENANT,
      grants: [artifact.id, kept.id].map(resource_id => ({
        resource_type: 'artifact',
        resource_id,
        subject: { subject_type: 'team', subject_id: 'eng' },
        role: 'artifact-viewer',
      })),
    });
    const grants = (resource_id: string) =>
      getAccessControlStore().listResourceRoleGrants({
        tenant_id: TENANT,
        resource_type: 'artifact',
        resource_id,
        limit: 10,
        page_token: undefined,
      });

    await store.deleteArtifact({ tenant_id: OTHER_TENANT, artifact_id: artifact.id });
    expect(await store.getArtifact({ tenant_id: TENANT, id: artifact.id })).toEqual(
      expect.objectContaining({ id: artifact.id }),
    );

    await store.deleteArtifact({ tenant_id: TENANT, artifact_id: artifact.id });
    expect(await store.getArtifact({ tenant_id: TENANT, id: artifact.id })).toBeUndefined();
    expect(await store.listSessionArtifacts({ tenant_id: TENANT, session_id: 'session-1' })).toEqual([kept]);
    expect((await grants(artifact.id)).data).toEqual([]);
    expect((await grants(kept.id)).data).toHaveLength(1);
    expect(await store.createVersion(versionInput({ artifact_id: artifact.id }))).toBeUndefined();
    await store.deleteArtifact({ tenant_id: TENANT, artifact_id: artifact.id });
  });

  it('adds monotonic versions and advances latest_file_metadata and updated_at', async () => {
    const store = getStore();
    const artifact = await createArtifact();
    const untouched = await createArtifact({ name: 'untouched' });
    await tick();
    const v2 = await createVersion({
      artifactId: artifact.id,
      entryPoint: 'report/index.html',
      sessionId: 'session-2',
      agentId: null,
    });
    expect(v2).toEqual(
      expect.objectContaining({
        version: 2,
        created_by_subject: SUBJECT,
        created_by_session_id: 'session-2',
        created_by_agent_id: null,
      }),
    );
    const updated = await store.getArtifact({ tenant_id: TENANT, id: artifact.id });
    expect(updated).toEqual({
      ...artifact,
      latest_file_metadata: v2.files_metadata,
      updated_at: v2.created_at,
    });
    expect(Date.parse(v2.created_at)).toBeGreaterThan(Date.parse(artifact.updated_at));
    expect((await store.listArtifacts(LIST_DEFAULTS)).data.map(a => a.id)).toEqual([artifact.id, untouched.id]);
  });

  it('returns the latest version is_dir from get and both lists', async () => {
    const store = getStore();
    const artifact = await createArtifact();
    expect(artifact.latest_file_metadata.is_dir).toBeUndefined();
    const v2 = await createVersion({ artifactId: artifact.id, entryPoint: 'report/index.html', isDir: true });
    const updated = await store.getArtifact({ tenant_id: TENANT, id: artifact.id });
    expect(updated?.latest_file_metadata).toEqual(v2.files_metadata);
    expect(updated?.latest_file_metadata.is_dir).toBe(true);
    expect((await store.listArtifacts(LIST_DEFAULTS)).data).toEqual([updated]);
    expect(await store.listSessionArtifacts({ tenant_id: TENANT, session_id: 'session-1' })).toEqual([updated]);
  });

  it('does not rename an existing artifact when a name is passed', async () => {
    const store = getStore();
    const artifact = await createArtifact();
    const version = await store.createVersion(
      versionInput({ artifact_id: artifact.id, name: 'Renamed', created_by_session_id: 'session-2' }),
    );
    expect(version?.version).toBe(2);
    expect(await store.getArtifact({ tenant_id: TENANT, id: artifact.id })).toEqual(
      expect.objectContaining({ name: 'Q3 report' }),
    );
  });

  it('rejects a version for a missing artifact without a name', async () => {
    const store = getStore();
    const id = newId();
    expect(await store.createVersion(versionInput({ artifact_id: id }))).toBeUndefined();
    expect(await store.getArtifact({ tenant_id: TENANT, id })).toBeUndefined();
  });

  it.each([null, 'x'])('rejects versions for artifacts in other tenants (name %s)', async name => {
    const store = getStore();
    const artifact = await createArtifact();
    expect(
      await store.createVersion(versionInput({ artifact_id: artifact.id, tenant_id: OTHER_TENANT, name })),
    ).toBeUndefined();
    expect(await store.getArtifact({ tenant_id: TENANT, id: artifact.id })).toEqual(artifact);
    expect(await store.getArtifact({ tenant_id: OTHER_TENANT, id: artifact.id })).toBeUndefined();
  });

  it("adds another subject's version to an existing artifact but never creates over it", async () => {
    const store = getStore();
    const artifact = await createArtifact();
    expect(
      await store.createVersion(
        versionInput({ artifact_id: artifact.id, name: 'x', created_by_subject: OTHER_SUBJECT }),
      ),
    ).toBeUndefined();
    expect(await store.getArtifact({ tenant_id: TENANT, id: artifact.id })).toEqual(artifact);
    const version = await store.createVersion(
      versionInput({ artifact_id: artifact.id, created_by_subject: OTHER_SUBJECT }),
    );
    expect(version).toEqual(expect.objectContaining({ version: 2, created_by_subject: OTHER_SUBJECT }));
    expect(await store.getArtifact({ tenant_id: TENANT, id: artifact.id })).toEqual(
      expect.objectContaining({ name: 'Q3 report', created_by_subject: SUBJECT }),
    );
  });

  it('lists artifacts with a version created in the session', async () => {
    const store = getStore();
    const own = await createArtifact({ name: 'own' });
    const shared = await createArtifact({ name: 'Shared Report', sessionId: 'session-2' });
    const elsewhere = await createArtifact({ name: 'elsewhere', sessionId: 'session-2' });
    await createArtifact({ name: 'other tenant', tenantId: OTHER_TENANT });
    await tick();
    await createVersion({ artifactId: shared.id, entryPoint: 'a.html' });
    await createVersion({ artifactId: shared.id, entryPoint: 'b.html' });

    const input = { tenant_id: TENANT, session_id: 'session-1' };
    expect((await store.listSessionArtifacts(input)).map(a => a.id)).toEqual([shared.id, own.id]);
    expect((await store.listSessionArtifacts({ ...input, session_id: 'session-2' })).map(a => a.id)).toEqual([
      shared.id,
      elsewhere.id,
    ]);
    expect(await store.listSessionArtifacts({ ...input, session_id: 'session-3' })).toEqual([]);
  });

  it('skips artifacts without latest_file_metadata', async () => {
    const store = getStore();
    const kept = await createArtifact({ name: 'kept' });
    const broken = await createArtifact({ name: 'broken' });
    await clearLatestFileMetadata(broken.id);

    expect(await store.getArtifact({ tenant_id: TENANT, id: broken.id })).toBeUndefined();
    expect(await store.updateArtifact({ tenant_id: TENANT, id: broken.id, name: 'x' })).toBeUndefined();
    const first = await store.listArtifacts({ ...LIST_DEFAULTS, limit: 1 });
    expect(first.data).toEqual([kept]);
    expect(first.pagination.next_page_token).toBeUndefined();
    expect(await store.listSessionArtifacts({ tenant_id: TENANT, session_id: 'session-1' })).toEqual([kept]);
  });
}
