/** Sandbox provider construction + credential validation. */
import { Daytona, DaytonaError } from '@daytona/sdk';
import {
  createDaytonaSandboxEnvironment,
  createE2BSandboxEnvironment,
  DaytonaSandboxProvider,
  E2BSandboxProvider,
  isE2BAuthError,
  TFYSandboxProvider,
  withTimeout,
  type DaytonaSandboxEnvironment,
  type E2BSandboxEnvironment,
  type SandboxBuild,
} from '@truefoundry/trueforge-core/core';
import { E2B } from 'e2b';
import { createHash } from 'node:crypto';
import type { Logger } from 'winston';
import configuration from '../config';
import type { SandboxProviderRecord } from '../db/sandboxProviderStore';
import type { StoredSandboxEnvironmentManifest } from '../schemas/sandboxEnvironment';
import {
  toDaytonaSandboxProviderInput,
  toE2BSandboxProviderInput,
  type SandboxStatus,
  type StoredSandboxProviderManifest,
} from '../schemas/sandboxProvider';

/** Bound Daytona RPCs so API requests and controller ticks cannot hang indefinitely. */
export const DAYTONA_RPC_TIMEOUT_MS = 5_000;

/**
 * Client-wide Daytona HTTP deadline. Unlocking this (any positive value) makes the SDK
 * extend only `executeCommand` / `codeRun` waits to command-timeout + 5s; other calls stay at 60s.
 */
export const DAYTONA_REQUEST_TIMEOUT_MS = 60_000;

const E2B_AUTH_ERROR_MESSAGE = 'Sandbox provider rejected the API key — check the credentials';

/** Provider rejected the credentials (401 unauthorized); retrying the same key cannot succeed. */
export function isDaytonaAuthError(error: unknown): boolean {
  return error instanceof DaytonaError && error.statusCode === 401;
}

export function isDaytonaPermissionError(error: unknown): boolean {
  return error instanceof DaytonaError && error.statusCode === 403;
}

export function isDaytonaNotFoundError(error: unknown): boolean {
  return error instanceof DaytonaError && error.statusCode === 404;
}

export function getDaytonaAuthorizationErrorMessage(error: unknown): string | undefined {
  if (isDaytonaAuthError(error)) {
    return 'Sandbox provider rejected the API key — check the credentials';
  }
  if (isDaytonaPermissionError(error)) {
    return 'Sandbox provider denied access: the API key is missing required permissions';
  }
  return undefined;
}

/**
 * Daytona failures that should fail a pending env-version build (no retry).
 * Authz and other 4xx client rejects (e.g. per-sandbox disk/cpu caps).
 * 429 is retryable. Snapshot-name 409 is handled in DaytonaProvider.build.
 */
export function getDaytonaBuildFailureMessage(error: unknown): string | undefined {
  const authorizationMessage = getDaytonaAuthorizationErrorMessage(error);
  if (authorizationMessage !== undefined) {
    return authorizationMessage;
  }
  if (!(error instanceof DaytonaError) || error.statusCode === undefined) {
    return undefined;
  }
  const { statusCode } = error;
  if (statusCode === 429) {
    return undefined;
  }
  if (statusCode >= 400 && statusCode < 500) {
    return error.message;
  }
  return undefined;
}

/** Bound E2B RPCs the same way as Daytona's so API requests and controller ticks cannot hang. */
export const E2B_RPC_TIMEOUT_MS = 5_000;

/** Bound E2B HTTP requests so API requests and controller ticks cannot hang indefinitely. */
export const E2B_REQUEST_TIMEOUT_MS = 60_000;

/** Provider-neutral: the stored credentials were rejected (401) by whichever backend is configured. */
export function isSandboxProviderAuthError(error: unknown): boolean {
  return isDaytonaAuthError(error) || isE2BAuthError(error);
}

/** Message for credential failures from any env-capable provider; undefined for other errors. */
export function getSandboxProviderAuthorizationErrorMessage(error: unknown): string | undefined {
  return getDaytonaAuthorizationErrorMessage(error) ?? (isE2BAuthError(error) ? E2B_AUTH_ERROR_MESSAGE : undefined);
}

