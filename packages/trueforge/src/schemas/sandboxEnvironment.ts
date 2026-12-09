/**
 * Sandbox environment domain + wire schemas: identity columns plus a nested
 * SandboxEnvironmentManifest document (JSON key `manifest`).
 *
 * `type` / `sandbox_provider` are backend-only on the stored jsonb — omitted from
 * request and response wire shapes.
 */
import { z } from '@hono/zod-openapi';
import { SubjectSchema, TokenPaginationSchema } from '@truefoundry/trueforge-core/agent-session';
import configuration from '../config';
import { NameSchema } from './common';

/** Same max as NameSchema (shared resource name). */
export const SANDBOX_ENVIRONMENT_NAME_MAX_LENGTH = 64;
export const SANDBOX_ENVIRONMENT_DESCRIPTION_MAX_LENGTH = 1024;
export const SANDBOX_ENVIRONMENT_VARIABLE_NAME_MAX_LENGTH = 4096;
export const SANDBOX_ENVIRONMENT_VARIABLE_VALUE_MAX_LENGTH = 4096;
export const SANDBOX_ENVIRONMENT_DOMAIN_ALLOW_LIST_MAX_LENGTH = 1024;
export const SANDBOX_ENVIRONMENT_SECRETS_MAX_LENGTH = 1024;

/** Reserved platform-provisioned environment name (not creatable via public CRUD). */
export const RESERVED_SANDBOX_ENVIRONMENT_NAME = 'trueforge-sandbox-env';

export const RESERVED_SANDBOX_ENVIRONMENT_RESOURCES = { cpu: 1, memory: 1, disk: 3 } as const;

const BUILD_SCRIPT_EXAMPLE = 'set -ex\npip install httpx\n';

export const SandboxEnvironmentDescriptionSchema = z
  .string()
  .trim()
  .max(SANDBOX_ENVIRONMENT_DESCRIPTION_MAX_LENGTH)
  .describe('Optional human-readable description.');

export const SandboxEnvironmentLifecycleStageSchema = z
  .enum(['active', 'deleted'])
  .describe('Soft-delete lifecycle stage.')
  .openapi('SandboxEnvironmentLifecycleStage');

export const SandboxEnvironmentVersionStatusSchema = z
  .enum(['pending', 'ready', 'failed'])
  .describe('Build readiness of the environment version.')
  .openapi('SandboxEnvironmentVersionStatus');

/** Single image variant today; widen with discriminatedUnion when another type lands. */
export const SandboxEnvironmentImageSchema = z
  .object({
    type: z.literal('build').describe('Build a snapshot from a script.'),
    build_script: z.string().min(1).optional().openapi({
      description: 'Shell script used to build the snapshot.',
      example: BUILD_SCRIPT_EXAMPLE,
    }),
  })
  .strict()
  .openapi('SandboxEnvironmentImage');

export const SandboxEnvironmentResourcesSchema = z
  .object({
    cpu: z.number().positive().default(RESERVED_SANDBOX_ENVIRONMENT_RESOURCES.cpu).describe('CPU allocation in cores.'),
    memory: z
      .number()
      .positive()
      .default(RESERVED_SANDBOX_ENVIRONMENT_RESOURCES.memory)
      .describe('Memory allocation in GiB.'),
    disk: z
      .number()
      .positive()
      .default(RESERVED_SANDBOX_ENVIRONMENT_RESOURCES.disk)
      .describe('Disk allocation in GiB.'),
  })
  .strict()
  .openapi('SandboxEnvironmentResources');

// Env/secret names: letter or `_` first, then letters/digits/`_` only.
// Rejects leading digits, hyphens, dots, spaces, and other punctuation.
const SandboxEnvironmentVariableNameSchema = z
  .string()
  .min(1)
  .max(SANDBOX_ENVIRONMENT_VARIABLE_NAME_MAX_LENGTH)
  .regex(/^[A-Za-z_][A-Za-z0-9_]*$/, 'must be a valid environment variable name');

const SandboxEnvironmentVariableValueSchema = z.string().min(1).max(SANDBOX_ENVIRONMENT_VARIABLE_VALUE_MAX_LENGTH);

/** E2B resolves `${...}` placeholders in header values, so user text must never carry one. */
const NoPlaceholderSchema = z.string().refine(value => !value.includes('${'), { message: 'must not contain "${"' });

/** E2B writes the secret into this header on requests to the listed hosts. */
export const SandboxEnvironmentSecretInjectionSchema = z
  .object({
    header: NoPlaceholderSchema.min(1).describe('HTTP header the secret is sent in, for example Authorization.'),
    prefix: NoPlaceholderSchema.optional().describe(
      'Text placed before the secret in the header value, for example "Bearer ".',
    ),
  })
  .strict()
  .openapi('SandboxEnvironmentSecretInjection');

export const SandboxEnvironmentSecretSchema = z
  .object({
    env: SandboxEnvironmentVariableNameSchema.describe('Environment variable name injected into the sandbox.'),
    value: z.string().min(1).describe('Secret value; GET responses use a redacted stand-in.'),
    hosts: z.array(z.string().min(1)).describe('Hosts this secret may be sent to.'),
    injection: SandboxEnvironmentSecretInjectionSchema.optional(),
  })
  .strict()
  .openapi('SandboxEnvironmentSecret');

