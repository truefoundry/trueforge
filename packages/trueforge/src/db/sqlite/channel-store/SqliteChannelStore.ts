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
  ChannelNameConflictError,
  parseStoredChannelManifest,
  type ChannelRecord,
  type CreateChannelInput,
  type DeleteChannelInput,
  type GetChannelInput,
  type IChannelStore,
  type ListAgentChannelsInput,
  type ListChannelsInput,
  type UpdateChannelInput,
} from '../../channelStore';
import { isForeignKeyViolation, isUniqueViolation } from '../client';
import { jsonbBind, jsonText, nowIso } from '../sqlExpressions';
import type { Database } from '../types';

/** Column list projecting JSONB columns as parsed JSON (see JSON_RESULT_COLUMNS). */
function channelColumns(eb: ExpressionBuilder<Database, 'agent_channel'>) {
  return [
    'id' as const,
    'tenant_id' as const,
    'type' as const,
    'agent_id' as const,
    'agent_name' as const,
    'name' as const,
    'external_ref' as const,
    jsonText<ChannelManifest>(eb.ref('manifest')).as('manifest'),
    'status' as const,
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
  name: string;
  external_ref: string;
  manifest: ChannelManifest;
  status: ChannelStatus;
  created_by_subject: Subject;
  created_at: string;
  updated_at: string;
}

function toRecord(row: ChannelRow): ChannelRecord {
  return {
    ...row,
    manifest: parseStoredChannelManifest(row.manifest),
    created_by_subject: SubjectSchema.parse(row.created_by_subject),
  };
}

/**
 * better-sqlite3 names the violated columns in the message, e.g. `agent_channel.type, agent_channel.external_ref`.
 * Read by shape like isUniqueViolation: the native error can come from another realm, so `instanceof Error` fails.
 */
function violatedColumns(error: unknown): string {
  if (typeof error !== 'object' || error === null || !('message' in error)) {
    return '';
  }
  return typeof error.message === 'string' ? error.message : '';
}

function toConflictError(input: { tenant_id: string; name: string; manifest: ChannelManifest }, error: unknown): Error {
  const columns = violatedColumns(error);
  if (columns.includes('agent_channel.agent_id, agent_channel.type')) {
    return new ChannelAgentTypeConflictError({ type: input.manifest.type }, { cause: error });
  }
  if (columns.includes('agent_channel.external_ref')) {
    return new ChannelExternalRefConflictError(
      { type: input.manifest.type, external_ref: channelExternalRef(input.manifest) },
      { cause: error },
    );
  }
  return new ChannelNameConflictError({ tenant_id: input.tenant_id, name: input.name }, { cause: error });
}

export class SqliteChannelStore implements IChannelStore<Transaction<Database>> {
  readonly #db: Kysely<Database>;

  constructor(db: Kysely<Database>) {
    this.#db = db;
  }

  async getChannel(input: GetChannelInput, transaction?: Transaction<Database>): Promise<ChannelRecord | undefined> {
    const db = transaction ?? this.#db;
    const row = await db
      .selectFrom('agent_channel')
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

  async listChannels(
    input: ListChannelsInput,
    transaction?: Transaction<Database>,
  ): Promise<{ data: ChannelRecord[]; pagination: TokenPagination }> {
    const offset = decodeOffsetPageToken(input.page_token);
    const db = transaction ?? this.#db;
    let query = db.selectFrom('agent_channel').select(channelColumns).where('tenant_id', '=', input.tenant_id);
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

  async listAgentChannels(
    input: ListAgentChannelsInput,
    transaction?: Transaction<Database>,
  ): Promise<ChannelRecord[]> {
    const db = transaction ?? this.#db;
    const rows = await db
      .selectFrom('agent_channel')
      .select(channelColumns)
      .where('tenant_id', '=', input.tenant_id)
      .where('agent_id', '=', input.agent_id)
      .orderBy('id')
      .execute();
    return rows.map(toRecord);
  }

  /** Kysely runs one SQLite transaction at a time on its single connection, so a plain read is enough. */
  async listAgentChannelsForUpdate(
    input: ListAgentChannelsInput,
    transaction: Transaction<Database>,
  ): Promise<ChannelRecord[]> {
    return await this.listAgentChannels(input, transaction);
  }

  async createChannel(input: CreateChannelInput, transaction?: Transaction<Database>): Promise<ChannelRecord> {
    const db = transaction ?? this.#db;
    const timestamp = nowIso();
    try {
      const row = await db
        .insertInto('agent_channel')
        .values({
          id: newId(),
          tenant_id: input.tenant_id,
          type: input.manifest.type,
          agent_id: input.agent_id,
          agent_name: input.agent_name,
          name: input.name,
          external_ref: channelExternalRef(input.manifest),
          manifest: jsonbBind(input.manifest),
          status: input.manifest.status,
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
      if (isUniqueViolation(error)) {
        throw toConflictError(input, error);
      }
      throw error;
    }
  }

  async updateChannel(
    input: UpdateChannelInput,
    transaction?: Transaction<Database>,
  ): Promise<ChannelRecord | undefined> {
    const db = transaction ?? this.#db;
    try {
      const row = await db
        .updateTable('agent_channel')
        .set({
          type: input.manifest.type,
          name: input.name,
          external_ref: channelExternalRef(input.manifest),
          manifest: jsonbBind(input.manifest),
          status: input.manifest.status,
          updated_at: nowIso(),
        })
        .where('tenant_id', '=', input.tenant_id)
        .where('id', '=', input.id)
        .returning(channelColumns)
        .executeTakeFirst();
      return row === undefined ? undefined : toRecord(row);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw toConflictError(input, error);
      }
      throw error;
    }
  }

  async deleteChannel(input: DeleteChannelInput, transaction?: Transaction<Database>): Promise<boolean> {
    const db = transaction ?? this.#db;
    const result = await db
      .deleteFrom('agent_channel')
      .where('tenant_id', '=', input.tenant_id)
      .where('id', '=', input.id)
      .executeTakeFirst();
    return result.numDeletedRows > 0n;
  }
}
