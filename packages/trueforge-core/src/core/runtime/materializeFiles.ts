import { FileDownloadError } from '../errors';
import type { FileRefContentPart, IFileReader, StoredFile } from '../files/fileRefSchema';
import type { LLMUserMessage } from '../llm/LLMTypes';
import type { LLMContextMessage } from './AgentThread.types';

async function materializePart(
  part: FileRefContentPart,
  file: StoredFile | undefined,
): Promise<Exclude<LLMUserMessage['content'], string>[number]> {
  try {
    if (file === undefined) {
      throw new Error(`File ${part.id} was not found`);
    }
    const dataUri = `data:${part.mime_type};base64,${Buffer.from(await file.getContent()).toString('base64')}`;
    if (part.mime_type.startsWith('image/')) {
      return { type: 'image_url', image_url: { url: dataUri } };
    }
    if (part.mime_type === 'application/pdf') {
      return { type: 'file', file: { filename: part.name, file_data: dataUri } };
    }
    throw new Error(`Unsupported inline file MIME type: ${part.mime_type}`);
  } catch (error) {
    throw new FileDownloadError(part.name, { cause: error });
  }
}

/** Replaces every `file_ref` part with its content, in the form the model accepts. */
export async function materializeFiles(input: {
  messages: LLMContextMessage[];
  fileReader: IFileReader | undefined;
}): Promise<LLMContextMessage[]> {
  const ids = new Set<string>();
  for (const message of input.messages) {
    if (message.role === 'user' && typeof message.content !== 'string') {
      for (const part of message.content) {
        if (part.type === 'file_ref') {
          ids.add(part.id);
        }
      }
    }
  }
  if (ids.size === 0) {
    return input.messages;
  }
  if (input.fileReader === undefined) {
    throw new Error('File storage is not configured for this execution');
  }
  const files = await input.fileReader.getFiles([...ids]);
  return Promise.all(
    input.messages.map(async message => {
      if (message.role !== 'user' || typeof message.content === 'string') {
        return message;
      }
      const content = await Promise.all(
        message.content.map(part =>
          part.type === 'file_ref' ? materializePart(part, files.get(part.id)) : Promise.resolve(part),
        ),
      );
      return { ...message, content };
    }),
  );
}
