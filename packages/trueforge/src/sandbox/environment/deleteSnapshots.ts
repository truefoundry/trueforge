import type { SandboxProvider } from '@truefoundry/trueforge-core/core';
import { extractErrorLogFields, withTimeout } from '@truefoundry/trueforge-core/core';
import type { Logger } from 'winston';
import type { ISandboxEnvironmentStore } from '../../db/sandboxEnvironmentStore';
import { DAYTONA_RPC_TIMEOUT_MS } from '../providerUtils';

/**
 * Best-effort delete of env snapshots no active environment still needs. Never throws: a
 * leftover snapshot only costs quota, so failures are logged for operators instead.
 */
export async function deleteUnusedSnapshots({
  candidate_refs,
  sandboxEnvironmentStore,
  provider,
  logger,
}: {
  candidate_refs: readonly string[];
  sandboxEnvironmentStore: ISandboxEnvironmentStore;
  provider: SandboxProvider<unknown>;
  logger: Logger;
}): Promise<void> {
  const deleteSnapshot = provider.deleteSnapshot?.bind(provider);
  const refs = [...new Set(candidate_refs)];
  if (deleteSnapshot === undefined || refs.length === 0) {
    return;
  }
  let inUse: Set<string>;
  try {
    inUse = new Set(await sandboxEnvironmentStore.listExternalRefsInUse({ external_refs: refs }));
  } catch (error) {
    logger.warn('Sandbox environment snapshot cleanup skipped', { refs, ...extractErrorLogFields(error) });
    return;
  }
  for (const ref of refs) {
    if (inUse.has(ref)) {
      continue;
    }
    try {
      await withTimeout(
        deleteSnapshot({ snapshotRef: ref }),
        DAYTONA_RPC_TIMEOUT_MS,
        'sandbox environment snapshot delete',
      );
      logger.info('Deleted unused sandbox environment snapshot', { snapshot_ref: ref });
    } catch (error) {
      logger.warn('Sandbox environment snapshot delete failed', {
        snapshot_ref: ref,
        ...extractErrorLogFields(error),
      });
    }
  }
}
