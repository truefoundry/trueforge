import { SubjectSchema, type TokenPagination } from '@truefoundry/trueforge-core/agent-session';
import {
  decodeOffsetPageToken,
  paginateOffsetRows,
} from '@truefoundry/trueforge-core/agent-session/store/OffsetPageToken';
import type { Kysely, Selectable, Transaction } from 'kysely';
import type { StoredTriggerManifest } from '../../../schemas/trigger';
import { newId } from '../../../utils/id';
import { AGENT_TRIGGER_EXTERNAL_REF_UQ } from '../../indexes';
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
import { isPgConstraint, isUniqueViolation } from '../client';
import { json, now } from '../sqlExpressions';
import type { AgentTriggerTable, ChannelThreadTable, Database } from '../types';

function toRecord(row: Selectable<AgentTriggerTable>): TriggerRecord {
  return {
    id: row.id,
    tenant_id: row.tenant_id,
    type: row.type,
    agent_id: row.agent_id,
    agent_name: row.agent_name,
    name: row.name,
    external_ref: row.external_ref,
    manifest: parseStoredTriggerManifest(row.manifest),
    status: row.status,
    created_by_subject: SubjectSchema.parse(row.created_by_subject),
    created_at: row.created_at.toISOString(),
    updated_at: row.updated_at.toISOString(),
  };
}

function toThreadRecord(row: Selectable<ChannelThreadTable>): ChannelThreadRecord {
  return {
    trigger_id: row.trigger_id,
    thread_ref: row.thread_ref,
    session_id: row.session_id,
    created_at: row.created_at.toISOString(),
    last_activity_at: row.last_activity_at.toISOString(),
  };
}

function toConflictError(
  input: { tenant_id: string; name: string; manifest: StoredTriggerManifest },
  error: unknown,
): Error {
  if (isPgConstraint(error, AGENT_TRIGGER_EXTERNAL_REF_UQ)) {
    return new TriggerExternalRefConflictError(
      { type: input.manifest.type, external_ref: triggerExternalRef(input.manifest) },
      { cause: error },
    );
  }
  return new TriggerNameConflictError({ tenant_id: input.tenant_id, name: input.name }, { cause: error });
}

export class PostgresTriggerStore implements ITriggerStore<Transaction<Database>> {
  readonly #db: Kysely<Database>;

  constructor(db: Kysely<Database>) {
    this.#db = db;
  }

  async getTrigger(input: GetTriggerInput, transaction?: Transaction<Database>): Promise<TriggerRecord | undefined> {
    const db = transaction ?? this.#db;
    const row = await db
      .selectFrom('agent_trigger')
      .selectAll()
      .where('tenant_id', '=', input.tenant_id)
      .where('id', '=', input.id)
      .executeTakeFirst();
    return row === undefined ? undefined : toRecord(row);
  }

  async getTriggerForUpdate(
    input: GetTriggerInput,
    transaction: Transaction<Database>,
  ): Promise<TriggerRecord | undefined> {
    const row = await transaction
      .selectFrom('agent_trigger')
      .selectAll()
      .where('tenant_id', '=', input.tenant_id)
      .where('id', '=', input.id)
      .forUpdate()
      .executeTakeFirst();
    return row === undefined ? undefined : toRecord(row);
  }

  async getTriggerByExternalRef(
    input: GetTriggerByExternalRefInput,
    transaction?: Transaction<Database>,
  ): Promise<TriggerRecord | undefined> {
    const db = transaction ?? this.#db;
    const row = await db
      .selectFrom('agent_trigger')
      .selectAll()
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
    let query = db.selectFrom('agent_trigger').selectAll().where('tenant_id', '=', input.tenant_id);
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
      .selectAll()
      .where('tenant_id', '=', input.tenant_id)
      .where('agent_id', '=', input.agent_id)
      .where('status', '=', 'active')
      .orderBy('name')
      .execute();
    return rows.map(toRecord);
  }

  async createTrigger(input: CreateTriggerInput, transaction?: Transaction<Database>): Promise<TriggerRecord> {
    const db = transaction ?? this.#db;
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
          manifest: json(input.manifest),
          status: input.manifest.status,
          created_by_subject: json(input.created_by_subject),
          created_at: now(),
          updated_at: now(),
        })
        .returningAll()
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
          manifest: json(input.manifest),
          status: input.manifest.status,
          updated_at: now(),
        })
        .where('tenant_id', '=', input.tenant_id)
        .where('id', '=', input.id)
        .returningAll()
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
    const row = await db
      .selectFrom('channel_thread')
      .selectAll()
      .where('trigger_id', '=', input.trigger_id)
      .where('thread_ref', '=', input.thread_ref)
      .executeTakeFirst();
    return row === undefined ? undefined : toThreadRecord(row);
  }

  async upsertChannelThread(
    input: UpsertChannelThreadInput,
    transaction?: Transaction<Database>,
  ): Promise<ChannelThreadRecord> {
    const db = transaction ?? this.#db;
    const row = await db
      .insertInto('channel_thread')
      .values({
        trigger_id: input.trigger_id,
        thread_ref: input.thread_ref,
        session_id: input.session_id,
        created_at: now(),
        last_activity_at: now(),
      })
      .onConflict(oc => oc.columns(['trigger_id', 'thread_ref']).doUpdateSet({ last_activity_at: now() }))
      .returningAll()
      .executeTakeFirstOrThrow();
    return toThreadRecord(row);
  }
}
