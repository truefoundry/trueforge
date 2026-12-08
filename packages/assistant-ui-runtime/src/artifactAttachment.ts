import type { CompleteAttachment, CreateAttachment, ThreadUserMessagePart } from '@assistant-ui/core';

/**
 * assistant-ui only knows file/image attachments — there is no first-class
 * `type: 'artifact'` on composer attachments. We encode artifact refs as file
 * parts and mark them with this MIME so send/projection can tell them apart
 * from real uploads. `vnd.` is the IANA vendor-specific MIME namespace (private
 * types that are not a registered standard like `application/pdf`).
 */
export const ARTIFACT_ATTACHMENT_MIME_TYPE = 'application/vnd.trueforge.artifact';

/** Attachment `type` for a folder artifact; keeps chip icons correct before/after send. */
export const ARTIFACT_FOLDER_ATTACHMENT_TYPE = 'artifact-folder';

/** Attachment `type` prefix for a file artifact; optional `entryPoint` follows after `:`. */
export const ARTIFACT_FILE_ATTACHMENT_TYPE_PREFIX = 'artifact-file:';

type ArtifactContentPart = Extract<ThreadUserMessagePart, { type: 'file' }>;

function isArtifactFilePart(part: ThreadUserMessagePart): part is ArtifactContentPart {
  return part.type === 'file' && part.mimeType === ARTIFACT_ATTACHMENT_MIME_TYPE;
}

function nonEmpty(value: string | undefined): string | undefined {
  return value === undefined || value === '' ? undefined : value;
}

/** Encodes folder/file + optional entry point into assistant-ui's freeform `type` field. */
export function artifactAttachmentType({
  isDir,
  entryPoint,
}: {
  isDir: boolean;
  entryPoint?: string | undefined;
}): string {
  if (isDir) {
    return ARTIFACT_FOLDER_ATTACHMENT_TYPE;
  }
  const point = nonEmpty(entryPoint);
  return point === undefined ? ARTIFACT_FILE_ATTACHMENT_TYPE_PREFIX : `${ARTIFACT_FILE_ATTACHMENT_TYPE_PREFIX}${point}`;
}

/** Reads icon metadata previously stored on `attachment.type` by `createArtifactAttachment`. */
export function parseArtifactAttachmentType(type: string | undefined): {
  isDir: boolean;
  entryPoint: string | undefined;
} {
  if (type === ARTIFACT_FOLDER_ATTACHMENT_TYPE) {
    return { isDir: true, entryPoint: undefined };
  }
  if (typeof type === 'string' && type.startsWith(ARTIFACT_FILE_ATTACHMENT_TYPE_PREFIX)) {
    return {
      isDir: false,
      entryPoint: nonEmpty(type.slice(ARTIFACT_FILE_ATTACHMENT_TYPE_PREFIX.length)),
    };
  }
  return { isDir: false, entryPoint: undefined };
}

/** True when an attachment carries a saved-artifact reference (composer or projected). */
export function isArtifactAttachment(attachment: {
  contentType?: string | undefined;
  content?: readonly ThreadUserMessagePart[] | undefined;
}): boolean {
  if (attachment.contentType === ARTIFACT_ATTACHMENT_MIME_TYPE) {
    return true;
  }
  // contentType can be missing on older/projected attachments; fall back to content parts.
  return attachment.content?.some(isArtifactFilePart) ?? false;
}

/**
 * Reads artifact id + display name (and optional icon metadata) from a staged or projected attachment.
 * Returns undefined for ordinary file/image attachments.
 */
export function parseArtifactAttachment(attachment: {
  name: string;
  type?: string | undefined;
  contentType?: string | undefined;
  content?: readonly ThreadUserMessagePart[] | undefined;
}): { artifactId: string; name: string; isDir: boolean; entryPoint: string | undefined } | undefined {
  if (!isArtifactAttachment(attachment)) {
    return undefined;
  }
  const part = attachment.content?.find(isArtifactFilePart);
  if (part == null || part.data.trim().length === 0) {
    return undefined;
  }
  const { isDir, entryPoint } = parseArtifactAttachmentType(attachment.type);
  // Prefer attachment.name for the wire/display label; filename stays in sync for content parts.
  return { artifactId: part.data, name: attachment.name, isDir, entryPoint };
}

/** Builds a ready-to-stage CreateAttachment for `composer().addAttachment`. */
export function createArtifactAttachment({
  artifactId,
  name,
  isDir = false,
  entryPoint,
}: {
  artifactId: string;
  name: string;
  isDir?: boolean;
  entryPoint?: string | undefined;
}): CreateAttachment {
  return {
    type: artifactAttachmentType({ isDir, entryPoint }),
    name,
    contentType: ARTIFACT_ATTACHMENT_MIME_TYPE,
    content: [
      {
        type: 'file',
        mimeType: ARTIFACT_ATTACHMENT_MIME_TYPE,
        filename: name,
        data: artifactId,
      },
    ],
  };
}

/** Projects a gateway artifact part onto an assistant-ui CompleteAttachment. */
export function artifactPartToAttachment(
  part: { artifactId: string; name: string },
  attachmentId: string,
): CompleteAttachment {
  return {
    id: attachmentId,
    type: 'file',
    name: part.name,
    contentType: ARTIFACT_ATTACHMENT_MIME_TYPE,
    status: { type: 'complete' },
    content: [
      {
        type: 'file',
        mimeType: ARTIFACT_ATTACHMENT_MIME_TYPE,
        filename: part.name,
        data: part.artifactId,
      },
    ],
  };
}
