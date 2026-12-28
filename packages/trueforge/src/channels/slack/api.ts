import { assertSlackOk, callSlackApi, SlackApiError, type SlackApiOptions } from '@chat-adapter/slack/api';
import { z } from 'zod';
import type { ChannelManifest } from '../../schemas/channel';

const SLACK_API_TIMEOUT_MS = 10_000;

/** Slack errors that mean the credentials themselves are unusable, as opposed to Slack being unavailable. */
const SLACK_CREDENTIAL_ERRORS = new Set([
  'invalid_auth',
  'not_authed',
  'account_inactive',
  'token_revoked',
  'token_expired',
  'missing_scope',
]);

const SlackAuthTestResponseSchema = z.object({
  team_id: z.string().min(1),
  bot_id: z.string().min(1),
  user_id: z.string().min(1),
});
type SlackAuthTest = z.infer<typeof SlackAuthTestResponseSchema>;
const SlackBotsInfoResponseSchema = z.object({
  bot: z.object({ app_id: z.string().min(1) }),
});
const SlackUsersInfoResponseSchema = z.object({
  user: z.object({
    name: z.string(),
    profile: z.object({ display_name: z.string().optional(), real_name: z.string().optional() }).optional(),
  }),
});

/** Slack refused the bot token, or it belongs to another app or workspace than the manifest names. */
export class SlackManifestRejectedError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'SlackManifestRejectedError';
  }
}

/** Slack could not answer (rate limit, outage), so the credentials could not be checked. */
export class SlackUnavailableError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'SlackUnavailableError';
  }
}

/** The SDK's API helpers have no timeout of their own. The timeout also covers reading the response body. */
export function slackApiOptions(
  botToken: string,
  { timeoutMs = SLACK_API_TIMEOUT_MS }: { timeoutMs?: number } = {},
): SlackApiOptions {
  return {
    token: botToken,
    fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(timeoutMs) }),
  };
}

async function slackAuthTest(botToken: string): Promise<SlackAuthTest> {
  const response = await callSlackApi('auth.test', {}, slackApiOptions(botToken));
  assertSlackOk('auth.test', response);
  return SlackAuthTestResponseSchema.parse(response);
}

/** The bot's own Slack user id (`U…`), which its messages carry as `user`. */
export async function slackBotUserId(botToken: string): Promise<string> {
  return (await slackAuthTest(botToken)).user_id;
}

/** `auth.test` for the workspace, then `bots.info` (needs the `users:read` scope) for the app. */
async function slackBotIdentity(botToken: string): Promise<{ app_id: string; team_id: string }> {
  const options = slackApiOptions(botToken);
  const auth = await slackAuthTest(botToken);
  const botResponse = await callSlackApi('bots.info', { bot: auth.bot_id }, options);
  assertSlackOk('bots.info', botResponse);
  const bot = SlackBotsInfoResponseSchema.parse(botResponse);
  return { app_id: bot.bot.app_id, team_id: auth.team_id };
}

/** The name Slack shows for a user (`users.info`, `users:read` scope). */
export async function slackUserName({ botToken, userId }: { botToken: string; userId: string }): Promise<string> {
  const response = await callSlackApi('users.info', { user: userId }, slackApiOptions(botToken));
  assertSlackOk('users.info', response);
  const { user } = SlackUsersInfoResponseSchema.parse(response);
  // Slack sends an empty display name when the user has not set one.
  const names = [user.profile?.display_name, user.profile?.real_name];
  return names.find(name => name !== undefined && name !== '') ?? user.name;
}

/** Checks with Slack that the bot token is valid and belongs to the manifest's app and workspace. */
export async function verifySlackManifest({
  app_id,
  team_id,
  bot_token,
}: Pick<ChannelManifest, 'app_id' | 'team_id' | 'bot_token'>): Promise<void> {
  let identity: { app_id: string; team_id: string };
  try {
    identity = await slackBotIdentity(bot_token);
  } catch (error) {
    if (error instanceof SlackApiError) {
      const reason = error.response?.error ?? error.message;
      if (SLACK_CREDENTIAL_ERRORS.has(reason)) {
        const hint = reason === 'missing_scope' ? ' (the bot needs the users:read scope)' : '';
        throw new SlackManifestRejectedError(`Slack rejected the bot token: ${reason}${hint}`, { cause: error });
      }
      throw new SlackUnavailableError(`Slack could not check the bot token: ${reason}`, { cause: error });
    }
    throw error;
  }
  if (identity.app_id !== app_id) {
    throw new SlackManifestRejectedError(`The bot token belongs to Slack app ${identity.app_id}, not ${app_id}`);
  }
  if (identity.team_id !== team_id) {
    throw new SlackManifestRejectedError(
      `The bot token belongs to Slack workspace ${identity.team_id}, not ${team_id}`,
    );
  }
}
