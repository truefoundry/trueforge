import type { TokenPagination } from '@truefoundry/trueforge-core/agent-session';
import {
  decodeOffsetPageToken,
  paginateOffsetRows,
} from '@truefoundry/trueforge-core/agent-session/store/OffsetPageToken';
import { sql, type Kysely, type Selectable, type Transaction } from 'kysely';
import { RoleSchema, rolesGranting } from '../../../schemas/roles';
import { newId } from '../../../utils/id';
import {
  ACCESS_CONTROL_SUBJECT_TYPES,
  distinctRoleGrantResourceIds,
  SESSION_RESOURCE_TYPE,
  type AccessGrantRecord,
  type CreateAccessGrantsInput,
  type CreateRoleGrantsInput,
  type DeleteAccessGrantsInput,
  type DeleteRoleGrantsInput,
  type IAccessControlStore,
  type ListAccessGrantsInput,
  type ListGrantedResourceIdsInput,
  type ListResourceRoleGrantsInput,
  type ListSubjectRoleGrantsInput,
  type RoleGrantRecord,
} from '../../accessControlStore';
import { now } from '../sqlExpressions';
import type { AccessControlTable, Database } from '../types';

function toRoleGrantRecord(row: Selectable<AccessControlTable>): RoleGrantRecord {
  return {
    resource_id: row.resource_id,
    subject_type: row.subject_type,
    subject_id: row.subject_id,
    role: row.role,
    created_at: row.created_at.toISOString(),
  };
}

/** Ids of `resource_type` resources granted to any of `subjects` with a role allowing `action`. */
export async function listGrantedResourceIds(
  db: Kysely<Database>,
  input: ListGrantedResourceIdsInput,
): Promise<string[]> {
  const { subjects } = input;
  const roles = rolesGranting({ resource_type: input.resource_type, action: input.action });
  if (subjects.length === 0 || roles.length === 0) {
    return [];
  }
  const rows = await db
    .selectFrom('access_control')
    .select('resource_id')
    .distinct()
    .where('tenant_id', '=', input.tenant_id)
    .where('resource_type', '=', input.resource_type)
    .where('role', 'in', roles)
    .where(eb =>
      eb.or(
        subjects.map(subject =>
          eb.and([eb('subject_type', '=', subject.subject_type), eb('subject_id', '=', subject.subject_id)]),
        ),
      ),
    )
    .execute();
  return rows.map(row => row.resource_id);
}

export class PostgresAccessControlStore implements IAccessControlStore<Transaction<Database>> {
  readonly #db: Kysely<Database>;

  constructor(db: Kysely<Database>) {
    this.#db = db;
  }

  listSubjectRoleGrants(input: ListSubjectRoleGrantsInput): Promise<RoleGrantRecord[]> {
    return this.#listSubjectRoleGrants(input, this.#db);
  }

  async listSubjectRoleGrantsForUpdate(
    input: ListSubjectRoleGrantsInput,
    transaction: Transaction<Database>,
  ): Promise<RoleGrantRecord[]> {
    const keys = distinctRoleGrantResourceIds(input.resource_ids).map(
      resource_id => `access_control:${input.tenant_id}:${resource_id}`,
    );
    // Locked in sorted order so transactions locking overlapping resources cannot deadlock.
    await sql`SELECT pg_advisory_xact_lock(hashtext(k)) FROM (SELECT unnest(${keys}::text[]) AS k ORDER BY k) AS keys`.execute(
      transaction,
    );
    return this.#listSubjectRoleGrants(input, transaction);
  }

