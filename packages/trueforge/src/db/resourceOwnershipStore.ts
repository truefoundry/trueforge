import type { GetOwnedIdsInput } from '@truefoundry/trueforge-core/agent-session';

export interface GetCreatorIdsInput {
  tenant_id: string;
  resource_ids: readonly string[];
}

/** Creator lookups on resources that roles can be granted on. */
export interface IResourceOwnershipStore {
  /** Subset of `ids` in the tenant created by `subject_id`. */
  getOwnedIds(input: GetOwnedIdsInput): Promise<readonly string[]>;
  /** Creator subject id by resource id, for the subset of `resource_ids` in the tenant. */
  getCreatorIds(input: GetCreatorIdsInput): Promise<ReadonlyMap<string, string>>;
}
