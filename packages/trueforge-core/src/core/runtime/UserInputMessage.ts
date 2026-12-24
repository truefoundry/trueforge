import type { ChatCompletionContentPart } from 'openai/resources/chat';
import { AgentSandboxRequiredError, InvalidAgentSendInputError, InvalidFileInputError } from '../errors';
import {
  type ArtifactContentPart,
  EventType,
  type FileContentPart,
  MAX_ATTACHED_ARTIFACTS,
  type TextContentPart,
  type UserContentPart,
  type UserMessage,
} from '../events/schema';
import type { LLMUserMessage } from '../llm/LLMTypes';
import type { HarnessSandbox, SandboxInfo } from '../sandbox/Sandbox';
import type { AgentSendInput } from './AgentThread.types';
import { internalSystemTag } from './contextUtils';

export type { FileContentPart, TextContentPart, UserContentPart, UserMessage };

export type AgentUserMessageContent = UserMessage['content'];
export type AgentUserContentPart = UserContentPart;

function isFileContentPart(part: UserContentPart): part is FileContentPart {
  return part.type === 'file';
}

export function isAgentUserMessage(msg: AgentSendInput): msg is UserMessage {
  return 'type' in msg && msg.type === EventType.USER_MESSAGE;
}

export function isEmptyMessageContent(content: AgentUserMessageContent): boolean {
  return typeof content === 'string' ? content.trim().length === 0 : content.length === 0;
}

const INLINE_MIME_PREFIXES = ['image/', 'application/pdf'];

/** Caps file parts per turn so one request cannot start an unbounded number of uploads. */
const MAX_FILE_ATTACHMENTS_PER_TURN = 20;
/** Bounds in-flight sandbox uploads for one turn. */
const MAX_CONCURRENT_SANDBOX_UPLOADS = 4;

function isInlineMime(mime: string): boolean {
  return INLINE_MIME_PREFIXES.some(prefix => mime.startsWith(prefix));
}

function isImageMime(mime: string): boolean {
  return mime.startsWith('image/');
}

function parseMimeFromFileData(fileData: string): string {
  const match = /^data:([^;,]+)/.exec(fileData);
  if (!match?.[1]) {
    throw new InvalidFileInputError('File data URI is missing or has unparseable MIME type');
  }
  return match[1];
}

function extractBase64(dataUri: string): Buffer {
  const commaIndex = dataUri.indexOf(',');
  if (commaIndex === -1) {
    throw new InvalidFileInputError('File data URI has no base64 payload');
  }
  const raw = dataUri.substring(commaIndex + 1);
  if (!raw) {
    throw new InvalidFileInputError('File data URI has empty base64 payload');
  }
  const buffer = Buffer.from(raw, 'base64');
  if (buffer.length === 0) {
    throw new InvalidFileInputError('File data URI decoded to zero bytes');
  }
  return buffer;
}

function validatePublicFilename(filename: string): void {
  if (!filename.length) {
    throw new InvalidFileInputError('File name must not be empty');
  }
  const normalized = filename.replace(/\\/g, '/');
  const parts = normalized.split('/');
  for (const part of parts) {
    if (part === '..') {
      throw new InvalidFileInputError(`File name contains path traversal: ${filename}`);
    }
  }
}

export function buildUploadedFilesAnnouncement(
  files: { filename: string; path: string; mime: string; size: number }[],
): string {
  const entries = files
    .map(
      (f, i) =>
        `[file_${String(i + 1)}]\n  filename: ${f.filename}\n  path: ${f.path}\n  mime: ${f.mime}\n  size: ${String(f.size)} bytes`,
    )
    .join('\n\n');
  return internalSystemTag(`Uploaded files (${String(files.length)}):\n${entries}`);
}

export function buildAttachedArtifactsAnnouncement(artifacts: ArtifactContentPart[]): string {
  const entries = artifacts
    .map(
      (artifact, i) => `[artifact_${String(i + 1)}]\n  name: ${artifact.name}\n  artifact_id: ${artifact.artifact_id}`,
    )
    .join('\n\n');
  return internalSystemTag(`Attached artifacts (${String(artifacts.length)}):\n${entries}`);
}

/** Filename and content type of each file named by an uploaded-files announcement. Empty for any other text. */
export function extractUploadedFilesInAnnouncement(text: string): { filename: string; mime: string }[] {
  const files: { filename: string; mime: string }[] = [];
  let filename: string | undefined;
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (trimmed.startsWith('filename:')) {
      filename = trimmed.slice('filename:'.length).trim();
      continue;
    }
    if (trimmed.startsWith('mime:') && filename !== undefined && filename.length > 0) {
      const mime = trimmed.slice('mime:'.length).trim();
      if (mime.length > 0) {
        files.push({ filename, mime });
      }
      filename = undefined;
    }
  }
  return files;
}

/** Name of each artifact listed by an attached-artifacts announcement. Empty for any other text. */
export function extractAttachedArtifactNamesInAnnouncement(text: string): string[] {
  const lines = text.split('\n').map(line => line.trim());
  const names: string[] = [];
  // User text can mimic this announcement, so stop at the cap a real announcement never exceeds.
  for (let i = 1; i < lines.length && names.length < MAX_ATTACHED_ARTIFACTS; i++) {
    // Each entry is a name line directly followed by its artifact_id line, so the closing internal tag
    // cannot end up in a name.
    const nameLine = lines[i - 1];
    if (lines[i]?.startsWith('artifact_id:') !== true || nameLine?.startsWith('name:') !== true) {
      continue;
    }
    const name = nameLine.slice('name:'.length).trim();
    if (name.length > 0) {
      names.push(name);
    }
  }
  return names;
}

