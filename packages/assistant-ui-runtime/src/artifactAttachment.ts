import type { CompleteAttachment, CreateAttachment, ThreadUserMessagePart } from '@assistant-ui/core';

/**
 * assistant-ui only knows file/image attachments — there is no first-class
 * `type: 'artifact'` on composer attachments. We encode artifact refs as file
 * parts and mark them with this MIME so send/projection can tell them apart
 * from real uploads. `vnd.` is the IANA vendor-specific MIME namespace (private
 * types that are not a registered standard like `application/pdf`).
 */
export const ARTIFACT_ATTACHMENT_MIME_TYPE = 'application/vnd.trueforge.artifact';

type ArtifactContentPart = Extract<ThreadUserMessagePart, { type: 'file' }>;

function isArtifactFilePart(part: ThreadUserMessagePart): part is ArtifactContentPart {
  return part.type === 'file' && part.mimeType === ARTIFACT_ATTACHMENT_MIME_TYPE;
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
 * Reads artifact id + display name from a staged or projected attachment.
 * Returns undefined for ordinary file/image attachments.
 */
export function parseArtifactAttachment(attachment: {
  name: string;
  contentType?: string | undefined;
  content?: readonly ThreadUserMessagePart[] | undefined;
}): { artifactId: string; name: string } | undefined {
  if (!isArtifactAttachment(attachment)) {
    return undefined;
  }
  const part = attachment.content?.find(isArtifactFilePart);
  if (part == null || part.data.trim().length === 0) {
    return undefined;
  }
  return { artifactId: part.data, name: part.filename ?? attachment.name };
}

/** Builds a ready-to-stage CreateAttachment for `composer().addAttachment`. */
export function createArtifactAttachment({ artifactId, name }: { artifactId: string; name: string }): CreateAttachment {
  return {
    type: 'file',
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