/**
 * Provider failures that should fail a pending env-version build (no retry): authz for both
 * providers plus Daytona's 4xx client rejects.
 */
export function getSandboxBuildFailureMessage(error: unknown): string | undefined {
  return getDaytonaBuildFailureMessage(error) ?? (isE2BAuthError(error) ? E2B_AUTH_ERROR_MESSAGE : undefined);
}

/** Configured tenant sandbox backends (not local fallback). */
export type ResolvedSandboxProvider = DaytonaSandboxProvider | E2BSandboxProvider | TFYSandboxProvider;

/** A ready stored environment version, before it is mapped onto one provider's create/build input. */
export interface StoredSandboxEnvironmentInput {
  external_ref: string;
  manifest: StoredSandboxEnvironmentManifest;
  /** env var → Daytona org secret name for create mounts. */
  mounted_secrets?: Record<string, string>;
}

/** Map a ready env (external_ref + stored manifest) onto Daytona create/build input data. */
export function toDaytonaSandboxEnvironment({
  external_ref,
  manifest,
  mounted_secrets,
}: StoredSandboxEnvironmentInput): DaytonaSandboxEnvironment {
  return createDaytonaSandboxEnvironment({
    snapshot_ref: external_ref,
    resources: manifest.resources,
    ...(manifest.image ? { image: manifest.image } : {}),
    ...(manifest.environment_variables ? { environment_variables: manifest.environment_variables } : {}),
    ...(mounted_secrets ? { mounted_secrets } : {}),
    ...(manifest.networking
      ? {
          networking: {
            ...(manifest.networking.network_block_all
              ? { network_block_all: manifest.networking.network_block_all }
              : {}),
            ...(manifest.networking.domain_allow_list
              ? { domain_allow_list: manifest.networking.domain_allow_list }
              : {}),
            ...(manifest.networking.secrets ? { secrets: manifest.networking.secrets } : {}),
          },
        }
      : {}),
  });
}

/** Map a ready env onto E2B template build/create input. Secrets become per-host header injections. */
export function toE2BSandboxEnvironment({
  external_ref,
  manifest,
  mounted_secrets,
}: StoredSandboxEnvironmentInput): E2BSandboxEnvironment {
  const secrets = (manifest.networking?.secrets ?? []).flatMap(secret => {
    const secret_name = mounted_secrets?.[secret.env];
    return secret_name !== undefined && secret.injection !== undefined
      ? [
          {
            secret_name,
            hosts: secret.hosts,
            header: secret.injection.header,
            ...(secret.injection.prefix !== undefined ? { prefix: secret.injection.prefix } : {}),
          },
        ]
      : [];
  });
  return createE2BSandboxEnvironment({
    template_ref: external_ref,
    resources: manifest.resources,
    ...(manifest.image ? { image: manifest.image } : {}),
    ...(manifest.environment_variables ? { environment_variables: manifest.environment_variables } : {}),
    ...(manifest.networking
      ? {
          networking: {
            ...(manifest.networking.network_block_all
              ? { network_block_all: manifest.networking.network_block_all }
              : {}),
            ...(manifest.networking.domain_allow_list
              ? { domain_allow_list: manifest.networking.domain_allow_list }
              : {}),
            ...(secrets.length > 0 ? { secrets } : {}),
          },
        }
      : {}),
  });
}

/**
 * Builds the Daytona runtime provider for a stored Daytona manifest. No network I/O until a method is called.
 * Snapshot tips (ref + image) are create/build input data, not provider config.
 */
export function toDaytonaSandboxProvider({
  manifest,
  tenant_id,
  logger,
}: {
  manifest: StoredSandboxProviderManifest;
  tenant_id: string;
  logger: Logger;
}): DaytonaSandboxProvider {
  if (manifest.type !== 'daytona') {
    throw new Error('Daytona sandbox provider required');
  }
  const { apiKey, ...settings } = toDaytonaSandboxProviderInput(manifest);
  return new DaytonaSandboxProvider({
    client: new Daytona({ apiKey, requestTimeoutMs: DAYTONA_REQUEST_TIMEOUT_MS }),
    apiKey,
    ...settings,
    tenantName: tenant_id,
    fileMaxBytesForDownload: configuration.SANDBOX_FILE_MAX_BYTES_FOR_DOWNLOAD,
    logger,
  });
}

