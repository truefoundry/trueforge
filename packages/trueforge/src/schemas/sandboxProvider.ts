/**
 * Sandbox-provider domain + wire schemas: configured provider jsonb and OpenAPI
 * request/response shapes. Catalog file schemas live in sandboxCatalog.ts.
 *
 * Singleton per tenant — no identity `name` (unlike model providers / skills).
 *
 * Settings OpenAPI is a Daytona | E2B union (`SandboxProviderManifest`), one provider per tenant.
 * Env-synthesized truefoundry records use `StoredSandboxProviderManifest` (store/runtime only).
 */
import { z } from '@hono/zod-openapi';
import type { DaytonaSandboxProviderOptions, E2BSandboxProviderOptions } from '@truefoundry/trueforge-core/core';

const DaytonaSandboxProviderAuthSchema = z
  .object({
    api_key: z
      .string()
      .min(1)
      .describe(
        'Daytona API key. Responses are redacted; on PUT, a real value sets/rotates and a redacted value keeps the stored key.',
      ),
  })
  .strict()
  .describe('Daytona authentication credentials.')
  .openapi('DaytonaSandboxProviderAuth');

/**
 * Daytona-backed sandbox provider config. Persisted as `sandbox_provider.manifest`.
 */
export const DaytonaSandboxProviderSchema = z
  .object({
    type: z.literal('daytona').describe('Daytona sandbox provider.'),
    auth: DaytonaSandboxProviderAuthSchema,
    exec_timeout_ms: z.number().int().positive().describe('Default sandbox command exec timeout in milliseconds.'),
    auto_stop_interval_in_minutes: z
      .number()
      .int()
      .nonnegative()
      .describe('Minutes of idle time before Daytona auto-stops the sandbox (0 disables).'),
    auto_archive_interval_in_minutes: z
      .number()
      .int()
      .nonnegative()
      .describe('Minutes before Daytona auto-archives the sandbox (0 disables).'),
    auto_delete_interval_in_minutes: z
      .number()
      .int()
      .nonnegative()
      .describe('Minutes before Daytona auto-deletes the sandbox (0 disables).'),
  })
  .strict()
  .openapi('DaytonaSandboxProvider');

const E2BSandboxProviderAuthSchema = z
  .object({
    api_key: z
      .string()
      .min(1)
      .describe(
        'E2B API key. Responses are redacted; on PUT, a real value sets/rotates and a redacted value keeps the stored key.',
      ),
  })
  .strict()
  .describe('E2B authentication credentials.')
  .openapi('E2BSandboxProviderAuth');

/**
 * E2B-backed sandbox provider config. Persisted as `sandbox_provider.manifest`.
 * `domain` points the SDK at a self-hosted E2B deployment; omit it for E2B cloud.
 */
export const E2BSandboxProviderSchema = z
  .object({
    type: z.literal('e2b').describe('E2B sandbox provider.'),
    auth: E2BSandboxProviderAuthSchema,
    domain: z
      .string()
      .min(1)
      .optional()
      .describe('E2B API domain for a self-hosted deployment (for example e2b.example.com). Defaults to E2B cloud.'),
    exec_timeout_ms: z.number().int().positive().describe('Default sandbox command exec timeout in milliseconds.'),
    sandbox_timeout_ms: z
      .number()
      .int()
      .positive()
      .describe('Milliseconds an idle E2B sandbox stays running before it is paused.'),
  })
  .strict()
  .openapi('E2BSandboxProvider');

export const SandboxProviderManifestSchema = z
  .discriminatedUnion('type', [DaytonaSandboxProviderSchema, E2BSandboxProviderSchema])
  .openapi('SandboxProviderManifest');

/**
 * TrueFoundry (on-prem) sandbox config — env-synthesized store records only.
 * Not registered in OpenAPI.
 */
export const TrueFoundrySandboxProviderSchema = z
  .object({
    type: z.literal('truefoundry').describe('TrueFoundry sandbox provider.'),
    server_url: z.string().min(1).describe('TFY sandbox HTTP server URL.'),
    nats_bridge_url: z.string().min(1).describe('Cluster-internal NATS WebSocket bridge URL.'),
    exec_timeout_ms: z.number().int().positive().describe('Default sandbox command exec timeout in milliseconds.'),
  })
  .strict();

/**
 * Store / runtime jsonb: Daytona and E2B settings rows plus env-synthesized truefoundry.
 * Not an OpenAPI component.
 */
