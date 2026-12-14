import { z } from '@hono/zod-openapi';
import { SubjectSchema, TokenPaginationSchema } from '@truefoundry/trueforge-core/agent-session';
import { NameSchema } from './common';

export const ChannelTypeSchema = z.enum(['slack']);

export const ChannelStatusSchema = z
  .enum(['active', 'paused'])
  .describe('`paused` switches the channel off: inbound events are acknowledged and ignored.')
  .openapi('ChannelStatus');

const SecretFieldDescription =
  'Responses are redacted; on PUT, a real value sets/rotates and a redacted value keeps the stored secret.';

const slackChannelFields = {
  type: z.literal('slack').describe('Channel kind.'),
  app_id: z.string().trim().min(1).describe('Slack app id (`api_app_id`). A Slack app can back one channel.'),
  signing_secret: z.string().min(1).describe(`Slack signing secret. ${SecretFieldDescription}`),
  bot_token: z.string().min(1).describe(`Slack bot token (xoxb-…). ${SecretFieldDescription}`),
  status: ChannelStatusSchema.default('active'),
};

export const SlackChannelManifestSchema = z.object(slackChannelFields).strict().openapi('SlackChannelManifest');

/** Channel document sent by clients and returned with secrets redacted; one member per channel type. */
export const ChannelManifestSchema = z
  .discriminatedUnion('type', [SlackChannelManifestSchema])
  .openapi('ChannelManifest');

/**
 * Persisted Slack manifest: the client document plus the bot identity Slack reported when the
 * token was saved. Never sent over the wire. Not strict, so rows written before a field was removed still load.
 */
const StoredSlackChannelManifestSchema = z.object({
  ...slackChannelFields,
  bot_user_id: z.string().min(1),
  team_id: z.string().min(1),
});

export const StoredChannelManifestSchema = z.discriminatedUnion('type', [StoredSlackChannelManifestSchema]);

export const ChannelSchema = z
  .object({
    id: z.string(),
    agent_name: NameSchema,
    name: NameSchema,
    manifest: ChannelManifestSchema,
    created_by_subject: SubjectSchema,
    created_at: z.iso.datetime().describe('ISO-8601 create time.'),
    updated_at: z.iso.datetime().describe('ISO-8601 last update time.'),
  })
  .strict()
  .openapi('Channel');

export const CreateChannelRequestSchema = z
  .object({
    agent_name: NameSchema,
    name: NameSchema,
    manifest: ChannelManifestSchema,
  })
  .strict()
  .openapi('CreateChannelRequest');

/** The agent is fixed at create; only the label and the manifest change. */
export const UpdateChannelRequestSchema = z
  .object({
    name: NameSchema,
    manifest: ChannelManifestSchema,
  })
  .strict()
  .openapi('UpdateChannelRequest');

export const GetChannelResponseSchema = z.object({ data: ChannelSchema }).openapi('GetChannelResponse');
export const ListChannelsResponseSchema = z
  .object({
    data: z.array(ChannelSchema),
    pagination: TokenPaginationSchema,
  })
  .openapi('ListChannelsResponse');
export const DeleteChannelResponseSchema = z.object({}).openapi('DeleteChannelResponse');

export type ChannelType = z.infer<typeof ChannelTypeSchema>;
export type ChannelStatus = z.infer<typeof ChannelStatusSchema>;
export type ChannelManifest = z.infer<typeof ChannelManifestSchema>;
export type StoredChannelManifest = z.infer<typeof StoredChannelManifestSchema>;
export type Channel = z.infer<typeof ChannelSchema>;
export type CreateChannelRequest = z.infer<typeof CreateChannelRequestSchema>;
export type UpdateChannelRequest = z.infer<typeof UpdateChannelRequestSchema>;
