import type { IAttachmentReader } from '../artifacts/ArtifactsProvider';
import { AttachmentDownloadError } from '../errors';
import type { AttachmentContentPart, LLMUserMessage } from '../llm/LLMTypes';
import type { LLMContextMessage } from './AgentThread.types';

type AttachmentObjectReader = Pick<IAttachmentReader, 'getObject'>;

async function materializePart(
  part: AttachmentContentPart,
  resolver: AttachmentObjectReader | undefined,
): Promise<Exclude<LLMUserMessage['content'], string>[number]> {
  try {
    if (resolver === undefined) {
      throw new Error('Attachment storage is not configured for this execution');
    }
    const object = await resolver.getObject({ attachment_id: part.attachment_id });
    if (object === undefined) {
      throw new Error('Attachment object was not found');
    }
    const dataUri = `data:${part.mime_type};base64,${Buffer.from(object.body).toString('base64')}`;
    if (part.mime_type.startsWith('image/')) {
      return { type: 'image_url', image_url: { url: dataUri } };
    }
    if (part.mime_type === 'application/pdf') {
      return { type: 'file', file: { filename: part.name, file_data: dataUri } };
    }
    throw new Error(`Unsupported inline attachment MIME type: ${part.mime_type}`);
  } catch (error) {
    throw new AttachmentDownloadError(part.name, { cause: error });
  }
}

export async function materializeAttachments(input: {
  messages: readonly LLMContextMessage[];
  resolver: AttachmentObjectReader | undefined;
}): Promise<LLMContextMessage[]> {
  return Promise.all(
    input.messages.map(async message => {
      if (message.role !== 'user' || typeof message.content === 'string') {
        return message;
      }
      const content = await Promise.all(
        message.content.map(part =>
          part.type === 'attachment' ? materializePart(part, input.resolver) : Promise.resolve(part),
        ),
      );
      return { ...message, content };
    }),
  );
}
