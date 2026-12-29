import { fetchSlackFile } from '@chat-adapter/slack/api';
import { ErrorCode, WebClient, type FilesInfoResponse, type WebAPICallError } from '@slack/web-api';
import { ssrfFetch, type ChannelDownloadedFile } from '@truefoundry/trueforge-core/core';
import type { ChannelManifest } from '../../schemas/channel';

// Calls to Slack with the bot token. Reading what a Slack message says, without calling Slack, belongs in `inbound.ts`.

const SLACK_API_TIMEOUT_MS = 10_000;
/** Slack allows large uploads; keep one download in the same range as other sandbox files. */
const SLACK_ATTACHMENT_MAX_BYTES = 20 * 1024 * 1024;
/** Long enough to read a file at the size limit over a slow link. */
const SLACK_FILE_DOWNLOAD_TIMEOUT_MS = 60_000;

/** Slack errors that mean the credentials themselves are unusable, as opposed to Slack being unavailable. */
const SLACK_CREDENTIAL_ERRORS = new Set([
  'invalid_auth',
  'not_authed',
  'account_inactive',
  'token_revoked',
  'token_expired',
  'missing_scope',
]);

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

/**
 * A Slack Web API client. The SDK has no timeout and by default retries ten times over half an hour. With
 * `retries: 0` a call is sent once and fails at once when rate limited: for writes, which a retry could repeat, and
 * for checks a request is waiting on.
 */
export function slackWebClient(botToken: string, { retries = 2 }: { retries?: number } = {}): WebClient {
  return new WebClient(botToken, {
    timeout: SLACK_API_TIMEOUT_MS,
    retryConfig: { retries },
    rejectRateLimitedCalls: retries === 0,
  });
}

/** The bot's own Slack user id (`U…`), which its messages carry as `user`. */
export async function slackBotUserId(botToken: string): Promise<string | undefined> {
  return (await slackWebClient(botToken).auth.test()).user_id;
}

/** `auth.test` for the workspace, then `bots.info` (needs the `users:read` scope) for the app. */
async function slackBotIdentity(
  botToken: string,
): Promise<{ app_id: string | undefined; team_id: string | undefined }> {
  const client = slackWebClient(botToken, { retries: 0 });
  const { bot_id, team_id } = await client.auth.test();
  if (bot_id === undefined) {
    throw new SlackManifestRejectedError('The token is not a bot token');
  }
  const { bot } = await client.bots.info({ bot: bot_id });
  return { app_id: bot?.app_id, team_id };
}

/** The name Slack shows for a user (`users.info`, `users:read` scope). */
export async function slackUserName({ botToken, userId }: { botToken: string; userId: string }): Promise<string> {
  const { user } = await slackWebClient(botToken).users.info({ user: userId });
  // Slack sends an empty display name when the user has not set one.
  const names = [user?.profile?.display_name, user?.profile?.real_name, user?.name];
  return names.find(name => name !== undefined && name !== '') ?? userId;
}

function isSlackError(error: unknown): error is WebAPICallError {
  return error instanceof Error && 'code' in error && Object.values<unknown>(ErrorCode).includes(error.code);
}

/** Checks with Slack that the bot token is valid and belongs to the manifest's app and workspace. */
export async function verifySlackManifest({
  app_id,
  team_id,
  bot_token,
}: Pick<ChannelManifest, 'app_id' | 'team_id' | 'bot_token'>): Promise<void> {
  let identity: Awaited<ReturnType<typeof slackBotIdentity>>;
  try {
    identity = await slackBotIdentity(bot_token);
  } catch (error) {
    if (isSlackError(error)) {
      const reason = error.code === ErrorCode.PlatformError ? error.data.error : error.message;
      if (SLACK_CREDENTIAL_ERRORS.has(reason)) {
        const hint = reason === 'missing_scope' ? ' (the bot needs the users:read scope)' : '';
        throw new SlackManifestRejectedError(`Slack rejected the bot token: ${reason}${hint}`, { cause: error });
      }
      throw new SlackUnavailableError(`Slack could not check the bot token: ${reason}`, { cause: error });
    }
    throw error;
  }
  if (identity.app_id !== app_id) {
    throw new SlackManifestRejectedError(
      `The bot token belongs to Slack app ${identity.app_id ?? 'unknown'}, not ${app_id}`,
    );
  }
  if (identity.team_id !== team_id) {
    throw new SlackManifestRejectedError(
      `The bot token belongs to Slack workspace ${identity.team_id ?? 'unknown'}, not ${team_id}`,
    );
  }
}

