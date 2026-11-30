import { z } from 'zod';

export const MAX_ARTIFACT_NAME_LENGTH = 50;

/** Excludes control characters, bidi embeddings/overrides/isolates, and characters disallowed in file names. */
// eslint-disable-next-line no-control-regex -- rejecting control characters is the intent
const ARTIFACT_NAME_PATTERN = /^[^\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069/\\:*?"<>|]*$/;

/** Validates the raw name, then collapses whitespace (incl. line/paragraph separators) to one space and trims. */
export const ArtifactNameSchema = z
  .string()
  .min(1)
  .max(MAX_ARTIFACT_NAME_LENGTH)
  .regex(ARTIFACT_NAME_PATTERN, 'Must not contain control, bidi, or / \\ : * ? " < > | characters.')
  .transform(name => name.replace(/\s+/gu, ' ').trim())
  .refine(name => name.length > 0, 'Must not be blank.');
