import type {
  FileContentPart,
  IObjectStore,
  ObjectStoreObjectMetadata,
  RawFileContentPart,
  StoredFileContentPart,
  UserContentPart,
  UserMessage,
} from '@truefoundry/trueforge-core/core';
import { extractBase64, parseMimeFromFileData } from '@truefoundry/trueforge-core/core';
import { HTTPException } from 'hono/http-exception';
import { createHash } from 'node:crypto';
import type { ArtifactResolvedUserMessage } from '../artifacts/turnArtifacts';
import { newId } from '../utils/id';
import { attachmentObjectKey } from './attachmentPath';
import { ATTACHMENT_TRANSFER_CONCURRENCY, SessionAttachmentResolver } from './SessionAttachmentResolver';

// This is the threshold size to decide whether to store attachments in the object store or keep them inline in DB
export const DEFAULT_ATTACHMENT_INLINE_MAX_BYTES = 100 * 1024;

function storedFileFromMetadata(input: {
  attachment_id: string;
  metadata: ObjectStoreObjectMetadata | undefined;
}): StoredFileContentPart {
  if (input.metadata === undefined) {
    throw new HTTPException(404, { message: `Attachment not found: ${input.attachment_id}` });
  }
  const { name, content_type: mimeType, size_bytes } = input.metadata;
  if (!name || !mimeType) {
    throw new Error(`Attachment ${input.attachment_id} has invalid object metadata`);
  }
  return {
    type: 'file',
    data_type: 'attachment_ref',
    attachment_id: input.attachment_id,
    name,
    mime_type: mimeType,
    size_bytes,
  };
}

interface DecodedFile {
  part: RawFileContentPart;
  body: Uint8Array;
  mime_type: string;
}

async function uploadStoredFiles(input: {
  objectStore: IObjectStore;
  tenant_id: string;
  session_id: string;
  files: readonly (DecodedFile & { attachment_id: string })[];
}): Promise<void> {
  let nextIndex = 0;
  let uploadFailed = false;
  const uploadNext = async (): Promise<void> => {
    while (!uploadFailed) {
      const file = input.files[nextIndex];
      nextIndex += 1;
      if (file === undefined) {
        return;
      }
      try {
        await input.objectStore.presignPut({
          relative_path: attachmentObjectKey({
            tenant_id: input.tenant_id,
            session_id: input.session_id,
            attachment_id: file.attachment_id,
          }),
          size_bytes: file.body.byteLength,
          sha256_b64: createHash('sha256').update(file.body).digest('base64'),
          file_content: file.body,
          content_type: file.mime_type,
          name: file.part.name,
        });
      } catch (error) {
        uploadFailed = true;
        throw error;
      }
    }
  };
  const results = await Promise.allSettled(
    Array.from({ length: Math.min(ATTACHMENT_TRANSFER_CONCURRENCY, input.files.length) }, uploadNext),
  );
  for (const result of results) {
    if (result.status === 'rejected') {
      throw result.reason;
    }
  }
}

export async function prepareStoredAttachments(input: {
  messages: ArtifactResolvedUserMessage[] | undefined;
  objectStore: IObjectStore | undefined;
  tenant_id: string;
  session_id: string;
  inline_max_bytes: number;
}): Promise<UserMessage[] | undefined> {
  if (input.messages === undefined) {
    return undefined;
  }
  const resolver =
    input.objectStore === undefined
      ? undefined
      : new SessionAttachmentResolver({
          objectStore: input.objectStore,
          tenant_id: input.tenant_id,
          session_id: input.session_id,
        });
  const files: DecodedFile[] = [];
  const reusedFiles = new Map<object, StoredFileContentPart>();
  for (const message of input.messages) {
    if (typeof message.content !== 'string') {
      for (const part of message.content) {
        if (part.type !== 'file') {
          continue;
        }
        if (part.data_type !== 'attachment_ref') {
          files.push({ part, body: extractBase64(part.data), mime_type: parseMimeFromFileData(part.data) });
        } else {
          if (resolver === undefined) {
            throw new HTTPException(404, { message: `Attachment not found: ${part.attachment_id}` });
          }
          reusedFiles.set(
            part,
            storedFileFromMetadata({
              attachment_id: part.attachment_id,
              metadata: await resolver.getMetadata({ attachment_id: part.attachment_id }),
            }),
          );
        }
      }
    }
  }
  const totalFileBytes = files.reduce((total, file) => total + file.body.byteLength, 0);
  const objectStore = input.objectStore;
  const preparedFiles = new Map<RawFileContentPart, FileContentPart>();
  if (objectStore !== undefined && totalFileBytes > input.inline_max_bytes) {
    const uploads = files.map(file => ({ ...file, attachment_id: newId() }));
    await uploadStoredFiles({
      objectStore,
      tenant_id: input.tenant_id,
      session_id: input.session_id,
      files: uploads,
    });
    for (const file of uploads) {
      preparedFiles.set(file.part, {
        type: 'file',
        data_type: 'attachment_ref',
        attachment_id: file.attachment_id,
        name: file.part.name,
        mime_type: file.mime_type,
        size_bytes: file.body.byteLength,
      });
    }
  } else {
    for (const file of files) {
      preparedFiles.set(file.part, {
        ...file.part,
        data_type: 'raw_bytes',
        mime_type: file.mime_type,
        size_bytes: file.body.byteLength,
      });
    }
  }
  const messages: UserMessage[] = [];
  for (const message of input.messages) {
    if (typeof message.content === 'string') {
      messages.push({ type: message.type, content: message.content });
      continue;
    }
    const content: UserContentPart[] = [];
    for (const part of message.content) {
      if (part.type !== 'file') {
        content.push(part);
        continue;
      }
      if (part.data_type === 'attachment_ref') {
        const reusedFile = reusedFiles.get(part);
        if (reusedFile === undefined) {
          throw new Error(`Reused file result missing for ${part.attachment_id}`);
        }
        content.push(reusedFile);
        continue;
      }
      const preparedFile = preparedFiles.get(part);
      if (preparedFile === undefined) {
        throw new Error(`Prepared attachment result missing for ${part.name}`);
      }
      content.push(preparedFile);
    }
    messages.push({ type: message.type, content });
  }
  return messages;
}
