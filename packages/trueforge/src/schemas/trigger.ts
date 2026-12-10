import { z } from '@hono/zod-openapi';
import { SubjectSchema, TokenPaginationSchema } from '@truefoundry/trueforge-core/agent-session';
import { NameSchema } from './common';

export const TriggerTypeSchema = z.enum(['slack']).openapi('TriggerType');

export const TriggerStatusSchema = z
  .enum(['active', 'paused'])
  .describe('`paused` switches the trigger off: inbound events are acknowledged and ignored.')
  .openapi('TriggerStatus');

export const TriggerRespondToSchema = z
  .enum(['mention', 'mention_and_dm', 'dm_only'])
  .describe('Which Slack messages start a turn: @mentions, direct messages, or both.')
  .openapi('TriggerRespondTo');

const SecretFieldDescription =
  'Responses are redacted; on PUT, a real value sets/rotates and a redacted value keeps the stored secret.';

const TriggerManifestObjectSchema = z
  .object({
    type: z.literal('slack').describe('Trigger kind.'),
    app_id: z.string().trim().min(1).describe('Slack app id (`api_app_id`). A Slack app can back one trigger.'),
    signing_secret: z.string().min(1).describe(`Slack signing secret. ${SecretFieldDescription}`),
    bot_token: z.string().min(1).describe(`Slack bot token (xoxb-…). ${SecretFieldDescription}`),
    respond_to: TriggerRespondToSchema.default('mention_and_dm'),
    continue_threads: z
      .boolean()
      .default(true)
      .describe('Replies in a thread the bot is already in continue its session without a new @mention.'),
    status: TriggerStatusSchema.default('active'),
  })
  .strict();

/** Trigger document sent by clients. */
export const TriggerManifestSchema = TriggerManifestObjectSchema.openapi('TriggerManifest');

/** Persisted `agent_trigger.manifest`: the client document plus the bot identity Slack returned. */
export const StoredTriggerManifestSchema = z
  .object({
    ...TriggerManifestObjectSchema.shape,
    bot_user_id: z.string().min(1),
    team_id: z.string().min(1),
  })
  .strict();

export const TriggerSchema = z
  .object({
    id: z.string(),
    type: TriggerTypeSchema,
    agent_name: NameSchema,
    name: NameSchema,
    manifest: TriggerManifestSchema,
    bot_user_id: z.string().describe('Slack user id of the bot, read from Slack when the token was saved.'),
    team_id: z.string().describe('Slack workspace id, read from Slack when the token was saved.'),
    webhook_url: z.string().describe('Events API request URL to configure in the Slack app.'),
    created_by_subject: SubjectSchema,
    created_at: z.iso.datetime().describe('ISO-8601 create time.'),
    updated_at: z.iso.datetime().describe('ISO-8601 last update time.'),
  })
  .strict()
  .openapi('Trigger');

export const CreateTriggerRequestSchema = z
  .object({
    agent_name: NameSchema,
    name: NameSchema,
    manifest: TriggerManifestSchema,
  })
  .strict()
  .openapi('CreateTriggerRequest');

export const UpdateTriggerRequestSchema = z
  .object({
    agent_name: NameSchema,
    name: NameSchema,
    manifest: TriggerManifestSchema,
  })
  .strict()
  .openapi('UpdateTriggerRequest');

export const GetTriggerResponseSchema = z.object({ data: TriggerSchema }).openapi('GetTriggerResponse');
export const ListTriggersResponseSchema = z
  .object({
    data: z.array(TriggerSchema),
    pagination: TokenPaginationSchema,
  })
  .openapi('ListTriggersResponse');
export const DeleteTriggerResponseSchema = z.object({}).openapi('DeleteTriggerResponse');

export type TriggerType = z.infer<typeof TriggerTypeSchema>;
export type TriggerStatus = z.infer<typeof TriggerStatusSchema>;
export type TriggerRespondTo = z.infer<typeof TriggerRespondToSchema>;
export type TriggerManifest = z.infer<typeof TriggerManifestSchema>;
export type StoredTriggerManifest = z.infer<typeof StoredTriggerManifestSchema>;
export type Trigger = z.infer<typeof TriggerSchema>;
export type CreateTriggerRequest = z.infer<typeof CreateTriggerRequestSchema>;
export type UpdateTriggerRequest = z.infer<typeof UpdateTriggerRequestSchema>;