export const StoredSandboxProviderManifestSchema = z.discriminatedUnion('type', [
  DaytonaSandboxProviderSchema,
  E2BSandboxProviderSchema,
  TrueFoundrySandboxProviderSchema,
]);

/** Named enum so the generated SDK exposes a reusable `SandboxBuildStatus` type. */
export const SandboxBuildStatusSchema = z
  .enum(['pending', 'ready', 'failed'])
  .describe('Current build status.')
  .openapi('SandboxBuildStatus');

/** Provider-specific opaque build metadata (string map), persisted alongside the status — not on the wire. */
export const SandboxBuildMetadataSchema = z
  .record(z.string(), z.string())
  .describe('Provider-specific build metadata (opaque string map).');

/** Build status persisted and refreshed on read (includes opaque metadata for the provider). */
export const SandboxStatusSchema = z
  .object({
    status: SandboxBuildStatusSchema,
    status_reason: z.string().nullable().describe('Human-readable detail for the current status; null when ready.'),
    build_metadata: SandboxBuildMetadataSchema.nullable().describe(
      'Provider-specific build metadata; null when the provider has none.',
    ),
  })
  .strict();

/** Settings wire item: nested provider manifest (build readiness lives on the default sandbox environment). */
export const ConfiguredSandboxProviderSchema = z
  .object({
    manifest: SandboxProviderManifestSchema,
  })
  .strict()
  .openapi('ConfiguredSandboxProvider');

export const UpdateSandboxProviderRequestSchema = z
  .object({
    manifest: SandboxProviderManifestSchema,
  })
  .strict()
  .openapi('UpdateSandboxProviderRequest');

export const GetSandboxProviderResponseSchema = z
  .object({
    data: ConfiguredSandboxProviderSchema,
  })
  .openapi('GetSandboxProviderResponse');

/** Settings / OpenAPI — Daytona or E2B. */
export type SandboxProviderManifest = z.infer<typeof SandboxProviderManifestSchema>;
export type DaytonaSandboxProvider = z.infer<typeof DaytonaSandboxProviderSchema>;
export type E2BSandboxProviderManifest = z.infer<typeof E2BSandboxProviderSchema>;
/** Store/runtime jsonb — Daytona, E2B or env-synthesized truefoundry. */
export type StoredSandboxProviderManifest = z.infer<typeof StoredSandboxProviderManifestSchema>;
export type TrueFoundrySandboxProvider = z.infer<typeof TrueFoundrySandboxProviderSchema>;
export type SandboxBuildStatus = z.infer<typeof SandboxBuildStatusSchema>;
export type SandboxBuildMetadata = z.infer<typeof SandboxBuildMetadataSchema>;
export type SandboxStatus = z.infer<typeof SandboxStatusSchema>;
export type ConfiguredSandboxProvider = z.infer<typeof ConfiguredSandboxProviderSchema>;
export type UpdateSandboxProviderRequest = z.infer<typeof UpdateSandboxProviderRequestSchema>;

/** Wire/persisted snake_case → Daytona client credentials + provider settings. */
export function toDaytonaSandboxProviderInput(manifest: DaytonaSandboxProvider): {
  apiKey: string;
} & Pick<
  DaytonaSandboxProviderOptions,
  'timeoutMs' | 'autoStopIntervalInMinutes' | 'autoArchiveIntervalInMinutes' | 'autoDeleteIntervalInMinutes'
> {
  return {
    apiKey: manifest.auth.api_key,
    timeoutMs: manifest.exec_timeout_ms,
    autoStopIntervalInMinutes: manifest.auto_stop_interval_in_minutes,
    autoArchiveIntervalInMinutes: manifest.auto_archive_interval_in_minutes,
    autoDeleteIntervalInMinutes: manifest.auto_delete_interval_in_minutes,
  };
}

/** Wire/persisted snake_case → E2B client credentials + provider settings. */
export function toE2BSandboxProviderInput(manifest: E2BSandboxProviderManifest): {
  apiKey: string;
  domain: string | undefined;
} & Pick<E2BSandboxProviderOptions, 'timeoutMs' | 'sandboxTimeoutMs'> {
  return {
    apiKey: manifest.auth.api_key,
    domain: manifest.domain,
    timeoutMs: manifest.exec_timeout_ms,
    sandboxTimeoutMs: manifest.sandbox_timeout_ms,
  };
}
