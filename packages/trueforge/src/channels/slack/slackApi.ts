import { assertSlackOk, callSlackApi, postSlackMessage, type SlackApiOptions } from '@chat-adapter/slack/api';
import { z } from 'zod';

const SLACK_API_TIMEOUT_MS = 10_000;

const SlackAuthTestResponseSchema = z.object({
  user_id: z.string().min(1),
  team_id: z.string().min(1),
  bot_id: z.string().min(1),
});
const SlackBotsInfoResponseSchema = z.object({
  bot: z.object({ app_id: z.string().min(1) }),
});

/** Who a bot token belongs to, as reported by Slack. */
export interface SlackBotIdentity {
  app_id: string;
  bot_user_id: string;
  team_id: string;
}

export type VerifySlackBotToken = (botToken: string) => Promise<SlackBotIdentity>;

/** The SDK's API helpers have no timeout of their own. */
function slackApiOptions(botToken: string): SlackApiOptions {
  return {
    token: botToken,
    fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(SLACK_API_TIMEOUT_MS) }),
  };
}

/**
 * Resolves the bot user, workspace and app behind a bot token: `auth.test`, then `bots.info`
 * (needs the `users:read` scope) for the app id. Slack failures throw the SDK's `SlackApiError`.
 */
export const verifySlackBotToken: VerifySlackBotToken = async botToken => {
  const options = slackApiOptions(botToken);
  const authResponse = await callSlackApi('auth.test', {}, options);
  assertSlackOk('auth.test', authResponse);
  const auth = SlackAuthTestResponseSchema.parse(authResponse);
  const botResponse = await callSlackApi('bots.info', { bot: auth.bot_id }, options);
  assertSlackOk('bots.info', botResponse);
  const bot = SlackBotsInfoResponseSchema.parse(botResponse);
  return { app_id: bot.bot.app_id, bot_user_id: auth.user_id, team_id: auth.team_id };
};

/** Posts plain text as the bot into a thread. */
export async function postSlackThreadMessage({
  botToken,
  channel,
  threadTs,
  text,
}: {
  botToken: string;
  channel: string;
  threadTs: string;
  text: string;
}): Promise<void> {
  await postSlackMessage({ ...slackApiOptions(botToken), channel, threadTs, text });
}
