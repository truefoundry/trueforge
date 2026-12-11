import type { Subject } from '@truefoundry/trueforge-core/agent-session';
import type { ExpressionBuilder, Kysely, Transaction } from 'kysely';
import { newId } from '../../../utils/id';
import {
  fromStoredGrantSubject,
  SESSION_RESOURCE_TYPE,
  SESSION_VIEWER_ROLE,
  toStoredGrantSubjects,
  type AccessGrantRecord,
  type CreateAccessGrantsInput,
  type DeleteAccessGrantsInput,
  type IAccessControlStore,
  type ListAccessGrantsInput,
} from '../../accessControlStore';
import { jsonbBind, jsonText, nowIso } from '../sqlExpressions';
import type { Database } from '../types';

/** Column list projecting the JSONB subject as parsed JSON (see JSON_RESULT_COLUMNS). */
function recordColumns(eb: ExpressionBuilder<Database, 'access_control'>) {
  return [
    'tenant_id' as const,
    'resource_id' as const,
    'subject_id' as const,
    jsonText<Subject>(eb.ref('granted_by_subject')).as('granted_by_subject'),
    'created_at' as const,
  ];
}

export class SqliteAccessControlStore implements IAccessControlStore<Transaction<Database>> {
  readonly #db: Kysely<Database>;

  constructor(db: Kysely<Database>) {
    this.#db = db;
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
          role: SESSION_VIEWER_ROLE,
          granted_by_subject: jsonbBind(input.granted_by_subject),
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
      .select(recordColumns)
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
      ...fromStoredGrantSubject(row),
      granted_by_subject: row.granted_by_subject,
      created_at: row.created_at,
    }));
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
