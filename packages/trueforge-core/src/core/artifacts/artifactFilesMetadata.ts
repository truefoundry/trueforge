import { z } from 'zod';

/** Where an artifact version's files live and which one to open first. */
export const ArtifactFilesMetadataSchema = z
  .object({
    entry_point: z.string().describe('Default file to render, relative to the version files.'),
    total_bytes: z.number().int().nonnegative(),
    root_path: z.string().describe('Storage location of the files; key prefix in case of S3.'),
    is_dir: z.boolean().optional().describe('True when the version is a directory; missing means false.'),
  })
  .strict();

export type ArtifactFilesMetadata = z.infer<typeof ArtifactFilesMetadataSchema>;
