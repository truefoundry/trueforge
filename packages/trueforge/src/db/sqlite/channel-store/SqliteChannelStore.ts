import { SubjectSchema, type Subject, type TokenPagination } from '@truefoundry/trueforge-core/agent-session';
import {
  decodeOffsetPageToken,
  paginateOffsetRows,
} from '@truefoundry/trueforge-core/agent-session/store/OffsetPageToken';
import type { ExpressionBuilder, Kysely, Transaction } from 'kysely';
import type { ChannelManifest, ChannelStatus, ChannelType } from '../../../schemas/channel';
import { newId } from '../../../utils/id';
import {
  ChannelAgentNotFoundError,
  ChannelAgentTypeConflictError,
  channelExternalRef,
  ChannelExternalRefConflictError,
  parseStoredChannelManifest,
  type ChannelRecord,
  type ChannelSubscriptionRecord,
  type CreateChannelInput,
  type DeleteChannelInput,
  type GetChannelByExternalRefInput,
  type GetChannelInput,
  type GetChannelSubscriptionInput,
  type GetOrCreateChannelSubscriptionInput,
  type IChannelStore,
  type ListChannelsInput,
  type UpdateChannelInput,
} from '../../channelStore';
import { isForeignKeyViolation, isUniqueViolation } from '../client';
import { jsonbBind, jsonText, nowIso, whereCreatedByOrAgentIds } from '../sqlExpressions';
import type { Database } from '../types';

/** Column list projecting JSONB columns as parsed JSON (see JSON_RESULT_COLUMNS). */
function channelColumns(eb: ExpressionBuilder<Database, 'channel'>) {
  return [
    'id' as const,
    'tenant_id' as const,
    'type' as const,
    'agent_id' as const,
    'agent_name' as const,
    'external_ref' as const,
    jsonText<ChannelManifest>(eb.ref('manifest')).as('manifest'),
    'status' as const,
    'self_subscribe' as const,
    jsonText<Subject>(eb.ref('created_by_subject')).as('created_by_subject'),
    'created_at' as const,
    'updated_at' as const,
  ];
}

interface ChannelRow {
  id: string;
  tenant_id: string;
  type: ChannelType;
  agent_id: string;
  agent_name: string;
  external_ref: string;
  manifest: ChannelManifest;
  status: ChannelStatus;
  self_subscribe: number;
  created_by_subject: Subject;
  created_at: string;
  updated_at: string;
}

function toRecord(row: ChannelRow): ChannelRecord {
  return {
    ...row,
    manifest: parseStoredChannelManifest(row.manifest),
    self_subscribe: row.self_subscribe === 1,
    created_by_subject: SubjectSchema.parse(row.created_by_subject),
  };
}

/**
 * better-sqlite3 names the violated columns in the message, e.g. `channel.type, channel.external_ref`.
 * Read by shape like isUniqueViolation: the native error can come from another realm, so `instanceof Error` fails.
 */
function violatedColumns(error: unknown): string {
  if (typeof error !== 'object' || error === null || !('message' in error)) {
    return '';
  }
  return typeof error.message === 'string' ? error.message : '';
}

function toConflictError(manifest: ChannelManifest, error: unknown): Error | undefined {
  if (!isUniqueViolation(error)) {
    return undefined;
  }
  const columns = violatedColumns(error);
  if (columns.includes('channel.agent_id, channel.type')) {
    return new ChannelAgentTypeConflictError({ type: manifest.type }, { cause: error });
  }
  if (columns.includes('channel.external_ref')) {
    return new ChannelExternalRefConflictError(
      { type: manifest.type, external_ref: channelExternalRef(manifest) },
      { cause: error },
    );
  }
  return undefined;
}

export class SqliteChannelStore implements IChannelStore<Transaction<Database>> {
  readonly #db: Kysely<Database>;

  constructor(db: Kysely<Database>) {
    this.#db = db;
  }

  async getChannel(input: GetChannelInput, transaction?: Transaction<Database>): Promise<ChannelRecord | undefined> {
    const db = transaction ?? this.#db;
    const row = await db
      .selectFrom('channel')
      .select(channelColumns)
      .where('tenant_id', '=', input.tenant_id)
      .where('id', '=', input.id)
      .executeTakeFirst();
    return row === undefined ? undefined : toRecord(row);
  }

  /** SQLite has no row-level FOR UPDATE; the write transaction (BEGIN IMMEDIATE) serializes writers. */
  async getChannelForUpdate(
    input: GetChannelInput,
    transaction: Transaction<Database>,
  ): Promise<ChannelRecord | undefined> {
    return await this.getChannel(input, transaction);
  }

