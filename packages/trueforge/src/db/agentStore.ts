/**
 * DB-backed configured agents: one row per agent per tenant,
 * immutable ULID `id`, unique immutable `name` within a tenant, plus a Zod-validated
 * `AgentSpec` jsonb document.
 * Implementations: PostgresAgentStore and SqliteAgentStore.
 */
import {
  AgentSpecSchema,
  type AgentSpec,
  type Subject,
  type TokenPagination,
} from '@truefoundry/trueforge-core/agent-session';
import type { ResourceName } from '../schemas/common';
import type { GetCreatorIdsInput, IResourceOwnershipStore } from './resourceOwnershipStore';

export interface AgentRecord {
  id: string;
  tenant_id: string;
  name: ResourceName;
  description: string;
  manifest: AgentSpec;
  external_id: string | null;
  created_by_subject: Subject;
  /** ISO-8601 UTC instant. */
  created_at: string;
  /** ISO-8601 UTC instant. */
  updated_at: string;
}

/**
 * Re-parse persisted manifest JSON so schema defaults (e.g. nested `config`) materialize.
 * Rows written before a config field existed omit it on disk; readers must not assume presence.
 */
export function parseStoredAgentSpec(manifest: unknown): AgentSpec {
  return AgentSpecSchema.parse(manifest);
}

/** Look up by immutable id or unique name within a tenant. */
export type GetAgentInput = { tenant_id: string } & ({ id: string } | { name: string });

export interface ListAgentsInput {
  tenant_id: string;
  /** When set, only agents whose `external_id` is in this list. */
  external_ids?: readonly string[];
  /** When set, only agents whose id is in `ids` or that `created_by_subject_id` created. */
  ids_or_created_by?: { ids: readonly string[]; created_by_subject_id: string };
  /** Case-insensitive substring match on `name`. */
  agent_name: string | undefined;
  /** When undefined, return the full matching set (no SQL LIMIT). */
  limit: number | undefined;
  page_token: string | undefined;
}

export interface GetOwnedIdsInput {
  tenant_id: string;
  ids: readonly string[];
  subject_id: string;
}

export interface GetExternalIdsByIdsInput {
  tenant_id: string;
  ids: readonly string[];
}

export interface AgentExternalIdRow {
  id: string;
  external_id: string;
}

export interface AgentRolesMigrationRow extends AgentExternalIdRow {
  tenant_id: string;
}

export interface ListAgentsWithUnmigratedRolesInput {
  limit: number;
}

export interface MarkAgentRolesMigratedInput {
  ids: readonly string[];
}

export interface CreateAgentInput {
  tenant_id: string;
  name: ResourceName;
  description: string;
  manifest: AgentSpec;
  external_id: string | null;
  created_by_subject: Subject;
}

/**
 * Patch an existing agent by immutable id. At least one of `manifest`, `description`, or
 * `external_id` is required. Provided fields replace the stored column; omitted fields are left unchanged.
 */
export interface UpdateAgentInput {
  tenant_id: string;
  id: string;
  description?: string;
  manifest?: AgentSpec;
  external_id?: string | null;
}

export interface DeleteAgentInput {
  tenant_id: string;
  id: string;
}

/** Catalog entity kind an AgentSpec references by name. */
export type AgentCatalogEntity = 'model_provider' | 'model' | 'mcp_server' | 'skill';

export interface ListAgentCatalogUsageInput {
  tenant_id: string;
  entity: AgentCatalogEntity;
  /** Fully-qualified `provider/model` names for `model`; the provider, server, or skill name otherwise. */
  names: readonly string[];
}

/** One agent paired with one name it references; an agent repeats per matched name. */
export interface AgentCatalogUsageRow {
  agent_name: string;
  /** The matched entry from the requested `names`. */
  reference_name: string;
}

export interface ListAgentNamesUsingSandboxEnvironmentInput {
  tenant_id: string;
  environment_name: string;
}

