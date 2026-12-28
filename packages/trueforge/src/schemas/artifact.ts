import { z } from '@hono/zod-openapi';
import { SubjectSchema, TokenPaginationSchema } from '@truefoundry/trueforge-core/agent-session';
import { ArtifactNameSchema, isSafeRelativePath } from '@truefoundry/trueforge-core/core';
import { PAGE_LIMIT } from './common';

const ArtifactFilesMetadataSchema = z
  .object({
    is_dir: z.boolean().describe('True when the artifact is a directory rather than a single file.'),
    size_bytes: z.number().int().nonnegative().describe("Total size in bytes of the artifact's files."),
    entry_point: z.string().describe('File to render first, relative to the artifact files.'),
  })
  .strict()
  .openapi('ArtifactFilesMetadata');

export const ArtifactSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    created_by_subject: SubjectSchema,
    files_metadata: ArtifactFilesMetadataSchema,
    created_at: z.iso.datetime(),
    updated_at: z.iso.datetime(),
  })
  .strict()
  .openapi('Artifact');

export type Artifact = z.infer<typeof ArtifactSchema>;

export const ListArtifactsRequestQuerySchema = z
  .object({
    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(PAGE_LIMIT)
      .optional()
      .default(PAGE_LIMIT)
      .describe(`Page size. Defaults to ${String(PAGE_LIMIT)}`),
    page_token: z.string().optional().describe('Opaque token from a previous response `next_page_token`.'),
    name: z.string().trim().min(1).optional().describe('Case-insensitive substring match on artifact name.'),
  })
  .openapi('ListArtifactsRequestQuery');

export const ListArtifactsResponseSchema = z
  .object({
    data: z.array(ArtifactSchema),
    pagination: TokenPaginationSchema,
  })
  .openapi('ListArtifactsResponse');

export const ListSessionArtifactsResponseSchema = z
  .object({
    data: z.array(ArtifactSchema),
  })
  .openapi('ListSessionArtifactsResponse');

export const UpdateArtifactRequestSchema = z
  .object({
    name: ArtifactNameSchema.describe('New artifact name. Whitespace is collapsed and trimmed; must not be blank.'),
  })
  .strict()
  .openapi('UpdateArtifactRequest');

export const UpdateArtifactResponseSchema = z.object({ data: ArtifactSchema }).openapi('UpdateArtifactResponse');

export const GetArtifactResponseSchema = z.object({ data: ArtifactSchema }).openapi('GetArtifactResponse');

export const DeleteArtifactResponseSchema = z.object({}).openapi('DeleteArtifactResponse');

export const ListArtifactFilesRequestQuerySchema = z
  .object({
    path: z
      .string()
      // Leaves room for the root path within S3's 1024-byte key limit.
      .max(512)
      .refine(
        path => path === '' || isSafeRelativePath(path.replace(/\/$/, '')),
        'Must be a relative directory path without empty, "." or ".." segments.',
      )
      .optional()
      .describe('Directory to list, relative to the artifact files (e.g. `data/`). Defaults to the top level.'),
  })
  .openapi('ListArtifactFilesRequestQuery');

export const ArtifactFileSchema = z
  .object({
    path: z.string().describe('Path relative to the artifact files; directories end with `/`.'),
    is_dir: z.boolean(),
    signed_url: z.string().nullable().describe('Short-lived download URL; null for directories.'),
    size_bytes: z.number().int().nonnegative().nullable().describe('Size in bytes; null for directories.'),
    last_modified: z.iso.datetime().nullable().describe('Last modification time; null for directories.'),
  })
  .strict()
  .openapi('ArtifactFile');

export type ArtifactFile = z.infer<typeof ArtifactFileSchema>;

export const ListArtifactFilesResponseSchema = z
  .object({ data: z.array(ArtifactFileSchema) })
  .openapi('ListArtifactFilesResponse');
