import { z } from '@hono/zod-openapi';

export const FileRefContentPartSchema = z
  .object({
    type: z.literal('file_ref').describe('Stored file content part.'),
    id: z.string().min(1).describe('Id of the stored file.'),
    name: z.string().min(1).describe('Filename presented to the agent.'),
    mime_type: z.string().min(1).describe('Media type of the file.'),
    size_bytes: z.number().int().nonnegative().describe('Decoded file size in bytes.'),
  })
  .openapi('FileRefContent');
export type FileRefContentPart = z.infer<typeof FileRefContentPartSchema>;

export type StoredFile =
  | { type: 'inline'; getContent(): Promise<Uint8Array> }
  | { type: 'url'; getContent(): Promise<Uint8Array>; getUrl(): Promise<string> };

/** Reads stored files for one execution. Called before every model call, so the host should cache. */
export interface IFileReader {
  getFiles(ids: readonly string[]): Promise<ReadonlyMap<string, StoredFile>>;
}