  async getChannelByExternalRef(
    input: GetChannelByExternalRefInput,
    transaction?: Transaction<Database>,
  ): Promise<ChannelRecord | undefined> {
    const db = transaction ?? this.#db;
    const row = await db
      .selectFrom('channel')
      .select(channelColumns)
      .where('type', '=', input.type)
      .where('external_ref', '=', input.external_ref)
      .executeTakeFirst();
    return row === undefined ? undefined : toRecord(row);
  }

  async listChannels(
    input: ListChannelsInput,
    transaction?: Transaction<Database>,
  ): Promise<{ data: ChannelRecord[]; pagination: TokenPagination }> {
    const offset = decodeOffsetPageToken(input.page_token);
    const db = transaction ?? this.#db;
    if (input.agent_names.length === 0) {
      return { data: [], pagination: { limit: input.limit } };
    }
    const query = db
      .selectFrom('channel')
      .select(channelColumns)
      .where('tenant_id', '=', input.tenant_id)
      .where('agent_name', 'in', [...input.agent_names]);
    const rows = await whereCreatedByOrAgentIds(query, input.created_by_or_agent_ids)
      .orderBy('created_at', 'desc')
      .orderBy('id')
      .limit(input.limit + 1)
      .offset(offset)
      .execute();
    const { data, pagination } = paginateOffsetRows(rows, input.limit, offset);
    return { data: data.map(toRecord), pagination };
  }

  async createChannel(input: CreateChannelInput, transaction?: Transaction<Database>): Promise<ChannelRecord> {
    const db = transaction ?? this.#db;
    const timestamp = nowIso();
    try {
      const row = await db
        .insertInto('channel')
        .values({
          id: newId(),
          tenant_id: input.tenant_id,
          type: input.manifest.type,
          agent_id: input.agent_id,
          agent_name: input.agent_name,
          external_ref: channelExternalRef(input.manifest),
          manifest: jsonbBind(input.manifest),
          status: input.status,
          self_subscribe: input.self_subscribe ? 1 : 0,
          created_by_subject: jsonbBind(input.created_by_subject),
          created_at: timestamp,
          updated_at: timestamp,
        })
        .returning(channelColumns)
        .executeTakeFirstOrThrow();
      return toRecord(row);
    } catch (error) {
      if (isForeignKeyViolation(error)) {
        throw new ChannelAgentNotFoundError({ agent_id: input.agent_id }, { cause: error });
      }
      throw toConflictError(input.manifest, error) ?? error;
    }
  }

  async updateChannel(
    input: UpdateChannelInput,
    transaction?: Transaction<Database>,
  ): Promise<ChannelRecord | undefined> {
    const db = transaction ?? this.#db;
    try {
      const row = await db
        .updateTable('channel')
        .set({
          type: input.manifest.type,
          external_ref: channelExternalRef(input.manifest),
          manifest: jsonbBind(input.manifest),
          status: input.status,
          self_subscribe: input.self_subscribe ? 1 : 0,
          updated_at: nowIso(),
        })
        .where('tenant_id', '=', input.tenant_id)
        .where('id', '=', input.id)
        .returning(channelColumns)
        .executeTakeFirst();
      return row === undefined ? undefined : toRecord(row);
    } catch (error) {
      throw toConflictError(input.manifest, error) ?? error;
    }
  }

  async deleteChannel(input: DeleteChannelInput, transaction?: Transaction<Database>): Promise<boolean> {
    const db = transaction ?? this.#db;
    const result = await db
      .deleteFrom('channel')
      .where('tenant_id', '=', input.tenant_id)
      .where('id', '=', input.id)
      .executeTakeFirst();
    return result.numDeletedRows > 0n;
  }

  async getChannelSubscription(
    input: GetChannelSubscriptionInput,
    transaction?: Transaction<Database>,
  ): Promise<ChannelSubscriptionRecord | undefined> {
    const db = transaction ?? this.#db;
    return await db
      .selectFrom('channel_subscription')
      .selectAll()
      .where('tenant_id', '=', input.tenant_id)
      .where('channel_id', '=', input.channel_id)
      .where('thread_ref', '=', input.thread_ref)
      .executeTakeFirst();
  }

  async getOrCreateChannelSubscription(
    input: GetOrCreateChannelSubscriptionInput,
    transaction?: Transaction<Database>,
  ): Promise<ChannelSubscriptionRecord> {
    const db = transaction ?? this.#db;
    await db
      .insertInto('channel_subscription')
      .values(input)
      .onConflict(oc => oc.columns(['tenant_id', 'channel_id', 'thread_ref']).doNothing())
      .execute();
    return await db
      .selectFrom('channel_subscription')
      .selectAll()
      .where('tenant_id', '=', input.tenant_id)
      .where('channel_id', '=', input.channel_id)
      .where('thread_ref', '=', input.thread_ref)
      .executeTakeFirstOrThrow();
  }
}