/**
 * Builds the E2B runtime provider for a stored E2B manifest. The client carries this tenant's
 * credentials, so tenants never share a connection; the endpoint is the operator's `E2B_DOMAIN`.
 * No network I/O until a method is called.
 */
export function toE2BSandboxProvider({
  manifest,
  tenant_id,
  logger,
}: {
  manifest: StoredSandboxProviderManifest;
  tenant_id: string;
  logger: Logger;
}): E2BSandboxProvider {
  if (manifest.type !== 'e2b') {
    throw new Error('E2B sandbox provider required');
  }
  const { apiKey, ...settings } = toE2BSandboxProviderInput(manifest);
  const domain = configuration.E2B_DOMAIN;
  return new E2BSandboxProvider({
    // A digest, so the key itself is never kept; a different account or endpoint gets its own cache entries.
    credentialScope: createHash('sha256')
      .update(JSON.stringify([apiKey, domain ?? '']))
      .digest('hex')
      .slice(0, 16),
    client: new E2B({
      apiKey,
      requestTimeoutMs: E2B_REQUEST_TIMEOUT_MS,
      ...(domain !== undefined ? { domain } : {}),
    }),
    ...settings,
    tenantName: tenant_id,
    fileMaxBytesForDownload: configuration.SANDBOX_FILE_MAX_BYTES_FOR_DOWNLOAD,
    maxSandboxesPerTenant: configuration.E2B_MAX_SANDBOXES_PER_TENANT,
    logger,
  });
}

/**
 * Builds the runtime SandboxProvider for a store record. One switch on `manifest.type`.
 * No network I/O until a provider method is called.
 */
export function toSandboxProviderFromRecord({
  record,
  tenant_id,
  logger,
}: {
  record: SandboxProviderRecord;
  tenant_id: string;
  logger: Logger;
}): ResolvedSandboxProvider {
  switch (record.manifest.type) {
    case 'daytona':
      return toDaytonaSandboxProvider({
        manifest: record.manifest,
        tenant_id,
        logger,
      });
    case 'e2b':
      return toE2BSandboxProvider({
        manifest: record.manifest,
        tenant_id,
        logger,
      });
    case 'truefoundry':
      return new TFYSandboxProvider({
        serverUrl: record.manifest.server_url,
        natsBridgeUrl: record.manifest.nats_bridge_url,
        tenantName: tenant_id,
        fileMaxBytesForDownload: configuration.SANDBOX_FILE_MAX_BYTES_FOR_DOWNLOAD,
        defaultExecTimeoutMs: record.manifest.exec_timeout_ms,
        logger,
      });
  }
}

/**
 * Credential/access probe via the provider's `validateAccess` (no-op when unimplemented).
 */
export async function validateSandboxProviderAccess({
  manifest,
  tenant_id,
  logger,
}: {
  manifest: StoredSandboxProviderManifest;
  tenant_id: string;
  logger: Logger;
}): Promise<void> {
  switch (manifest.type) {
    case 'daytona': {
      const provider = toDaytonaSandboxProvider({ manifest, tenant_id, logger });
      await provider.validateAccess();
      return;
    }
    case 'e2b': {
      const provider = toE2BSandboxProvider({ manifest, tenant_id, logger });
      await withTimeout(provider.validateAccess(), E2B_RPC_TIMEOUT_MS, 'sandbox credentials check');
      return;
    }
    case 'truefoundry':
      return;
  }
}

/** Maps a core `SandboxBuild` onto the persisted/wire status shape (metadata passes through). */
export function toSandboxStatus(build: SandboxBuild): SandboxStatus {
  return {
    status: build.status,
    status_reason: build.reason,
    build_metadata: build.metadata,
  };
}
