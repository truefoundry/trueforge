/** Progress pending env version: snapshot build only (secrets sync on PUT). */
import {
  DAYTONA_SNAPSHOT_NOT_STARTED_REASON,
  E2B_TEMPLATE_NOT_STARTED_REASON,
  withTimeout,
  type SandboxBuild,
} from '@truefoundry/trueforge-core/core';
import { HTTPException } from 'hono/http-exception';
import type { Logger } from 'winston';
import type { ISandboxEnvironmentStore, SandboxEnvironmentVersionForProgress } from '../../db/sandboxEnvironmentStore';
import type { ISandboxProviderStore, SandboxProviderRecord } from '../../db/sandboxProviderStore';
import {
  DAYTONA_RPC_TIMEOUT_MS,
  E2B_RPC_TIMEOUT_MS,
  getSandboxBuildFailureMessage,
  toDaytonaSandboxEnvironment,
  toDaytonaSandboxProvider,
  toE2BSandboxEnvironment,
  toE2BSandboxProvider,
  toSandboxStatus,
} from '../providerUtils';

/**
 * Reads the environment's build state from the configured provider and starts the build only
 * when it was never registered, so a polling tick never launches a duplicate build.
 */
async function getOrStartBuild({
  providerRecord,
  pending,
  logger,
}: {
  providerRecord: SandboxProviderRecord;
  pending: SandboxEnvironmentVersionForProgress;
  logger: Logger;
}): Promise<SandboxBuild> {
  const input = { external_ref: pending.external_ref, manifest: pending.manifest };
  switch (providerRecord.manifest.type) {
    case 'daytona': {
      const provider = toDaytonaSandboxProvider({
        manifest: providerRecord.manifest,
        tenant_id: pending.tenant_id,
        logger,
      });
      const environment = toDaytonaSandboxEnvironment(input);
      const status = await withTimeout(
        provider.getBuildStatus(environment),
        DAYTONA_RPC_TIMEOUT_MS,
        'sandbox environment getBuildStatus',
      );
      return status.reason === DAYTONA_SNAPSHOT_NOT_STARTED_REASON
        ? withTimeout(provider.build(environment), DAYTONA_RPC_TIMEOUT_MS, 'sandbox environment build')
        : status;
    }
    case 'e2b': {
      const provider = toE2BSandboxProvider({
        manifest: providerRecord.manifest,
        tenant_id: pending.tenant_id,
        logger,
      });
      const environment = toE2BSandboxEnvironment(input);
      const status = await withTimeout(
        provider.getBuildStatus(environment),
        E2B_RPC_TIMEOUT_MS,
        'sandbox environment getBuildStatus',
      );
      return status.reason === E2B_TEMPLATE_NOT_STARTED_REASON
        ? withTimeout(provider.build(environment), E2B_RPC_TIMEOUT_MS, 'sandbox environment build')
        : status;
    }
    case 'truefoundry':
      throw new Error('Sandbox environment build requires a Daytona or E2B sandbox provider');
  }
}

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
    throw new Error('Sandbox environment build requires a configured sandbox provider');
  }

  // The build lives in the provider the version was made for; a switch since then must not poll the new one.
  const versionProvider = pending.manifest.sandbox_provider;
  if (versionProvider !== providerRecord.manifest.type) {
    const status_reason = `Sandbox environment was built for the ${versionProvider} provider, but the tenant now uses ${providerRecord.manifest.type}`;
    await sandboxEnvironmentStore.markVersionFailed({ environment_version_id, status_reason });
    logger.warn('Sandbox environment version belongs to another provider', {
      environment_version_id,
      version_provider: versionProvider,
      provider: providerRecord.manifest.type,
    });
    return;
  }

  try {
    const built = toSandboxStatus(await getOrStartBuild({ providerRecord, pending, logger }));
    if (built.status === 'ready') {
      await sandboxEnvironmentStore.markVersionReady({ environment_version_id });
    } else if (built.status === 'failed') {
      await sandboxEnvironmentStore.markVersionFailed({
        environment_version_id,
        status_reason: built.status_reason ?? 'Sandbox environment snapshot build failed',
      });
    }
    // pending / building — leave as pending for the next tick.
  } catch (error) {
    const status_reason = getSandboxBuildFailureMessage(error);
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
}
