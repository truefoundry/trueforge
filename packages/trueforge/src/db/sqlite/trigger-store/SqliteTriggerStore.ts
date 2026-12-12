import { SubjectSchema, type Subject, type TokenPagination } from '@truefoundry/trueforge-core/agent-session';
import {
  decodeOffsetPageToken,
  paginateOffsetRows,
} from '@truefoundry/trueforge-core/agent-session/store/OffsetPageToken';
import type { ExpressionBuilder, Kysely, Transaction } from 'kysely';
import type { StoredTriggerManifest, TriggerStatus, TriggerType } from '../../../schemas/trigger';
import { newId } from '../../../utils/id';
import {
  parseStoredTriggerManifest,
  triggerExternalRef,
  TriggerExternalRefConflictError,
  TriggerNameConflictError,
  type ChannelThreadRecord,
  type CreateTriggerInput,
  type DeleteTriggerInput,
  type GetChannelThreadInput,
  type GetTriggerByExternalRefInput,
  type GetTriggerInput,
  type ITriggerStore,
  type ListActiveTriggersByAgentInput,
  type ListTriggersInput,
  type TriggerRecord,
  type UpdateTriggerInput,
  type UpsertChannelThreadInput,
} from '../../triggerStore';
import { isUniqueViolation } from '../client';
import { jsonbBind, jsonText, nowIso } from '../sqlExpressions';
import type { Database } from '../types';

/** Column list projecting JSONB columns as parsed JSON (see JSON_RESULT_COLUMNS). */
function triggerColumns(eb: ExpressionBuilder<Database, 'agent_trigger'>) {
  return [
    'id' as const,
    'tenant_id' as const,
    'type' as const,
    'agent_id' as const,
    'agent_name' as const,
    'name' as const,
    'external_ref' as const,
    jsonText<StoredTriggerManifest>(eb.ref('manifest')).as('manifest'),
    'status' as const,
    jsonText<Subject>(eb.ref('created_by_subject')).as('created_by_subject'),
    'created_at' as const,
    'updated_at' as const,
  ];
}

interface TriggerRow {
  id: string;
  tenant_id: string;
  type: TriggerType;
  agent_id: string;
  agent_name: string;
  name: string;
  external_ref: string | null;
  manifest: StoredTriggerManifest;
  status: TriggerStatus;
  created_by_subject: Subject;
  created_at: string;
  updated_at: string;
}

function toRecord(row: TriggerRow): TriggerRecord {
  return {
    ...row,
    manifest: parseStoredTriggerManifest(row.manifest),
    created_by_subject: SubjectSchema.parse(row.created_by_subject),
  };
}

/** better-sqlite3 names the violated columns in the message, e.g. `agent_trigger.type, agent_trigger.external_ref`. */
function isExternalRefViolation(error: unknown): boolean {
  return error instanceof Error && error.message.includes('agent_trigger.external_ref');
}

function toConflictError(
  input: { tenant_id: string; name: string; manifest: StoredTriggerManifest },
  error: unknown,
): Error {
  if (isExternalRefViolation(error)) {
    return new TriggerExternalRefConflictError(
      { type: input.manifest.type, external_ref: triggerExternalRef(input.manifest) },
      { cause: error },
    );
  }
  return new TriggerNameConflictError({ tenant_id: input.tenant_id, name: input.name }, { cause: error });
}

export class SqliteTriggerStore implements ITriggerStore<Transaction<Database>> {
  readonly #db: Kysely<Database>;

  constructor(db: Kysely<Database>) {
    this.#db = db;
  }

  async getTrigger(input: GetTriggerInput, transaction?: Transaction<Database>): Promise<TriggerRecord | undefined> {
    const db = transaction ?? this.#db;
    const row = await db
      .selectFrom('agent_trigger')
      .select(triggerColumns)
      .where('tenant_id', '=', input.tenant_id)
      .where('id', '=', input.id)
      .executeTakeFirst();
    return row === undefined ? undefined : toRecord(row);
  }

  /** SQLite has no row-level FOR UPDATE; the write transaction (BEGIN IMMEDIATE) serializes writers. */
  async getTriggerForUpdate(
    input: GetTriggerInput,
    transaction: Transaction<Database>,
  ): Promise<TriggerRecord | undefined> {
    return await this.getTrigger(input, transaction);
  }

  async getTriggerByExternalRef(
    input: GetTriggerByExternalRefInput,
    transaction?: Transaction<Database>,
  ): Promise<TriggerRecord | undefined> {
    const db = transaction ?? this.#db;
    const row = await db
      .selectFrom('agent_trigger')
      .select(triggerColumns)
      .where('type', '=', input.type)
      .where('external_ref', '=', input.external_ref)
      .executeTakeFirst();
    return row === undefined ? undefined : toRecord(row);
  }

