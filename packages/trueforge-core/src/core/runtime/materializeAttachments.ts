import type { IAttachmentReader } from '../artifacts/ArtifactsProvider';
import type { AttachmentContentPart, LLMUserMessage } from '../llm/LLMTypes';
import type { LLMContextMessage } from './AgentThread.types';

type AttachmentObjectReader = Pick<IAttachmentReader, 'getObject'>;

function unavailablePart(part: AttachmentContentPart): { type: 'text'; text: string } {
  return { type: 'text', text: `[Attachment unavailable: ${part.name}]` };
}

async function materializePart(
  part: AttachmentContentPart,
  resolver: AttachmentObjectReader | undefined,
  onUnavailable: (input: { attachment_id: string; error: unknown }) => void,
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
    onUnavailable({ attachment_id: part.attachment_id, error });
    return unavailablePart(part);
  }
}

export async function materializeAttachments(input: {
  messages: readonly LLMContextMessage[];
  resolver: AttachmentObjectReader | undefined;
  onUnavailable: (input: { attachment_id: string; error: unknown }) => void;
}): Promise<LLMContextMessage[]> {
  return Promise.all(
    input.messages.map(async message => {
      if (message.role !== 'user' || typeof message.content === 'string') {
        return message;
      }
      const content = await Promise.all(
        message.content.map(part =>
          part.type === 'attachment'
            ? materializePart(part, input.resolver, input.onUnavailable)
            : Promise.resolve(part),
        ),
      );
      return { ...message, content };
    }),
  );
}
