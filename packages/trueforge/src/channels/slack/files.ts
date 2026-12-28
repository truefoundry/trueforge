import { assertSlackOk, callSlackApi, fetchSlackFile } from '@chat-adapter/slack/api';
import type { ChannelAttachment, ChannelDownloadedFile } from '@truefoundry/trueforge-core/core';
import { z } from 'zod';
import { slackApiOptions } from './api';

/** Slack allows large uploads; keep one download in the same range as other sandbox files. */
const SLACK_ATTACHMENT_MAX_BYTES = 20 * 1024 * 1024;
/** Long enough to read a file at the size limit over a slow link. */
const SLACK_FILE_DOWNLOAD_TIMEOUT_MS = 60_000;
const DEFAULT_MIME = 'application/octet-stream';

const SlackFileShareSchema = z.looseObject({
  ts: z.string().optional(),
  thread_ts: z.string().optional(),
});

export const SlackFileSchema = z.looseObject({
  id: z.string(),
  name: z.string().optional(),
  mimetype: z.string().optional(),
  size: z.number().nonnegative().optional(),
  url_private: z.string().optional(),
  url_private_download: z.string().optional(),
  /** `tombstone` once the file is deleted. */
  mode: z.string().optional(),
  channels: z.array(z.string()).optional(),
  groups: z.array(z.string()).optional(),
  ims: z.array(z.string()).optional(),
  shares: z.record(z.string(), z.record(z.string(), z.array(SlackFileShareSchema))).optional(),
});
export type SlackFile = z.infer<typeof SlackFileSchema>;

const SlackFilesInfoResponseSchema = z.looseObject({
  file: SlackFileSchema,
});

function slackFileName(file: SlackFile): string {
  return file.name ?? file.id;
}

function slackFileMime(file: SlackFile): string {
  return file.mimetype ?? DEFAULT_MIME;
}

/** The files on a Slack message, leaving out deleted ones. */
export function slackAttachments(files: SlackFile[] | undefined): ChannelAttachment[] {
  return (files ?? [])
    .filter(file => file.mode !== 'tombstone')
    .map(file => ({ id: file.id, name: slackFileName(file), mime: slackFileMime(file), size: file.size ?? 0 }));
}

function slackFileUrl(file: SlackFile): string | undefined {
  return file.url_private_download ?? file.url_private;
}

function slackFileShareChannels(file: SlackFile): Set<string> {
  return new Set([...(file.channels ?? []), ...(file.groups ?? []), ...(file.ims ?? [])]);
}

function slackFileShares(
  file: SlackFile,
): { channel: string; ts?: string | undefined; thread_ts?: string | undefined }[] {
  return Object.values(file.shares ?? {}).flatMap(byChannel =>
    Object.entries(byChannel).flatMap(([channel, shares]) => shares.map(share => ({ channel, ...share }))),
  );
}

/** True when Slack says this file was posted in the followed channel thread, or the DM. */
export function slackFileInThread({
  file,
  channel,
  threadTs,
}: {
  file: SlackFile;
  channel: string;
  threadTs: string;
}): boolean {
  const shares = slackFileShares(file).filter(share => share.channel === channel);
  const inChannel = slackFileShareChannels(file).has(channel) || shares.length > 0;
  if (!inChannel) {
    return false;
  }
  // A DM outside a Slack thread is one conversation, so a share in that DM is enough.
  if (threadTs === '') {
    return true;
  }
  if (shares.length === 0) {
    return slackFileShareChannels(file).has(channel);
  }
  return shares.some(share => share.ts === threadTs || share.thread_ts === threadTs);
}

async function slackFileInfo({ botToken, fileId }: { botToken: string; fileId: string }): Promise<SlackFile> {
  const response = await callSlackApi('files.info', { file: fileId }, slackApiOptions(botToken));
  assertSlackOk('files.info', response);
  return SlackFilesInfoResponseSchema.parse(response).file;
}

async function downloadSlackFile({
  botToken,
  file,
}: {
  botToken: string;
  file: SlackFile;
}): Promise<ChannelDownloadedFile> {
  const url = slackFileUrl(file);
  if (url === undefined) {
    throw new Error(`Slack file ${file.id} has no download URL.`);
  }
  const size = file.size ?? 0;
  if (size > SLACK_ATTACHMENT_MAX_BYTES) {
    throw new Error(
      `Slack file ${slackFileName(file)} is too large (${String(size)} bytes, max ${String(SLACK_ATTACHMENT_MAX_BYTES)}).`,
    );
  }
  const response = await fetchSlackFile({
    ...slackApiOptions(botToken, { timeoutMs: SLACK_FILE_DOWNLOAD_TIMEOUT_MS }),
    url,
  });
  const declared = Number(response.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > SLACK_ATTACHMENT_MAX_BYTES) {
    throw new Error(
      `Slack file ${slackFileName(file)} is too large (${String(declared)} bytes, max ${String(SLACK_ATTACHMENT_MAX_BYTES)}).`,
    );
  }
  const content = Buffer.from(await response.arrayBuffer());
  if (content.length > SLACK_ATTACHMENT_MAX_BYTES) {
    throw new Error(
      `Slack file ${slackFileName(file)} is too large (${String(content.length)} bytes, max ${String(SLACK_ATTACHMENT_MAX_BYTES)}).`,
    );
  }
  return { id: file.id, filename: slackFileName(file), mime: slackFileMime(file), content };
}

/** Downloads Slack files by id with the bot token. Needs the `files:read` scope. */
export async function downloadSlackFiles({
  botToken,
  fileIds,
  channel,
  threadTs,
}: {
  botToken: string;
  fileIds: string[];
  channel: string;
  threadTs: string;
}): Promise<ChannelDownloadedFile[]> {
  const downloaded: ChannelDownloadedFile[] = [];
  for (const fileId of new Set(fileIds)) {
    const file = await slackFileInfo({ botToken, fileId });
    if (file.mode === 'tombstone') {
      throw new Error(`Slack file ${fileId} was deleted.`);
    }
    if (!slackFileInThread({ file, channel, threadTs })) {
      throw new Error(`Slack file ${fileId} is not in this thread.`);
    }
    downloaded.push(await downloadSlackFile({ botToken, file }));
  }
  return downloaded;
}
