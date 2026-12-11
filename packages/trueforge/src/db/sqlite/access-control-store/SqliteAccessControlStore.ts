import type { TokenPagination } from '@truefoundry/trueforge-core/agent-session';
import {
  decodeOffsetPageToken,
  paginateOffsetRows,
} from '@truefoundry/trueforge-core/agent-session/store/OffsetPageToken';
import type { Kysely, Selectable, Transaction } from 'kysely';
import { ResourceRoleSchema } from '../../../schemas/permissions';
import { newId } from '../../../utils/id';
import {
  fromStoredGrantSubject,
  fromStoredRoleGrantSubject,
  SESSION_RESOURCE_TYPE,
  toStoredGrantSubjects,
  toStoredSubjectId,
  type AccessGrantRecord,
  type CreateAccessGrantsInput,
  type CreateRoleGrantsInput,
  type DeleteAccessGrantsInput,
  type DeleteRoleGrantsInput,
  type IAccessControlStore,
  type ListAccessGrantsInput,
  type ListResourceRoleGrantsInput,
  type ListSubjectRoleGrantsInput,
  type RoleGrantRecord,
} from '../../accessControlStore';
import { nowIso } from '../sqlExpressions';
import type { AccessControlTable, Database } from '../types';

const ROLE_GRANT_COLUMNS = ['resource_id', 'subject_type', 'subject_id', 'role', 'created_at'] as const;

function toRoleGrantRecord(input: {
  tenant_id: string;
  row: Pick<Selectable<AccessControlTable>, (typeof ROLE_GRANT_COLUMNS)[number]>;
}): RoleGrantRecord {
  return { ...input.row, ...fromStoredRoleGrantSubject({ tenant_id: input.tenant_id, ...input.row }) };
}

export class SqliteAccessControlStore implements IAccessControlStore<Transaction<Database>> {
  readonly #db: Kysely<Database>;

  constructor(db: Kysely<Database>) {
    this.#db = db;
  }

  async listSubjectRoleGrants(input: ListSubjectRoleGrantsInput): Promise<RoleGrantRecord[]> {
    const subjects = toStoredGrantSubjects(input);
    if (input.resource_ids.length === 0 || subjects.length === 0) {
      return [];
    }
    const rows = await this.#db
      .selectFrom('access_control')
      .select(ROLE_GRANT_COLUMNS)
      .where('tenant_id', '=', input.tenant_id)
      .where('resource_type', '=', input.resource_type)
      .where('resource_id', 'in', [...input.resource_ids])
      .where(eb =>
        eb.or(
          subjects.map(subject =>
            eb.and([eb('subject_type', '=', subject.subject_type), eb('subject_id', '=', subject.subject_id)]),
          ),
        ),
      )
      .execute();
    return rows.map(row => toRoleGrantRecord({ tenant_id: input.tenant_id, row }));
  }

  async listResourceRoleGrants(
    input: ListResourceRoleGrantsInput,
  ): Promise<{ data: RoleGrantRecord[]; pagination: TokenPagination }> {
    const offset = decodeOffsetPageToken(input.page_token);
    const rows = await this.#db
      .selectFrom('access_control')
      .select(ROLE_GRANT_COLUMNS)
      .where('tenant_id', '=', input.tenant_id)
      .where('resource_type', '=', input.resource_type)
      .where('resource_id', '=', input.resource_id)
      .orderBy('created_at')
      .orderBy('id')
      .limit(input.limit + 1)
      .offset(offset)
      .execute();
    const { data, pagination } = paginateOffsetRows(rows, input.limit, offset);
    return {
      data: data.map(row => toRoleGrantRecord({ tenant_id: input.tenant_id, row })),
      pagination,
    };
  }

  async createRoleGrants(input: CreateRoleGrantsInput, transaction?: Transaction<Database>): Promise<void> {
    const timestamp = nowIso();
    const rows = input.grants.flatMap(grant =>
      toStoredGrantSubjects({ tenant_id: input.tenant_id, subjects: [grant.subject] }).map(subject => ({
        id: newId(),
        tenant_id: input.tenant_id,
        resource_type: grant.resource_type,
        resource_id: grant.resource_id,
        subject_type: subject.subject_type,
        subject_id: subject.subject_id,
        role: grant.role,
        created_at: timestamp,
      })),
    );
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
    const revocations = input.revocations.flatMap(revocation => {
      const subject_id = toStoredSubjectId({ tenant_id: input.tenant_id, subject_id: revocation.subject_id });
      return subject_id === undefined ? [] : [{ ...revocation, subject_id }];
    });
    if (revocations.length === 0) {
      return;
    }
    await (transaction ?? this.#db)
      .deleteFrom('access_control')
      .where('tenant_id', '=', input.tenant_id)
      .where(eb =>
        eb.or(
          revocations.map(revocation =>
            eb.and([
              eb('resource_type', '=', revocation.resource_type),
              eb('resource_id', '=', revocation.resource_id),
              eb('subject_id', '=', revocation.subject_id),
            ]),
          ),
        ),
      )
      .execute();
  }

  async createAccessGrants(input: CreateAccessGrantsInput, transaction?: Transaction<Database>): Promise<void> {
    const subjects = toStoredGrantSubjects(input);
    if (subjects.length === 0) {
      return;
    }
    const db = transaction ?? this.#db;
    const timestamp = nowIso();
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
          role: ResourceRoleSchema.enum['session-viewer'],
          created_at: timestamp,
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
    const subjects =
      input.subjects === undefined
        ? undefined
        : toStoredGrantSubjects({ tenant_id: input.tenant_id, subjects: input.subjects });
    if (input.session_ids.length === 0 || subjects?.length === 0) {
      return [];
    }
    const db = transaction ?? this.#db;
    let query = db
      .selectFrom('access_control')
      .select(['tenant_id', 'resource_id', 'subject_type', 'subject_id', 'created_at'])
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
    return rows.flatMap(row => {
      const subject = fromStoredGrantSubject(row);
      if (subject === undefined) {
        return [];
      }
      return [{ tenant_id: row.tenant_id, session_id: row.resource_id, ...subject, created_at: row.created_at }];
    });
  }

  async deleteAccessGrants(input: DeleteAccessGrantsInput, transaction?: Transaction<Database>): Promise<void> {
    const subjects = toStoredGrantSubjects(input);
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