  async #listSubjectRoleGrants(input: ListSubjectRoleGrantsInput, db: Kysely<Database>): Promise<RoleGrantRecord[]> {
    const resource_ids = distinctRoleGrantResourceIds(input.resource_ids);
    const { subjects } = input;
    if (resource_ids.length === 0 || subjects.length === 0) {
      return [];
    }
    const rows = await db
      .selectFrom('access_control')
      .selectAll()
      .where('tenant_id', '=', input.tenant_id)
      .where('resource_type', '=', input.resource_type)
      .where('resource_id', 'in', resource_ids)
      .where(eb =>
        eb.or(
          subjects.map(subject =>
            eb.and([eb('subject_type', '=', subject.subject_type), eb('subject_id', '=', subject.subject_id)]),
          ),
        ),
      )
      .execute();
    return rows.map(toRoleGrantRecord);
  }

  async listResourceRoleGrants(
    input: ListResourceRoleGrantsInput,
  ): Promise<{ data: RoleGrantRecord[]; pagination: TokenPagination }> {
    const offset = decodeOffsetPageToken(input.page_token);
    const rows = await this.#db
      .selectFrom('access_control')
      .selectAll()
      .where('tenant_id', '=', input.tenant_id)
      .where('resource_type', '=', input.resource_type)
      .where('resource_id', '=', input.resource_id)
      .orderBy('created_at')
      .orderBy('id')
      .limit(input.limit + 1)
      .offset(offset)
      .execute();
    const { data, pagination } = paginateOffsetRows(rows, input.limit, offset);
    return { data: data.map(toRoleGrantRecord), pagination };
  }

  async createRoleGrants(input: CreateRoleGrantsInput, transaction?: Transaction<Database>): Promise<void> {
    const rows = input.grants.map(grant => ({
      id: newId(),
      tenant_id: input.tenant_id,
      resource_type: grant.resource_type,
      resource_id: grant.resource_id,
      subject_type: grant.subject.subject_type,
      subject_id: grant.subject.subject_id,
      role: RoleSchema.parse(grant.role),
      created_at: now(),
    }));
    if (rows.length === 0) {
      return;
    }
    await (transaction ?? this.#db)
      .insertInto('access_control')
      .values(rows)
      .onConflict(oc =>
        oc.columns(['tenant_id', 'resource_type', 'resource_id', 'subject_type', 'subject_id', 'role']).doNothing(),
      )
      .execute();
  }

  async deleteRoleGrants(input: DeleteRoleGrantsInput, transaction?: Transaction<Database>): Promise<void> {
    const { revocations } = input;
    if (revocations.length === 0) {
      return;
    }
    await (transaction ?? this.#db)
      .deleteFrom('access_control')
      .where('tenant_id', '=', input.tenant_id)
      // Matches every row; lets the delete seek the subject index.
      .where('subject_type', 'in', ACCESS_CONTROL_SUBJECT_TYPES)
      .where(eb =>
        eb.or(
          revocations.map(revocation =>
            eb.and([eb('resource_id', '=', revocation.resource_id), eb('subject_id', '=', revocation.subject_id)]),
          ),
        ),
      )
      .execute();
  }

  async createAccessGrants(input: CreateAccessGrantsInput, transaction?: Transaction<Database>): Promise<void> {
    const { subjects } = input;
    if (subjects.length === 0) {
      return;
    }
    const db = transaction ?? this.#db;
    await db
      .insertInto('access_control')
      .values(
        subjects.map(subject => ({
          id: newId(),
          tenant_id: input.tenant_id,
          resource_type: SESSION_RESOURCE_TYPE,
          resource_id: input.session_id,
          subject_type: subject.subject_type,
          subject_id: subject.subject_id,
          role: RoleSchema.enum['session-viewer'],
          created_at: now(),
        })),
      )
      .onConflict(oc =>
        oc.columns(['tenant_id', 'resource_type', 'resource_id', 'subject_type', 'subject_id', 'role']).doNothing(),
      )
      .execute();
  }

  async listAccessGrants(
    input: ListAccessGrantsInput,
    transaction?: Transaction<Database>,
  ): Promise<AccessGrantRecord[]> {
    const { subjects } = input;
    if (input.session_ids.length === 0 || subjects?.length === 0) {
      return [];
    }
    const db = transaction ?? this.#db;
    let query = db
      .selectFrom('access_control')
      .selectAll()
      .where('tenant_id', '=', input.tenant_id)
      .where('resource_type', '=', SESSION_RESOURCE_TYPE)
      .where('resource_id', 'in', [...input.session_ids]);
    if (subjects !== undefined) {
      query = query.where(eb =>
        eb.or(
          subjects.map(subject =>
            eb.and([eb('subject_type', '=', subject.subject_type), eb('subject_id', '=', subject.subject_id)]),
          ),
        ),
      );
    }
    const rows = await query.orderBy('resource_id').orderBy('created_at').orderBy('subject_id').execute();
    return rows.map(row => ({
      tenant_id: row.tenant_id,
      session_id: row.resource_id,
      subject_type: row.subject_type,
      subject_id: row.subject_id,
      created_at: row.created_at.toISOString(),
    }));
  }

  async deleteAccessGrants(input: DeleteAccessGrantsInput, transaction?: Transaction<Database>): Promise<void> {
    const { subjects } = input;
    if (subjects.length === 0) {
      return;
    }
    const db = transaction ?? this.#db;
    await db
      .deleteFrom('access_control')
      .where('tenant_id', '=', input.tenant_id)
      .where('resource_type', '=', SESSION_RESOURCE_TYPE)
      .where('resource_id', '=', input.session_id)
      .where(eb =>
        eb.or(
          subjects.map(subject =>
            eb.and([eb('subject_type', '=', subject.subject_type), eb('subject_id', '=', subject.subject_id)]),
          ),
        ),
      )
      .execute();
  }
}