/** Runs `run` over `items` in fixed-size batches so at most `batchSize` calls are in flight. */
async function settleInBatches<TItem, TResult>(
  items: readonly TItem[],
  batchSize: number,
  run: (item: TItem) => Promise<TResult>,
): Promise<PromiseSettledResult<TResult>[]> {
  const results: PromiseSettledResult<TResult>[] = [];
  for (let start = 0; start < items.length; start += batchSize) {
    results.push(...(await Promise.allSettled(items.slice(start, start + batchSize).map(run))));
  }
  return results;
}

function partitionContent(parts: readonly AgentUserContentPart[]): {
  fileParts: FileContentPart[];
  textParts: TextContentPart[];
  artifactParts: ArtifactContentPart[];
} {
  const fileParts: FileContentPart[] = [];
  const textParts: TextContentPart[] = [];
  const artifactParts: ArtifactContentPart[] = [];

  for (const part of parts) {
    if (isFileContentPart(part)) {
      fileParts.push(part);
    } else if (part.type === 'artifact') {
      artifactParts.push(part);
    } else {
      textParts.push(part);
    }
  }

  return { fileParts, textParts, artifactParts };
}

export interface ProcessAgentUserInputResult {
  message: LLMUserMessage;
  sandboxCreated?: SandboxInfo | undefined;
}

export async function processAgentUserInput(
  msg: UserMessage,
  sandbox: HarnessSandbox | undefined,
  artifactToolsMounted: boolean,
): Promise<ProcessAgentUserInputResult> {
  if (typeof msg.content === 'string') {
    return { message: { role: 'user', content: msg.content }, sandboxCreated: undefined };
  }

  const { fileParts, textParts, artifactParts } = partitionContent(msg.content);

  if (fileParts.length > MAX_FILE_ATTACHMENTS_PER_TURN) {
    throw new InvalidFileInputError(
      `Too many file attachments: at most ${String(MAX_FILE_ATTACHMENTS_PER_TURN)} per turn`,
    );
  }

  if (fileParts.length === 0 && artifactParts.length === 0) {
    return { message: { role: 'user', content: textParts }, sandboxCreated: undefined };
  }

  // Attached artifacts are only readable through pull_artifact.
  if (artifactParts.length > 0 && !artifactToolsMounted) {
    throw new InvalidAgentSendInputError(
      'Attached artifacts are not supported: artifact tools are not available for this agent',
    );
  }

  const modelParts: ChatCompletionContentPart[] = [];
  const filesToUploadToSandbox: { filename: string; buffer: Buffer; mime: string }[] = [];

  for (const filePart of fileParts) {
    const filename = filePart.name.replace(/^\/+/, '');
    if (!filename.length) {
      throw new InvalidFileInputError('File name must not be empty');
    }
    validatePublicFilename(filename);

    const file_data = filePart.data;
    const mime = parseMimeFromFileData(file_data);

    if (isInlineMime(mime)) {
      modelParts.push(
        isImageMime(mime)
          ? { type: 'image_url', image_url: { url: file_data } }
          : { type: 'file', file: { filename, file_data } },
      );
    } else {
      const buffer = extractBase64(file_data);
      filesToUploadToSandbox.push({ filename, buffer, mime });
    }
  }

  let sandboxCreated: SandboxInfo | undefined;

  if (filesToUploadToSandbox.length > 0) {
    if (!sandbox) {
      throw new AgentSandboxRequiredError(
        'File uploads requiring sandbox are not supported: no sandbox configured for this agent',
      );
    }

    const uploadResults = await settleInBatches(filesToUploadToSandbox, MAX_CONCURRENT_SANDBOX_UPLOADS, file =>
      sandbox.uploadUserFile({
        fileName: file.filename,
        content: file.buffer,
        mime: file.mime,
      }),
    );

    const uploadedFiles: { filename: string; path: string; mime: string; size: number }[] = [];
    for (let i = 0; i < uploadResults.length; i++) {
      const result = uploadResults[i];
      const file = filesToUploadToSandbox[i];
      if (result === undefined || file === undefined) {
        throw new Error('Unreachable: uploadResults/files length mismatch');
      }
      if (result.status === 'fulfilled') {
        if (result.value.sandboxCreated) {
          sandboxCreated = result.value.sandboxCreated;
        }
        uploadedFiles.push({
          filename: file.filename,
          path: result.value.filePath,
          mime: file.mime,
          size: file.buffer.length,
        });
      } else {
        throw result.reason;
      }
    }
    if (uploadedFiles.length > 0) {
      modelParts.push({ type: 'text', text: buildUploadedFilesAnnouncement(uploadedFiles) });
    }
  }

  if (artifactParts.length > 0) {
    modelParts.push({ type: 'text', text: buildAttachedArtifactsAnnouncement(artifactParts) });
  }

  modelParts.push(...textParts);

  return { message: { role: 'user', content: modelParts }, sandboxCreated };
}
