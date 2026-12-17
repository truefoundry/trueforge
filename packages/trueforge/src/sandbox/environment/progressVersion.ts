/** Progress pending env version: snapshot build only (secrets sync on PUT). */
import {
  DAYTONA_SNAPSHOT_NOT_STARTED_REASON,
  extractErrorLogFields,
  withTimeout,
  type DaytonaSandboxEnvironment,
  type DaytonaSandboxProvider,
  type SandboxBuild,
} from '@truefoundry/trueforge-core/core';
import { HTTPException } from 'hono/http-exception';
import type { Logger } from 'winston';
import type { ISandboxEnvironmentStore, SandboxEnvironmentVersionForProgress } from '../../db/sandboxEnvironmentStore';
import type { ISandboxProviderStore } from '../../db/sandboxProviderStore';
import {
  DAYTONA_RPC_TIMEOUT_MS,
  getDaytonaAuthorizationErrorMessage,
  getDaytonaBuildFailureMessage,
  toDaytonaSandboxProvider,
  toSandboxEnvironment,
  toSandboxStatus,
} from '../providerUtils';
import { deleteUnusedSnapshots } from './deleteSnapshots';

const DELETED_ENVIRONMENT_STATUS_REASON = 'Sandbox environment deleted';
/** A registration whose call timed out can still land this long after the environment was deleted. */
const DELETED_ENVIRONMENT_SETTLE_MS = 10 * 60_000;

export async function progressSandboxEnvironmentVersion({
  sandboxEnvironmentStore,
  sandboxProviderStore,
  environment_version_id,
  logger,
}: {
  sandboxEnvironmentStore: ISandboxEnvironmentStore;
  sandboxProviderStore: ISandboxProviderStore;
  environment_version_id: string;
  logger: Logger;
}): Promise<void> {
  const pending = await sandboxEnvironmentStore.getSandboxEnvironmentVersion({ environment_version_id });
  if (pending === undefined) {
    const error = new HTTPException(404, { message: 'Sandbox environment version not found' });
    logger.warn('Sandbox environment version not found', {
      environment_version_id,
    });
    throw error;
  }

  const providerRecord = await sandboxProviderStore.getSandboxProvider(pending.tenant_id);
  if (providerRecord === undefined) {
    throw new Error('Sandbox environment build requires a configured Daytona sandbox provider');
  }

  const provider = toDaytonaSandboxProvider({
    manifest: providerRecord.manifest,
    tenant_id: pending.tenant_id,
    logger,
  });
  const environment = toSandboxEnvironment({
    external_ref: pending.external_ref,
    manifest: pending.manifest,
  });

  if (pending.environment_deleted_at !== null) {
    await cleanUpDeletedEnvironmentBuild({
      sandboxEnvironmentStore,
      provider,
      environment,
      pending,
      deleted_at: pending.environment_deleted_at,
      logger,
    });
    return;
  }

  // Set once this version replaces the active one: the snapshots to keep through the cleanup.
  let kept_refs: Set<string> | undefined;
  try {
    const status = await withTimeout(
      provider.getBuildStatus(environment),
      DAYTONA_RPC_TIMEOUT_MS,
      'sandbox environment getBuildStatus',
    );
    const built = toSandboxStatus(
      status.reason === DAYTONA_SNAPSHOT_NOT_STARTED_REASON
        ? await withTimeout(provider.build(environment), DAYTONA_RPC_TIMEOUT_MS, 'sandbox environment build')
        : status,
    );
    if (built.status === 'ready') {
      const previous = await sandboxEnvironmentStore.getActiveEnvironment({
        tenant_id: pending.tenant_id,
        name: pending.environment_name,
      });
      const activated = await sandboxEnvironmentStore.markVersionReady({ environment_version_id });
      if (activated?.version.id === environment_version_id && previous?.version.id !== environment_version_id) {
        // The replaced snapshot stays: a turn that resolved it before this switch may still create a sandbox from it.
        kept_refs = new Set([pending.external_ref, ...(previous ? [previous.version.external_ref] : [])]);
      }
    } else if (built.status === 'failed') {
      await sandboxEnvironmentStore.markVersionFailed({
        environment_version_id,
        status_reason: built.status_reason ?? 'Sandbox environment snapshot build failed',
      });
    }
    // pending / building — leave as pending for the next tick.
  } catch (error) {
    const status_reason = getDaytonaBuildFailureMessage(error);
    if (status_reason !== undefined) {
      await sandboxEnvironmentStore.markVersionFailed({ environment_version_id, status_reason });
      logger.warn('Sandbox environment build failed', {
        environment_version_id,
        status_reason,
      });
      return;
    }
    throw error;
  }

  // After activation, so new sessions already resolve the new snapshot.
  if (kept_refs !== undefined) {
    const keep = kept_refs;
    let refs: string[];
    try {
      refs = await sandboxEnvironmentStore.listVersionExternalRefs({ environment_id: pending.environment_id });
    } catch (error) {
      logger.warn('Sandbox environment snapshot cleanup skipped', {
        environment_id: pending.environment_id,
        ...extractErrorLogFields(error),
      });
      return;
    }
    await deleteUnusedSnapshots({
      candidate_refs: refs.filter(ref => !keep.has(ref)),
      sandboxEnvironmentStore,
      provider,
      logger,
    });
  }
}

