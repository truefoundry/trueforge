import { z } from '@hono/zod-openapi';
import { SubjectSchema, TokenPaginationSchema } from '@truefoundry/trueforge-core/agent-session';
import { ArtifactNameSchema } from '@truefoundry/trueforge-core/core';
import { PAGE_LIMIT } from './common';

export const ArtifactSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    created_by_subject: SubjectSchema,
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
      .refine(
        path =>
          !path.startsWith('/') &&
          !path.includes('\\') &&
          path
            .split('/')
            .every(
              (segment, i, all) => segment !== '.' && segment !== '..' && (segment !== '' || i === all.length - 1),
            ),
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

/** `artifact_version.files_metadata` jsonb only — not on wire responses. */
export const ArtifactFilesMetadataSchema = z
  .object({
    entry_point: z.string().describe('Default file to render, relative to the version files.'),
    total_bytes: z.number().int().nonnegative(),
    root_path: z.string().describe('Storage location of the files; key prefix in case of S3.'),
  })
  .strict();

export type ArtifactFilesMetadata = z.infer<typeof ArtifactFilesMetadataSchema>;