export const SandboxEnvironmentNetworkingSchema = z
  .object({
    network_block_all: z
      .boolean()
      .optional()
      .describe('Block all outbound network access. When true, domain_allow_list and secrets are not used.'),
    domain_allow_list: z
      .string()
      .min(1)
      .max(SANDBOX_ENVIRONMENT_DOMAIN_ALLOW_LIST_MAX_LENGTH)
      .optional()
      .describe('Comma-separated allowed domains.'),
    secrets: z
      .array(SandboxEnvironmentSecretSchema)
      .max(SANDBOX_ENVIRONMENT_SECRETS_MAX_LENGTH)
      .optional()
      .describe('Network-scoped secrets.'),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.network_block_all !== true) {
      return;
    }
    if (value.domain_allow_list !== undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['domain_allow_list'],
        message: 'domain_allow_list is not allowed when network_block_all is true',
      });
    }
    if (value.secrets !== undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['secrets'],
        message: 'secrets is not allowed when network_block_all is true',
      });
    }
  })
  .openapi('SandboxEnvironmentNetworking');

/**
 * Manifest fields shared by wire and storage. Responses may use the reserved platform name;
 * create/update requests reject it (reserved system env).
 */
const SandboxEnvironmentManifestFieldsSchema = z
  .object({
    name: NameSchema,
    description: SandboxEnvironmentDescriptionSchema.optional(),
    image: SandboxEnvironmentImageSchema.optional(),
    resources: SandboxEnvironmentResourcesSchema.default(RESERVED_SANDBOX_ENVIRONMENT_RESOURCES),
    environment_variables: z
      .record(SandboxEnvironmentVariableNameSchema, SandboxEnvironmentVariableValueSchema)
      .optional(),
    networking: SandboxEnvironmentNetworkingSchema.optional(),
  })
  .strict();

/** Wire document (list/get/response) — no `type` / `sandbox_provider`; reserved name allowed. */
export const SandboxEnvironmentManifestSchema =
  SandboxEnvironmentManifestFieldsSchema.openapi('SandboxEnvironmentManifest');

export const SandboxEnvironmentManifestRequestSchema = SandboxEnvironmentManifestFieldsSchema.refine(
  (manifest: z.infer<typeof SandboxEnvironmentManifestFieldsSchema>) =>
    manifest.name !== RESERVED_SANDBOX_ENVIRONMENT_NAME,
  { message: `name "${RESERVED_SANDBOX_ENVIRONMENT_NAME}" is reserved`, path: ['name'] },
).openapi('SandboxEnvironmentManifestRequest');

/**
 * Backend-resolved identity on the stored version jsonb. `type` is the platform mode
 * (`truefoundry` in TrueFoundry mode, else the provider type); `sandbox_provider` is the
 * runtime provider that backs the environment (e.g. TrueFoundry mode on Daytona).
 */
export const SandboxEnvironmentIdentitySchema = z
  .object({
    type: z.enum(['daytona', 'e2b', 'truefoundry']),
    sandbox_provider: z.enum(['daytona', 'e2b', 'truefoundry']),
  })
  .strict();

/**
 * Persisted version jsonb — wire fields plus backend-resolved identity.
 * Not exposed on request/response wire types. Allows the reserved platform name.
 */
export const StoredSandboxEnvironmentManifestSchema = z
  .object({
    ...SandboxEnvironmentManifestFieldsSchema.shape,
    ...SandboxEnvironmentIdentitySchema.shape,
  })
  .strict();

export const SandboxEnvironmentVersionSecretSchema = z
  .object({
    key: z.string().min(1).describe('Env var name.'),
    id: z.string().min(1).describe('Secret store reference id.'),
  })
  .strict();

/** Version jsonb column only — not on CRUD wire responses. */
export const SandboxEnvironmentVersionInternalMetadataSchema = z
  .object({
    secrets: z
      .array(SandboxEnvironmentVersionSecretSchema)
      .default([])
      .describe('Resolved secret refs for this version.'),
  })
  .strict();

function refineSandboxEnvironmentResources(
  body: { manifest: { resources: { cpu: number; memory: number; disk: number } } },
  ctx: z.RefinementCtx,
): void {
  const { cpu, memory, disk } = body.manifest.resources;
  if (
    cpu > configuration.SANDBOX_ENVIRONMENT_CPU_MAX ||
    memory > configuration.SANDBOX_ENVIRONMENT_MEMORY_GIB_MAX ||
    disk > configuration.SANDBOX_ENVIRONMENT_DISK_GIB_MAX
  ) {
    ctx.addIssue({
      code: 'custom',
      path: ['manifest', 'resources'],
      message: 'Sandbox environment resources exceed configured limits',
    });
  }
}

