import { z } from '@hono/zod-openapi';
import { SubjectSchema, TokenPaginationSchema } from '@truefoundry/trueforge-core/agent-session';
import { ArtifactNameSchema, isSafeRelativePath } from '@truefoundry/trueforge-core/core';
import { PAGE_LIMIT } from './common';

export const UpdatedArtifactSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    created_by_subject: SubjectSchema,
    created_at: z.iso.datetime(),
    updated_at: z.iso.datetime(),
  })
  .strict()
  .openapi('UpdatedArtifact');

export type UpdatedArtifact = z.infer<typeof UpdatedArtifactSchema>;

export const ArtifactSchema = z
  .object({
    ...UpdatedArtifactSchema.shape,
    is_dir: z.boolean().describe('True when the latest version is a directory rather than a single file.'),
    total_bytes: z
      .number()
      .int()
      .nonnegative()
      .nullable()
      .describe("Total size in bytes of the latest version's files. Null until the first version is pushed."),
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

export const UpdateArtifactResponseSchema = z.object({ data: UpdatedArtifactSchema }).openapi('UpdateArtifactResponse');

export const ArtifactDetailSchema = z
  .object({
    ...ArtifactSchema.shape,
    entry_point: z
      .string()
      .nullable()
      .describe('File to render first, relative to the artifact files. Null until the first version is pushed.'),
  })
  .strict()
  .openapi('ArtifactDetail');

export const GetArtifactResponseSchema = z.object({ data: ArtifactDetailSchema }).openapi('GetArtifactResponse');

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
    s3_url: z.string().nullable().describe('Short-lived download URL; null for directories.'),
    file_size: z.number().int().nonnegative().nullable().describe('Size in bytes; null for directories.'),
  })
  .strict()
  .openapi('ArtifactFile');

export type ArtifactFile = z.infer<typeof ArtifactFileSchema>;

export const ListArtifactFilesResponseSchema = z
  .object({ data: z.array(ArtifactFileSchema) })
  .openapi('ListArtifactFilesResponse');
