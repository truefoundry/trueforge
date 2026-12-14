import {
  DEFAULT_CONFIGURATION_MANIFEST,
  type AutoModelRoutingConfiguration,
  type ConfigurationFeature,
  type ConfigurationManifest,
} from '../schemas/configuration';

export interface ConfigurationRecord {
  tenant_id: string;
  manifest: ConfigurationManifest;
  updated_at: string;
}

export interface UpsertConfigurationInput {
  tenant_id: string;
  manifest: ConfigurationManifest;
}

export interface GetOrCreateConfigurationInput {
  tenant_id: string;
  /** Stored only when the tenant has no row yet. */
  default_manifest: ConfigurationManifest;
}

export interface IConfigurationStore<TTransaction = never> {
  getConfiguration(tenantId: string, transaction?: TTransaction): Promise<ConfigurationRecord | undefined>;
  /** Single-row write: creates the row or replaces the whole manifest. */
  upsertConfiguration(input: UpsertConfigurationInput, transaction?: TTransaction): Promise<ConfigurationRecord>;
  /**
   * Returns the stored row, inserting the defaults only when none exists.
   * A row written concurrently is returned untouched, so a read can never
   * roll a tenant back to the defaults.
   */
  getOrCreateConfiguration(
    input: GetOrCreateConfigurationInput,
    transaction?: TTransaction,
  ): Promise<ConfigurationRecord>;
  /** Tenants whose stored row has `feature` on; tenants without a row are not listed. */
  listTenantIdsWithFeatureEnabled(feature: ConfigurationFeature, transaction?: TTransaction): Promise<string[]>;
}

/** Whether the tenant switch lets web search be turned on. Reads only; never writes the row. */
export async function isWebSearchEnabledForTenant({
  tenant_id,
  store,
}: {
  tenant_id: string;
  store: IConfigurationStore;
}): Promise<boolean> {
  const record = await store.getConfiguration(tenant_id);
  const manifest = record?.manifest ?? DEFAULT_CONFIGURATION_MANIFEST;
  return manifest.web_search.enabled;
}

/** The tenant's Auto mode switch and model candidate list. Reads only; never writes the row. */
export async function getAutoModelRoutingForTenant({
  tenant_id,
  store,
}: {
  tenant_id: string;
  store: IConfigurationStore;
}): Promise<AutoModelRoutingConfiguration> {
  const record = await store.getConfiguration(tenant_id);
  const manifest = record?.manifest ?? DEFAULT_CONFIGURATION_MANIFEST;
  return manifest.models.auto_routing;
}

/** The tenant's allowed model names (`models.names`). Empty means unrestricted. Reads only; never writes the row. */
export async function getAllowedModelNamesForTenant({
  tenant_id,
  store,
}: {
  tenant_id: string;
  store: IConfigurationStore;
}): Promise<string[]> {
  const record = await store.getConfiguration(tenant_id);
  const manifest = record?.manifest ?? DEFAULT_CONFIGURATION_MANIFEST;
  return manifest.models.names;
}

/** Whether `name` is permitted by the tenant's allowed model list (empty list allows all models). */
export function isModelAllowedForTenant({
  name,
  allowedModelNames,
}: {
  name: string;
  allowedModelNames: readonly string[];
}): boolean {
  return allowedModelNames.length === 0 || allowedModelNames.includes(name);
}

/** Narrows `models` to those in `allowedModelNames`; an empty allowlist leaves `models` unrestricted. */
export function filterModelsForTenant<T extends { name: string }>({
  models,
  allowedModelNames,
}: {
  models: readonly T[];
  allowedModelNames: readonly string[];
}): T[] {
  if (allowedModelNames.length === 0) {
    return [...models];
  }
  const allowed = new Set(allowedModelNames);
  return models.filter(model => allowed.has(model.name));
}

/** Whether agents in this tenant may use memory. Creates the row if missing: ingestion only sees tenants with one. */
export async function isMemoryEnabledForTenant({
  tenant_id,
  store,
}: {
  tenant_id: string;
  store: IConfigurationStore;
}): Promise<boolean> {
  const record = await store.getOrCreateConfiguration({ tenant_id, default_manifest: DEFAULT_CONFIGURATION_MANIFEST });
  return record.manifest.memory.enabled;
}
