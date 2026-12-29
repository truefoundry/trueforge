import { z } from '@hono/zod-openapi';
import { FileMetadataSchema } from '../db/fileStore';
import { parseCommaSeparatedQuery } from './common';

/** Keeps the request URL under common 8 KB proxy limits. */
const LIST_FILES_MAX_IDS = 50;

export const ListFilesRequestQuerySchema = z
  .object({
    session_id: z.string().min(1).describe('Session the files were used in.'),
    ids: z
      .string()
      .openapi({ type: 'string', description: `Comma-separated file ids, up to ${String(LIST_FILES_MAX_IDS)}.` })
      .transform(value => parseCommaSeparatedQuery(value))
      .pipe(z.array(z.string()).min(1).max(LIST_FILES_MAX_IDS)),
  })
  .openapi('ListFilesRequestQuery');

export const InlineFileSchema = FileMetadataSchema.extend({
  type: z.literal('inline').describe('The file content is raw base64 for this type.'),
  id: z.string().describe('File identifier.'),
  data: z.string().describe('File content as a base64 `data:` URI.'),
})
  .strict()
  .openapi('InlineFile');

export const UrlFileSchema = FileMetadataSchema.extend({
  type: z.literal('url').describe('The file is downloaded from the url for this type.'),
  id: z.string().describe('File identifier.'),
  url: z.string().describe('Short-lived download URL.'),
})
  .strict()
  .openapi('UrlFile');

export const FileObjectSchema = z.discriminatedUnion('type', [InlineFileSchema, UrlFileSchema]).openapi('FileObject');
export type FileObject = z.infer<typeof FileObjectSchema>;

export const ListFilesResponseSchema = z.object({ data: z.array(FileObjectSchema) }).openapi('ListFilesResponse');
