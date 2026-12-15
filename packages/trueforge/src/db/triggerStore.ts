/**
 * DB-backed agent triggers: one `agent_trigger` row binds an external source to an agent.
 * A Slack trigger holds its app credentials in the manifest and is found for inbound events
 * by `(type, external_ref)`, where `external_ref` is the Slack app id.
 *
 * Implementations: PostgresTriggerStore and SqliteTriggerStore.
 */
import type { Subject, TokenPagination } from '@truefoundry/trueforge-core/agent-session';
import {
  StoredTriggerManifestSchema,
  type StoredTriggerManifest,
  type TriggerStatus,
  type TriggerType,
} from '../schemas/trigger';

export interface TriggerRecord {
  id: string;
  tenant_id: string;
  type: TriggerType;
  agent_id: string;
  /** Agent name when the trigger was last bound. */
  agent_name: string;
  /** Slug-shaped label, unique per agent. */
  name: string;
  /** Inbound routing key; the Slack app id for `slack`. */
  external_ref: string | null;
  manifest: StoredTriggerManifest;
  status: TriggerStatus;
  created_by_subject: Subject;
  /** ISO-8601 UTC instant. */
  created_at: string;
  /** ISO-8601 UTC instant. */
  updated_at: string;
}

/** Re-parse persisted manifest JSON so schema defaults materialize for rows written before a field existed. */
export function parseStoredTriggerManifest(manifest: unknown): StoredTriggerManifest {
  return StoredTriggerManifestSchema.parse(manifest);
}

/** The routing key a manifest is found by inbound. */
export function triggerExternalRef(manifest: StoredTriggerManifest): string {
  return manifest.app_id;
}

export interface GetTriggerInput {
  tenant_id: string;
  id: string;
}

/** Inbound lookup; external refs are globally unique per type, so no tenant is needed. */
export interface GetTriggerByExternalRefInput {
  type: TriggerType;
  external_ref: string;
}

export interface ListTriggersInput {
  tenant_id: string;
  /** When set, only this agent's triggers. */
  agent_id: string | undefined;
  limit: number;
  page_token: string | undefined;
}

export interface ListActiveTriggersByAgentInput {
  tenant_id: string;
  agent_id: string;
}

export interface CreateTriggerInput {
  tenant_id: string;
  agent_id: string;
  agent_name: string;
  name: string;
  manifest: StoredTriggerManifest;
  created_by_subject: Subject;
}

/** Replaces the agent binding, name and manifest of an existing trigger. */
export interface UpdateTriggerInput {
  tenant_id: string;
  id: string;
  agent_id: string;
  agent_name: string;
  name: string;
  manifest: StoredTriggerManifest;
}

export interface DeleteTriggerInput {
  tenant_id: string;
  id: string;
}

/** An external thread the trigger's bot is subscribed to, and the session answering in it. */
export interface ChannelThreadRecord {
  trigger_id: string;
  thread_ref: string;
  session_id: string;
  /** ISO-8601 UTC instant. */
  created_at: string;
  /** ISO-8601 UTC instant. */
  last_activity_at: string;
}

export interface GetChannelThreadInput {
  trigger_id: string;
  thread_ref: string;
}

export interface UpsertChannelThreadInput {
  trigger_id: string;
  thread_ref: string;
  session_id: string;
}

/** Trigger name already taken for this agent. */
export class TriggerNameConflictError extends Error {
  readonly tenant_id: string;
  readonly trigger_name: string;

  constructor({ tenant_id, name }: { tenant_id: string; name: string }, options?: ErrorOptions) {
    super(`Trigger name already exists for this agent: ${name}`, options);
    this.name = 'TriggerNameConflictError';
    this.tenant_id = tenant_id;
    this.trigger_name = name;
  }
}

/** The external source (e.g. Slack app) already backs another trigger. */
export class TriggerExternalRefConflictError extends Error {
  readonly type: TriggerType;
  readonly external_ref: string;

  constructor({ type, external_ref }: { type: TriggerType; external_ref: string }, options?: ErrorOptions) {
    super(`A ${type} trigger already exists for ${external_ref}`, options);
    this.name = 'TriggerExternalRefConflictError';
    this.type = type;
    this.external_ref = external_ref;
  }
}

export interface ITriggerStore<TTransaction = never> {
  getTrigger(input: GetTriggerInput, transaction?: TTransaction): Promise<TriggerRecord | undefined>;
  /**
   * Load one trigger while holding a row lock for the lifetime of `transaction`.
   * Postgres: `SELECT … FOR UPDATE`. SQLite: plain read under a write txn.
   */
  getTriggerForUpdate(input: GetTriggerInput, transaction: TTransaction): Promise<TriggerRecord | undefined>;
  getTriggerByExternalRef(
    input: GetTriggerByExternalRefInput,
    transaction?: TTransaction,
  ): Promise<TriggerRecord | undefined>;
  listTriggers(
    input: ListTriggersInput,
    transaction?: TTransaction,
  ): Promise<{ data: TriggerRecord[]; pagination: TokenPagination }>;
  listActiveTriggersByAgent(
    input: ListActiveTriggersByAgentInput,
    transaction?: TTransaction,
  ): Promise<TriggerRecord[]>;
  /** Throws {@link TriggerNameConflictError} or {@link TriggerExternalRefConflictError}. */
  createTrigger(input: CreateTriggerInput, transaction?: TTransaction): Promise<TriggerRecord>;
  /** Same conflicts as create. Returns undefined when the trigger is gone. */
  updateTrigger(input: UpdateTriggerInput, transaction?: TTransaction): Promise<TriggerRecord | undefined>;
  /** Returns whether a row was removed. */
  deleteTrigger(input: DeleteTriggerInput, transaction?: TTransaction): Promise<boolean>;

  getChannelThread(input: GetChannelThreadInput, transaction?: TTransaction): Promise<ChannelThreadRecord | undefined>;
  /**
   * Maps the thread to the session, or refreshes `last_activity_at` when it is already mapped.
   * An existing mapping keeps its session: one session per trigger per thread.
   */
  upsertChannelThread(input: UpsertChannelThreadInput, transaction?: TTransaction): Promise<ChannelThreadRecord>;
}
