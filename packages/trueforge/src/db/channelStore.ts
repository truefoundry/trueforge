/** DB-backed agent channels: one `agent_channel` row connects an external messaging app to an agent. */
import type { Subject, TokenPagination } from '@truefoundry/trueforge-core/agent-session';
import { ChannelManifestSchema, type ChannelManifest, type ChannelStatus, type ChannelType } from '../schemas/channel';

export interface ChannelRecord {
  id: string;
  tenant_id: string;
  type: ChannelType;
  agent_id: string;
  /** Create-time copy of the agent's name; agents cannot be renamed. */
  agent_name: string;
  /** Slug-shaped label, unique per agent. */
  name: string;
  /** The external app's id; the Slack app id for `slack`. */
  external_ref: string;
  manifest: ChannelManifest;
  status: ChannelStatus;
  created_by_subject: Subject;
  /** ISO-8601 UTC instant. */
  created_at: string;
  /** ISO-8601 UTC instant. */
  updated_at: string;
}

/** Re-parse persisted manifest JSON so schema defaults materialize for rows written before a field existed. */
export function parseStoredChannelManifest(manifest: unknown): ChannelManifest {
  return ChannelManifestSchema.parse(manifest);
}

/** The external app a manifest belongs to; the Slack app id for `slack`. */
export function channelExternalRef(manifest: ChannelManifest): string {
  return manifest.app_id;
}

export interface GetChannelInput {
  tenant_id: string;
  id: string;
}

export interface ListChannelsInput {
  tenant_id: string;
  /** When set, only this agent's channels. */
  agent_id: string | undefined;
  limit: number;
  page_token: string | undefined;
}

/** All of one agent's channels; at most one per type, so unpaginated. */
export interface ListAgentChannelsInput {
  tenant_id: string;
  agent_id: string;
}

export interface CreateChannelInput {
  tenant_id: string;
  agent_id: string;
  agent_name: string;
  name: string;
  manifest: ChannelManifest;
  created_by_subject: Subject;
}

/** Replaces the name and manifest of an existing channel; the agent is fixed at create. */
export interface UpdateChannelInput {
  tenant_id: string;
  id: string;
  name: string;
  manifest: ChannelManifest;
}

export interface DeleteChannelInput {
  tenant_id: string;
  id: string;
}

/** Channel name already taken for this agent. */
export class ChannelNameConflictError extends Error {
  readonly tenant_id: string;
  readonly channel_name: string;

  constructor({ tenant_id, name }: { tenant_id: string; name: string }, options?: ErrorOptions) {
    super(`Channel name already exists for this agent: ${name}`, options);
    this.name = 'ChannelNameConflictError';
    this.tenant_id = tenant_id;
    this.channel_name = name;
  }
}

/** The agent already has a channel of this type. */
export class ChannelAgentTypeConflictError extends Error {
  readonly type: ChannelType;

  constructor({ type }: { type: ChannelType }, options?: ErrorOptions) {
    super(`Agent already has a ${type} channel`, options);
    this.name = 'ChannelAgentTypeConflictError';
    this.type = type;
  }
}

/** The agent was deleted before the channel could be saved. */
export class ChannelAgentNotFoundError extends Error {
  readonly agent_id: string;

  constructor({ agent_id }: { agent_id: string }, options?: ErrorOptions) {
    super(`Agent not found: ${agent_id}`, options);
    this.name = 'ChannelAgentNotFoundError';
    this.agent_id = agent_id;
  }
}

/** The external app (e.g. Slack app) already backs another channel. */
export class ChannelExternalRefConflictError extends Error {
  readonly type: ChannelType;
  readonly external_ref: string;

  constructor({ type, external_ref }: { type: ChannelType; external_ref: string }, options?: ErrorOptions) {
    super(`A ${type} channel already exists for ${external_ref}`, options);
    this.name = 'ChannelExternalRefConflictError';
    this.type = type;
    this.external_ref = external_ref;
  }
}

export interface IChannelStore<TTransaction = never> {
  getChannel(input: GetChannelInput, transaction?: TTransaction): Promise<ChannelRecord | undefined>;
  /**
   * Load one channel while holding a row lock for the lifetime of `transaction`.
   * Postgres: `SELECT … FOR UPDATE`. SQLite: plain read under a write txn.
   */
  getChannelForUpdate(input: GetChannelInput, transaction: TTransaction): Promise<ChannelRecord | undefined>;
  listChannels(
    input: ListChannelsInput,
    transaction?: TTransaction,
  ): Promise<{ data: ChannelRecord[]; pagination: TokenPagination }>;
  listAgentChannels(input: ListAgentChannelsInput, transaction?: TTransaction): Promise<ChannelRecord[]>;
  /** Same as listAgentChannels, holding row locks for the lifetime of `transaction` (Postgres `FOR UPDATE`). */
  listAgentChannelsForUpdate(input: ListAgentChannelsInput, transaction: TTransaction): Promise<ChannelRecord[]>;
  /**
   * Throws ChannelAgentTypeConflictError, ChannelNameConflictError or ChannelExternalRefConflictError,
   * and ChannelAgentNotFoundError when the agent is gone.
   */
  createChannel(input: CreateChannelInput, transaction?: TTransaction): Promise<ChannelRecord>;
  /** Same conflicts as create. Returns undefined when the channel is gone. */
  updateChannel(input: UpdateChannelInput, transaction?: TTransaction): Promise<ChannelRecord | undefined>;
  /** Returns whether a row was removed. */
  deleteChannel(input: DeleteChannelInput, transaction?: TTransaction): Promise<boolean>;
}