  async listTriggers(
    input: ListTriggersInput,
    transaction?: Transaction<Database>,
  ): Promise<{ data: TriggerRecord[]; pagination: TokenPagination }> {
    const offset = decodeOffsetPageToken(input.page_token);
    const db = transaction ?? this.#db;
    let query = db.selectFrom('agent_trigger').select(triggerColumns).where('tenant_id', '=', input.tenant_id);
    if (input.agent_id !== undefined) {
      query = query.where('agent_id', '=', input.agent_id);
    }
    const rows = await query
      .orderBy('created_at', 'desc')
      .orderBy('id')
      .limit(input.limit + 1)
      .offset(offset)
      .execute();
    const { data, pagination } = paginateOffsetRows(rows, input.limit, offset);
    return { data: data.map(toRecord), pagination };
  }

  async listActiveTriggersByAgent(
    input: ListActiveTriggersByAgentInput,
    transaction?: Transaction<Database>,
  ): Promise<TriggerRecord[]> {
    const db = transaction ?? this.#db;
    const rows = await db
      .selectFrom('agent_trigger')
      .select(triggerColumns)
      .where('tenant_id', '=', input.tenant_id)
      .where('agent_id', '=', input.agent_id)
      .where('status', '=', 'active')
      .orderBy('name')
      .execute();
    return rows.map(toRecord);
  }

  async createTrigger(input: CreateTriggerInput, transaction?: Transaction<Database>): Promise<TriggerRecord> {
    const db = transaction ?? this.#db;
    const timestamp = nowIso();
    try {
      const row = await db
        .insertInto('agent_trigger')
        .values({
          id: newId(),
          tenant_id: input.tenant_id,
          type: input.manifest.type,
          agent_id: input.agent_id,
          agent_name: input.agent_name,
          name: input.name,
          external_ref: triggerExternalRef(input.manifest),
          manifest: jsonbBind(input.manifest),
          status: input.manifest.status,
          created_by_subject: jsonbBind(input.created_by_subject),
          created_at: timestamp,
          updated_at: timestamp,
        })
        .returning(triggerColumns)
        .executeTakeFirstOrThrow();
      return toRecord(row);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw toConflictError(input, error);
      }
      throw error;
    }
  }

  async updateTrigger(
    input: UpdateTriggerInput,
    transaction?: Transaction<Database>,
  ): Promise<TriggerRecord | undefined> {
    const db = transaction ?? this.#db;
    try {
      const row = await db
        .updateTable('agent_trigger')
        .set({
          type: input.manifest.type,
          agent_id: input.agent_id,
          agent_name: input.agent_name,
          name: input.name,
          external_ref: triggerExternalRef(input.manifest),
          manifest: jsonbBind(input.manifest),
          status: input.manifest.status,
          updated_at: nowIso(),
        })
        .where('tenant_id', '=', input.tenant_id)
        .where('id', '=', input.id)
        .returning(triggerColumns)
        .executeTakeFirst();
      return row === undefined ? undefined : toRecord(row);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw toConflictError(input, error);
      }
      throw error;
    }
  }

  async deleteTrigger(input: DeleteTriggerInput, transaction?: Transaction<Database>): Promise<boolean> {
    const db = transaction ?? this.#db;
    const result = await db
      .deleteFrom('agent_trigger')
      .where('tenant_id', '=', input.tenant_id)
      .where('id', '=', input.id)
      .executeTakeFirst();
    return result.numDeletedRows > 0n;
  }

  async getChannelThread(
    input: GetChannelThreadInput,
    transaction?: Transaction<Database>,
  ): Promise<ChannelThreadRecord | undefined> {
    const db = transaction ?? this.#db;
    return await db
      .selectFrom('channel_thread')
      .selectAll()
      .where('trigger_id', '=', input.trigger_id)
      .where('thread_ref', '=', input.thread_ref)
      .executeTakeFirst();
  }

  async upsertChannelThread(
    input: UpsertChannelThreadInput,
    transaction?: Transaction<Database>,
  ): Promise<ChannelThreadRecord> {
    const db = transaction ?? this.#db;
    const timestamp = nowIso();
    return await db
      .insertInto('channel_thread')
      .values({
        trigger_id: input.trigger_id,
        thread_ref: input.thread_ref,
        session_id: input.session_id,
        created_at: timestamp,
        last_activity_at: timestamp,
      })
      .onConflict(oc => oc.columns(['trigger_id', 'thread_ref']).doUpdateSet({ last_activity_at: timestamp }))
      .returningAll()
      .executeTakeFirstOrThrow();
  }
}
