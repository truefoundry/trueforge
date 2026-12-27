import { createRoute, z } from '@hono/zod-openapi';
import { RequestErrorResponseSchema } from '../schemas/errors';
import { OpenApiTag } from './openapiTags';

const SandboxEnvironmentsCapabilitySchema = z
  .object({
    enabled: z
      .boolean()
      .describe('Whether sandbox environments (snapshots / Environments UI) are available for this tenant.'),
  })
  .openapi('SandboxEnvironmentsCapability');

const SandboxCapabilitySchema = z
  .object({
    enabled: z.boolean().describe('Whether a sandbox is available for this tenant.'),
    reason: z.string().optional().describe('Present when the sandbox is disabled. Explains why.'),
    environments: SandboxEnvironmentsCapabilitySchema,
  })
  .openapi('SandboxCapability');

const SkillCapabilitySchema = z
  .object({
    enabled: z
      .boolean()
      .describe('Whether skills are available. False when sandbox is not enabled (skills require a sandbox).'),
    reason: z.string().optional().describe('Present when skills are disabled. Explains why.'),
  })
  .openapi('SkillCapability');

const SettingsCapabilitySectionSchema = z
  .object({
    enabled: z.boolean().describe('Whether this settings section is available to the caller.'),
    manage_providers: z
      .boolean()
      .describe('Whether the caller may add or edit providers in this section. False when the platform owns them.'),
  })
  .openapi('SettingsCapabilitySection');

const SettingsCapabilitySchema = z
  .object({
    model_providers: SettingsCapabilitySectionSchema,
    mcp_servers: SettingsCapabilitySectionSchema,
    skills: SettingsCapabilitySectionSchema,
    sandbox_providers: SettingsCapabilitySectionSchema,
    web_search: SettingsCapabilitySectionSchema,
    memory_providers: SettingsCapabilitySectionSchema,
    auto_model_routing: SettingsCapabilitySectionSchema,
    decision_models: SettingsCapabilitySectionSchema,
  })
  .openapi('SettingsCapability');

const WebSearchCapabilitySchema = z
  .object({
    enabled: z
      .boolean()
      .describe('Whether new chats may use web search: the tenant allows it and a provider is configured.'),
    reason: z.string().optional().describe('Present when web search is unavailable. Explains why.'),
  })
  .openapi('WebSearchCapability');

const MemoryCapabilitySchema = z
  .object({
    enabled: z.boolean().describe('Whether agents may turn memory on: the tenant allows it.'),
    reason: z.string().optional().describe('Present when memory is unavailable. Explains why.'),
  })
  .describe('Present only when the tenant has a memory provider; absent means memory settings are hidden.')
  .openapi('MemoryCapability');

const AutoCapabilitySchema = z
  .object({
    status: z
      .enum(['not_supported', 'disabled', 'enabled'])
      .describe(
        'Whether Auto can be selected. `enabled`: it can be used. `disabled`: it is turned off, see `reason`. `not_supported`: it is not available here.',
      ),
    reason: z.string().optional().describe('Present when status is disabled. Explains why.'),
  })
  .openapi('AutoCapability');

const ArtifactsCapabilitySchema = z
  .object({
    status: z
      .enum(['not_supported', 'disabled', 'enabled'])
      .describe(
        'Whether Artifacts are available. `enabled`: the feature flag is on and a sandbox is available. `disabled`: the feature flag is on but Artifacts cannot run here (for example, no sandbox), see `reason`. `not_supported`: not available here (feature flag off or unset).',
      ),
    reason: z.string().optional().describe('Present when status is disabled. Explains why.'),
  })
  .openapi('ArtifactsCapability');

const SessionSharingCapabilitySchema = z
  .object({
    granularity: z
      .enum(['tenant', 'subject'])
      .describe(
        'The finest supported sharing scope. Subject allows sharing with specific users; tenant-wide sharing is always available.',
      ),
  })
  .openapi('SessionSharingCapability');

const ChannelsCapabilitySchema = z
  .object({
    enabled: z.boolean().describe('Whether agent channels are enabled.'),
  })
  .openapi('ChannelsCapability');

export type AutoCapability = z.infer<typeof AutoCapabilitySchema>;
export type ArtifactsCapability = z.infer<typeof ArtifactsCapabilitySchema>;
export type SessionSharingCapability = z.infer<typeof SessionSharingCapabilitySchema>;
export type ChannelsCapability = z.infer<typeof ChannelsCapabilitySchema>;

const CapabilitiesDataSchema = z
  .object({
    sandbox: SandboxCapabilitySchema,
    skill: SkillCapabilitySchema,
    settings: SettingsCapabilitySchema,
    web_search: WebSearchCapabilitySchema,
    memory: MemoryCapabilitySchema.optional(),
    auto_model_routing: AutoCapabilitySchema,
    artifacts: ArtifactsCapabilitySchema,
    session_sharing: SessionSharingCapabilitySchema,
    channels: ChannelsCapabilitySchema,
  })
  .openapi('CapabilitiesData');

const GetCapabilitiesResponseSchema = z
  .object({
    data: CapabilitiesDataSchema,
  })
  .openapi('GetCapabilitiesResponse');

export const getCapabilitiesRoute = createRoute({
  method: 'get',
  path: '/',
  tags: [OpenApiTag.CAPABILITIES],
  summary: 'Get server capabilities',
  'x-fern-sdk-group-name': ['server'],
  'x-fern-sdk-method-name': 'get_capabilities',
  description: 'Report optional runtime capabilities available for this tenant.',
  responses: {
    200: {
      content: { 'application/json': { schema: GetCapabilitiesResponseSchema } },
      description: 'Server capabilities.',
    },
    401: {
      content: { 'application/json': { schema: RequestErrorResponseSchema } },
      description: 'OIDC is configured and the request has no valid session cookie.',
    },
  },
});
