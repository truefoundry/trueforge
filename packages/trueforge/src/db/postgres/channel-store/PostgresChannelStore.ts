import { SubjectSchema, type TokenPagination } from '@truefoundry/trueforge-core/agent-session';
import {
  decodeOffsetPageToken,
  paginateOffsetRows,
} from '@truefoundry/trueforge-core/agent-session/store/OffsetPageToken';
import type { Kysely, Selectable, Transaction } from 'kysely';
import type { ChannelManifest } from '../../../schemas/channel';
import { newId } from '../../../utils/id';
import {
  ChannelAgentNotFoundError,
  ChannelAgentTypeConflictError,
  channelExternalRef,
  ChannelExternalRefConflictError,
  parseStoredChannelManifest,
  type ChannelRecord,
  type ChannelThreadRecord,
  type CreateChannelInput,
  type DeleteChannelInput,
  type GetChannelByExternalRefInput,
  type GetChannelInput,
  type GetChannelThreadInput,
  type IChannelStore,
  type ListChannelsInput,
  type SubscribeChannelThreadInput,
  type UpdateChannelInput,
} from '../../channelStore';
import { CHANNEL_AGENT_ID_FK, CHANNEL_AGENT_TYPE_UQ, CHANNEL_EXTERNAL_REF_UQ } from '../../indexes';
import { isPgConstraint } from '../client';
import { json, now, whereCreatedByOrAgentIds } from '../sqlExpressions';
import type { ChannelTable, ChannelThreadTable, Database } from '../types';

function toRecord(row: Selectable<ChannelTable>): ChannelRecord {
  return {
    id: row.id,
    tenant_id: row.tenant_id,
    type: row.type,
    agent_id: row.agent_id,
    agent_name: row.agent_name,
    external_ref: row.external_ref,
    manifest: parseStoredChannelManifest(row.manifest),
    status: row.status,
    created_by_subject: SubjectSchema.parse(row.created_by_subject),
    created_at: row.created_at.toISOString(),
    updated_at: row.updated_at.toISOString(),
  };
}

function toConflictError(manifest: ChannelManifest, error: unknown): Error | undefined {
  if (isPgConstraint(error, CHANNEL_AGENT_TYPE_UQ)) {
    return new ChannelAgentTypeConflictError({ type: manifest.type }, { cause: error });
  }
  if (isPgConstraint(error, CHANNEL_EXTERNAL_REF_UQ)) {
    return new ChannelExternalRefConflictError(
      { type: manifest.type, external_ref: channelExternalRef(manifest) },
      { cause: error },
    );
  }
  return undefined;
}

export class PostgresChannelStore implements IChannelStore<Transaction<Database>> {
  readonly #db: Kysely<Database>;

  constructor(db: Kysely<Database>) {
    this.#db = db;
  }

  async getChannel(input: GetChannelInput, transaction?: Transaction<Database>): Promise<ChannelRecord | undefined> {
    const db = transaction ?? this.#db;
    const row = await db
      .selectFrom('channel')
      .selectAll()
      .where('tenant_id', '=', input.tenant_id)
      .where('id', '=', input.id)
      .executeTakeFirst();
    return row === undefined ? undefined : toRecord(row);
  }

  async getChannelForUpdate(
    input: GetChannelInput,
    transaction: Transaction<Database>,
  ): Promise<ChannelRecord | undefined> {
    const row = await transaction
      .selectFrom('channel')
      .selectAll()
      .where('tenant_id', '=', input.tenant_id)
      .where('id', '=', input.id)
      .forUpdate()
      .executeTakeFirst();
    return row === undefined ? undefined : toRecord(row);
  }

  async getChannelByExternalRef(
    input: GetChannelByExternalRefInput,
    transaction?: Transaction<Database>,
  ): Promise<ChannelRecord | undefined> {
    const db = transaction ?? this.#db;
    const row = await db
      .selectFrom('channel')
      .selectAll()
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
      .selectAll()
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
      if (isPgConstraint(error, CHANNEL_AGENT_ID_FK)) {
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

  async getChannelThread(
    input: GetChannelThreadInput,
    transaction?: Transaction<Database>,
  ): Promise<ChannelThreadRecord | undefined> {
    const db = transaction ?? this.#db;
    const row = await db
      .selectFrom('channel_thread')
      .selectAll()
      .where('channel_id', '=', input.channel_id)
      .where('thread_ref', '=', input.thread_ref)
      .executeTakeFirst();
    return row === undefined ? undefined : toThreadRecord(row);
  }

  async subscribeChannelThread(
    input: SubscribeChannelThreadInput,
    transaction?: Transaction<Database>,
  ): Promise<ChannelThreadRecord> {
    const db = transaction ?? this.#db;
    await db
      .insertInto('channel_thread')
      .values({ ...input, created_at: now() })
      .onConflict(oc => oc.columns(['channel_id', 'thread_ref']).doNothing())
      .execute();
    const row = await db
      .selectFrom('channel_thread')
      .selectAll()
      .where('channel_id', '=', input.channel_id)
      .where('thread_ref', '=', input.thread_ref)
      .executeTakeFirstOrThrow();
    return toThreadRecord(row);
  }
}

function toThreadRecord(row: Selectable<ChannelThreadTable>): ChannelThreadRecord {
  return {
    channel_id: row.channel_id,
    thread_ref: row.thread_ref,
    session_id: row.session_id,
    created_at: row.created_at.toISOString(),
  };
}
