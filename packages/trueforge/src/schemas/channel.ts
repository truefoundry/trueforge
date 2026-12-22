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

const SlackChannelManifestSchema = z
  .object({
    type: z.literal('slack').describe('Channel type.'),
    app_id: z.string().trim().min(1).describe('Slack app id (`api_app_id`). A Slack app can back one channel.'),
    team_id: z.string().trim().min(1).describe('Slack workspace id (`T…`) the app is installed in.'),
    signing_secret: z.string().min(1).describe(`Slack signing secret. ${SecretFieldDescription}`),
    bot_token: z.string().min(1).describe(`Slack bot token (xoxb-…). ${SecretFieldDescription}`),
    continues_conversation: z
      .boolean()
      .default(true)
      .describe(
        'After the agent is mentioned in a thread, keep listening to that thread and reply without being mentioned again when a message is meant for it.',
      ),
    self_subscribe: z.boolean().default(false).describe('Subscribes to responses on threads started by the agent.'),
  })
  .strict();

/** Channel document sent by clients, stored as is, and returned with secrets redacted; one member per channel type. */
export const ChannelManifestSchema = z
  .discriminatedUnion('type', [SlackChannelManifestSchema])
  .openapi('ChannelManifest');

export const ChannelSchema = z
  .object({
    id: z.string(),
    agent_name: NameSchema,
    status: ChannelStatusSchema,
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
    status: ChannelStatusSchema.default('active'),
    manifest: ChannelManifestSchema,
  })
  .strict()
  .openapi('CreateChannelRequest');

/** The agent is fixed at create; everything else is replaced. */
export const UpdateChannelRequestSchema = z
  .object({
    status: ChannelStatusSchema,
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
export type Channel = z.infer<typeof ChannelSchema>;
export type CreateChannelRequest = z.infer<typeof CreateChannelRequestSchema>;
export type UpdateChannelRequest = z.infer<typeof UpdateChannelRequestSchema>;