/**
 * The environment was deleted while this version was pending. Its build may still register the
 * snapshot after the delete's own cleanup, so delete whatever snapshot exists, in any state, on
 * every tick, and never start a build. The version leaves the queue once its snapshot stayed gone
 * for the settle window, when an active environment uses the same snapshot, or when Daytona rejects
 * the key or the permission, which no retry can change.
 */
async function cleanUpDeletedEnvironmentBuild({
  sandboxEnvironmentStore,
  provider,
  environment,
  pending,
  deleted_at,
  logger,
}: {
  sandboxEnvironmentStore: ISandboxEnvironmentStore;
  provider: DaytonaSandboxProvider;
  environment: DaytonaSandboxEnvironment;
  pending: SandboxEnvironmentVersionForProgress;
  deleted_at: string;
  logger: Logger;
}): Promise<void> {
  const inUse = await sandboxEnvironmentStore.listExternalRefsInUse({ external_refs: [pending.external_ref] });
  if (inUse.length === 0) {
    let status: SandboxBuild;
    try {
      status = await withTimeout(
        provider.getBuildStatus(environment),
        DAYTONA_RPC_TIMEOUT_MS,
        'sandbox environment getBuildStatus',
      );
    } catch (error) {
      if (getDaytonaAuthorizationErrorMessage(error) === undefined) {
        throw error;
      }
      logCleanupGaveUp({ pending, error, logger });
      return markDeletedEnvironmentVersionDone({ sandboxEnvironmentStore, pending });
    }
    if (status.reason !== DAYTONA_SNAPSHOT_NOT_STARTED_REASON) {
      try {
        await withTimeout(
          provider.deleteSnapshot({ snapshotRef: pending.external_ref }),
          DAYTONA_RPC_TIMEOUT_MS,
          'sandbox environment snapshot delete',
        );
        logger.info('Deleted unused sandbox environment snapshot', { snapshot_ref: pending.external_ref });
      } catch (error) {
        // Only a rejected key or a missing permission ends the cleanup; anything else, a refusal
        // mid-build included, is tried again on the next tick.
        if (getDaytonaAuthorizationErrorMessage(error) !== undefined) {
          logCleanupGaveUp({ pending, error, logger });
          return markDeletedEnvironmentVersionDone({ sandboxEnvironmentStore, pending });
        }
        logger.warn('Sandbox environment snapshot delete failed', {
          snapshot_ref: pending.external_ref,
          ...extractErrorLogFields(error),
        });
      }
      return;
    }
    if (Date.now() - Date.parse(deleted_at) < DELETED_ENVIRONMENT_SETTLE_MS) {
      return;
    }
  }
  return markDeletedEnvironmentVersionDone({ sandboxEnvironmentStore, pending });
}

function logCleanupGaveUp({
  pending,
  error,
  logger,
}: {
  pending: SandboxEnvironmentVersionForProgress;
  error: unknown;
  logger: Logger;
}): void {
  logger.warn('Sandbox environment snapshot cleanup gave up', {
    environment_version_id: pending.id,
    snapshot_ref: pending.external_ref,
    ...extractErrorLogFields(error),
  });
}

/** Takes the version out of the build queue. */
async function markDeletedEnvironmentVersionDone({
  sandboxEnvironmentStore,
  pending,
}: {
  sandboxEnvironmentStore: ISandboxEnvironmentStore;
  pending: SandboxEnvironmentVersionForProgress;
}): Promise<void> {
  await sandboxEnvironmentStore.markVersionFailed({
    environment_version_id: pending.id,
    status_reason: DELETED_ENVIRONMENT_STATUS_REASON,
  });
}
