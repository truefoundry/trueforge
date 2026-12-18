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
  return manifest.auto_model_routing;
}

/**
 * Drops `names` from the tenant's Auto candidates. The Auto switch stays as is: capabilities report why Auto is
 * unavailable when the remaining candidates no longer cover every tier.
 */
export async function removeAutoCandidateModels<TTransaction>({
  tenant_id,
  store,
  names,
  transaction,
}: {
  tenant_id: string;
  store: IConfigurationStore<TTransaction>;
  names: string[];
  transaction: TTransaction;
}): Promise<void> {
  const record = await store.getConfiguration(tenant_id, transaction);
  const manifest = record?.manifest ?? DEFAULT_CONFIGURATION_MANIFEST;
  const removed = new Set(names);
  const { candidate_models } = manifest.auto_model_routing;
  if (!candidate_models.some(name => removed.has(name))) {
    return;
  }
  await store.upsertConfiguration(
    {
      tenant_id,
      manifest: {
        ...manifest,
        auto_model_routing: {
          ...manifest.auto_model_routing,
          candidate_models: candidate_models.filter(name => !removed.has(name)),
        },
      },
    },
    transaction,
  );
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
