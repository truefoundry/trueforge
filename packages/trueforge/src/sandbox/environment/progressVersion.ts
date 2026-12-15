/** Progress pending env version: snapshot build only (secrets sync on PUT). */
import { DAYTONA_SNAPSHOT_NOT_STARTED_REASON, withTimeout } from '@truefoundry/trueforge-core/core';
import { HTTPException } from 'hono/http-exception';
import type { Logger } from 'winston';
import type { ISandboxEnvironmentStore } from '../../db/sandboxEnvironmentStore';
import type { ISandboxProviderStore } from '../../db/sandboxProviderStore';
import {
  DAYTONA_RPC_TIMEOUT_MS,
  getDaytonaBuildFailureMessage,
  toDaytonaSandboxProvider,
  toSandboxEnvironment,
  toSandboxStatus,
} from '../providerUtils';
import { deleteUnusedSnapshots } from './deleteSnapshots';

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

  // Set once this version replaces an active one built on a different snapshot.
  let superseded_ref: string | undefined;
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
        const previous_ref = previous?.version.external_ref;
        superseded_ref = previous_ref !== pending.external_ref ? previous_ref : undefined;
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
  if (superseded_ref !== undefined) {
    await deleteUnusedSnapshots({
      candidate_refs: [superseded_ref],
      sandboxEnvironmentStore,
      provider,
      logger,
    });
  }
}