type SlackFileInfo = NonNullable<FilesInfoResponse['file']>;

/** True when Slack says this file was posted in the followed channel thread, or the DM. */
function slackFileInThread({
  file,
  channel,
  threadTs,
}: {
  file: SlackFileInfo;
  channel: string;
  threadTs: string;
}): boolean {
  const shares = [...(file.shares?.public?.[channel] ?? []), ...(file.shares?.private?.[channel] ?? [])];
  // A DM outside a Slack thread is one conversation, so being in that DM is enough.
  if (threadTs === '') {
    return shares.length > 0 || [file.channels, file.groups, file.ims].some(ids => ids?.includes(channel));
  }
  // Only a share names the thread; without one the file could be from another thread in the channel.
  return shares.some(share => share.ts === threadTs || share.thread_ts === threadTs);
}

/**
 * The SDK does not download files. `fetchSlackFile` sends the token only to Slack's own hosts. A remote file's URL is
 * chosen by the integration that shared it, so `ssrfFetch` keeps it and its redirects off internal hosts.
 */
async function readSlackFile({
  botToken,
  fileId,
  file,
}: {
  botToken: string;
  fileId: string;
  file: SlackFileInfo;
}): Promise<ChannelDownloadedFile> {
  const filename = file.name ?? fileId;
  const url = file.url_private_download ?? file.url_private;
  if (url === undefined) {
    throw new Error(`Slack file ${fileId} has no download URL.`);
  }
  const tooLarge = `Slack file ${filename} is too large (max ${String(SLACK_ATTACHMENT_MAX_BYTES)} bytes).`;
  if (file.size !== undefined && file.size > SLACK_ATTACHMENT_MAX_BYTES) {
    throw new Error(tooLarge);
  }
  const response = await fetchSlackFile({
    token: botToken,
    url,
    fetch: (input, init) => ssrfFetch(input, { ...init, signal: AbortSignal.timeout(SLACK_FILE_DOWNLOAD_TIMEOUT_MS) }),
  });
  // Counted while reading: the reported size can be missing or wrong. Throwing stops the download.
  const chunks: Uint8Array[] = [];
  let received = 0;
  const body: AsyncIterable<Uint8Array> | Uint8Array[] = response.body ?? [];
  for await (const chunk of body) {
    received += chunk.length;
    if (received > SLACK_ATTACHMENT_MAX_BYTES) {
      throw new Error(tooLarge);
    }
    chunks.push(chunk);
  }
  return {
    id: fileId,
    filename,
    mime: file.mimetype ?? 'application/octet-stream',
    content: Buffer.concat(chunks),
  };
}

/** Downloads a Slack file by id with the bot token. Needs the `files:read` scope. */
export async function downloadSlackFile({
  botToken,
  fileId,
  channel,
  threadTs,
}: {
  botToken: string;
  fileId: string;
  channel: string;
  threadTs: string;
}): Promise<ChannelDownloadedFile> {
  const { file } = await slackWebClient(botToken).files.info({ file: fileId });
  if (file === undefined) {
    throw new Error(`Slack did not return file ${fileId}.`);
  }
  if (file.mode === 'tombstone') {
    throw new Error(`Slack file ${fileId} was deleted.`);
  }
  if (!slackFileInThread({ file, channel, threadTs })) {
    throw new Error(`Slack file ${fileId} is not in this thread.`);
  }
  return readSlackFile({ botToken, fileId, file });
}
