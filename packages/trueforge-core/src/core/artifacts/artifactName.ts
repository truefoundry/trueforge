import { z } from 'zod';
import { isSafeFileName } from '../util/fileName';

export const MAX_ARTIFACT_NAME_LENGTH = 50;

/** Checks the raw length, collapses whitespace (incl. newlines and line/paragraph separators) to one space and trims, then validates. */
export const ArtifactNameSchema = z
  .string()
  .min(1)
  .max(MAX_ARTIFACT_NAME_LENGTH)
  .transform(name => name.replace(/\s+/gu, ' ').trim())
  .refine(
    isSafeFileName,
    'Must not be blank, "." or "..", or contain control, bidi, or / \\ : * ? " < > | characters.',
  );
