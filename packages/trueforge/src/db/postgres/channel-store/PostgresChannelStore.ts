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
import { AGENT_CHANNEL_AGENT_ID_FK, AGENT_CHANNEL_AGENT_TYPE_UQ, AGENT_CHANNEL_EXTERNAL_REF_UQ } from '../../indexes';
import { isPgConstraint, isUniqueViolation } from '../client';
import { json, now } from '../sqlExpressions';
import type { AgentChannelTable, Database } from '../types';

function toRecord(row: Selectable<AgentChannelTable>): ChannelRecord {
  return {
    id: row.id,
    tenant_id: row.tenant_id,
    type: row.type,
    agent_id: row.agent_id,
    agent_name: row.agent_name,
    name: row.name,
    external_ref: row.external_ref,
    manifest: parseStoredChannelManifest(row.manifest),
    status: row.status,
    created_by_subject: SubjectSchema.parse(row.created_by_subject),
    created_at: row.created_at.toISOString(),
    updated_at: row.updated_at.toISOString(),
  };
}

function toConflictError(input: { tenant_id: string; name: string; manifest: ChannelManifest }, error: unknown): Error {
  if (isPgConstraint(error, AGENT_CHANNEL_AGENT_TYPE_UQ)) {
    return new ChannelAgentTypeConflictError({ type: input.manifest.type }, { cause: error });
  }
  if (isPgConstraint(error, AGENT_CHANNEL_EXTERNAL_REF_UQ)) {
    return new ChannelExternalRefConflictError(
      { type: input.manifest.type, external_ref: channelExternalRef(input.manifest) },
      { cause: error },
    );
  }
  return new ChannelNameConflictError({ tenant_id: input.tenant_id, name: input.name }, { cause: error });
}

export class PostgresChannelStore implements IChannelStore<Transaction<Database>> {
  readonly #db: Kysely<Database>;

  constructor(db: Kysely<Database>) {
    this.#db = db;
  }

  async getChannel(input: GetChannelInput, transaction?: Transaction<Database>): Promise<ChannelRecord | undefined> {
    const db = transaction ?? this.#db;
    const row = await db
      .selectFrom('agent_channel')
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
      .selectFrom('agent_channel')
      .selectAll()
      .where('tenant_id', '=', input.tenant_id)
      .where('id', '=', input.id)
      .forUpdate()
      .executeTakeFirst();
    return row === undefined ? undefined : toRecord(row);
  }

  async listChannels(
    input: ListChannelsInput,
    transaction?: Transaction<Database>,
  ): Promise<{ data: ChannelRecord[]; pagination: TokenPagination }> {
    const offset = decodeOffsetPageToken(input.page_token);
    const db = transaction ?? this.#db;
    let query = db.selectFrom('agent_channel').selectAll().where('tenant_id', '=', input.tenant_id);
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
      .selectAll()
      .where('tenant_id', '=', input.tenant_id)
      .where('agent_id', '=', input.agent_id)
      .orderBy('id')
      .execute();
    return rows.map(toRecord);
  }

  async listAgentChannelsForUpdate(
    input: ListAgentChannelsInput,
    transaction: Transaction<Database>,
  ): Promise<ChannelRecord[]> {
    const rows = await transaction
      .selectFrom('agent_channel')
      .selectAll()
      .where('tenant_id', '=', input.tenant_id)
      .where('agent_id', '=', input.agent_id)
      .orderBy('id')
      .forUpdate()
      .execute();
    return rows.map(toRecord);
  }

  async createChannel(input: CreateChannelInput, transaction?: Transaction<Database>): Promise<ChannelRecord> {
    const db = transaction ?? this.#db;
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
      if (isPgConstraint(error, AGENT_CHANNEL_AGENT_ID_FK)) {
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