/** Unique `(tenant_id, name)` violation on create. */
export class AgentNameConflictError extends Error {
  readonly tenant_id: string;
  readonly agent_name: string;

  constructor({ tenant_id, name }: { tenant_id: string; name: string }, options?: ErrorOptions) {
    super(`Agent name already exists: ${name}`, options);
    this.name = 'AgentNameConflictError';
    this.tenant_id = tenant_id;
    this.agent_name = name;
  }
}

/** Unique `(tenant_id, external_id)` violation when `external_id` is set. */
export class AgentExternalIdConflictError extends Error {
  readonly tenant_id: string;
  readonly external_id: string;

  constructor({ tenant_id, external_id }: { tenant_id: string; external_id: string }, options?: ErrorOptions) {
    super(`Agent already exists for external id: ${external_id}`, options);
    this.name = 'AgentExternalIdConflictError';
    this.tenant_id = tenant_id;
    this.external_id = external_id;
  }
}

export interface IAgentStore<TTransaction = never> extends IResourceOwnershipStore {
  listAgents(
    input: ListAgentsInput,
    transaction?: TTransaction,
  ): Promise<{ data: AgentRecord[]; pagination: TokenPagination }>;
  /** Ids among `ids` owned by `subject_id`. Empty `ids` → `[]`. */
  getOwnedIds(input: GetOwnedIdsInput, transaction?: TTransaction): Promise<readonly string[]>;
  /** Creator subject id by agent id, for the subset of `resource_ids` in the tenant. */
  getCreatorIds(input: GetCreatorIdsInput, transaction?: TTransaction): Promise<ReadonlyMap<string, string>>;
  /** Agents with a non-null `external_id` among `ids`. Empty `ids` → `[]`. */
  getExternalIdsByIds(
    input: GetExternalIdsByIdsInput,
    transaction?: TTransaction,
  ): Promise<readonly AgentExternalIdRow[]>;
  getAgent(input: GetAgentInput, transaction?: TTransaction): Promise<AgentRecord | undefined>;
  /** Inserts a new agent with a generated ULID. Throws AgentNameConflictError or AgentExternalIdConflictError on unique clash. */
  createAgent(input: CreateAgentInput, transaction?: TTransaction): Promise<AgentRecord>;
  /** Patches `manifest`, `description`, and/or `external_id`. Throws AgentExternalIdConflictError on unique clash. Returns undefined if missing. */
  updateAgent(input: UpdateAgentInput, transaction?: TTransaction): Promise<AgentRecord | undefined>;
  /** Deletes by immutable id, with the role grants on the agent. Idempotent if already missing. */
  deleteAgent(input: DeleteAgentInput, transaction?: TTransaction): Promise<void>;
  /** Which agents reference the named catalog entries — the pre-check for deleting one. */
  listAgentCatalogUsage(
    input: ListAgentCatalogUsageInput,
    transaction?: TTransaction,
  ): Promise<readonly AgentCatalogUsageRow[]>;
  /** Agent names whose manifest references the given sandbox environment name. */
  listAgentNamesUsingSandboxEnvironment(
    input: ListAgentNamesUsingSandboxEnvironmentInput,
    transaction?: TTransaction,
  ): Promise<readonly string[]>;
}

/** Reads and stamps the agents whose ServiceFoundry roles are copied into TrueForge on startup; Postgres only. */
export interface IAgentRolesMigrationStore<TTransaction = never> {
  /** Up to `limit` agents across tenants with an `external_id` and no `roles_migrated_at`, by id. */
  listAgentsWithUnmigratedRoles(
    input: ListAgentsWithUnmigratedRolesInput,
    transaction?: TTransaction,
  ): Promise<readonly AgentRolesMigrationRow[]>;
  /** Stamps `roles_migrated_at` on the agents. Empty `ids` → no-op. */
  markAgentRolesMigrated(input: MarkAgentRolesMigratedInput, transaction?: TTransaction): Promise<void>;
}