function refineSandboxEnvironmentBuildScript(
  body: { manifest: z.infer<typeof SandboxEnvironmentManifestRequestSchema> },
  ctx: z.RefinementCtx,
): void {
  const buildScript = body.manifest.image?.build_script;
  if (buildScript !== undefined && buildScript.length > configuration.SANDBOX_ENVIRONMENT_BUILD_SCRIPT_MAX_LENGTH) {
    ctx.addIssue({
      code: 'custom',
      path: ['manifest', 'image', 'build_script'],
      message: 'Sandbox environment build script exceeds configured limit',
    });
  }
}

function refineSandboxEnvironmentRequest(
  body: { manifest: z.infer<typeof SandboxEnvironmentManifestRequestSchema> },
  ctx: z.RefinementCtx,
): void {
  refineSandboxEnvironmentResources(body, ctx);
  refineSandboxEnvironmentBuildScript(body, ctx);
}

/** POST create body. */
export const CreateSandboxEnvironmentRequestSchema = z
  .object({
    manifest: SandboxEnvironmentManifestRequestSchema,
  })
  .strict()
  .superRefine(refineSandboxEnvironmentRequest)
  .openapi('CreateSandboxEnvironmentRequest');

/** PUT create-or-update body. */
export const UpdateSandboxEnvironmentRequestSchema = z
  .object({
    manifest: SandboxEnvironmentManifestRequestSchema,
  })
  .strict()
  .superRefine(refineSandboxEnvironmentRequest)
  .openapi('UpdateSandboxEnvironmentRequest');

export const PatchSandboxEnvironmentRequestSchema = z
  .object({
    enabled: z.boolean().optional().describe('Whether new chats and agents may select this environment.'),
    is_default: z.boolean().optional().describe('If true, make this environment the default in new chats and agents.'),
  })
  .strict()
  .superRefine((body, ctx) => {
    if (body.enabled === undefined && body.is_default === undefined) {
      ctx.addIssue({
        code: 'custom',
        message: 'At least one of enabled or is_default is required',
      });
    }
    if (body.enabled === false && body.is_default === true) {
      ctx.addIssue({
        code: 'custom',
        message: 'Cannot set a disabled environment as default',
      });
    }
  })
  .openapi('PatchSandboxEnvironmentRequest');

const IsoTimestamp = z.iso.datetime().openapi({ type: 'string', format: 'date-time' });

export const SandboxEnvironmentSchema = z
  .object({
    id: z.string().min(1).describe('Immutable server-generated environment identifier.'),
    name: NameSchema,
    description: z.string().describe('Human-readable description; empty when unset.'),
    lifecycle_stage: SandboxEnvironmentLifecycleStageSchema,
    enabled: z.boolean().describe('Whether new chats and agents may select this environment.'),
    is_default: z.boolean().describe('If true, environment is selected by default in new chats and agents.'),
    status: SandboxEnvironmentVersionStatusSchema.describe('Readiness of the environment.'),
    status_reason: z.string().nullable().describe('Failure detail when status is failed; null otherwise.'),
    manifest: SandboxEnvironmentManifestSchema,
    created_by_subject: SubjectSchema,
    created_at: IsoTimestamp.describe('ISO-8601 create time.'),
    updated_at: IsoTimestamp.describe('ISO-8601 last update time.'),
  })
  .strict()
  .openapi('SandboxEnvironment');

export const GetSandboxEnvironmentResponseSchema = z
  .object({ data: SandboxEnvironmentSchema })
  .openapi('GetSandboxEnvironmentResponse');

export const ListSandboxEnvironmentsResponseSchema = z
  .object({
    data: z.array(SandboxEnvironmentSchema),
    pagination: TokenPaginationSchema,
  })
  .openapi('ListSandboxEnvironmentsResponse');

export const DeleteSandboxEnvironmentResponseSchema = z.object({}).openapi('DeleteSandboxEnvironmentResponse');

export type SandboxEnvironmentLifecycleStage = z.infer<typeof SandboxEnvironmentLifecycleStageSchema>;
export type SandboxEnvironmentVersionStatus = z.infer<typeof SandboxEnvironmentVersionStatusSchema>;
export type SandboxEnvironmentSecret = z.infer<typeof SandboxEnvironmentSecretSchema>;
export type SandboxEnvironmentManifest = z.infer<typeof SandboxEnvironmentManifestSchema>;
export type StoredSandboxEnvironmentManifest = z.infer<typeof StoredSandboxEnvironmentManifestSchema>;
export type SandboxEnvironmentIdentity = z.infer<typeof SandboxEnvironmentIdentitySchema>;
export type SandboxEnvironmentVersionInternalMetadata = z.infer<typeof SandboxEnvironmentVersionInternalMetadataSchema>;
export type CreateSandboxEnvironmentRequest = z.infer<typeof CreateSandboxEnvironmentRequestSchema>;
export type UpdateSandboxEnvironmentRequest = z.infer<typeof UpdateSandboxEnvironmentRequestSchema>;
export type PatchSandboxEnvironmentRequest = z.infer<typeof PatchSandboxEnvironmentRequestSchema>;
export type SandboxEnvironment = z.infer<typeof SandboxEnvironmentSchema>;
