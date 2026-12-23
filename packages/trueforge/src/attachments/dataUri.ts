import { InvalidFileInputError } from '@truefoundry/trueforge-core/core';

interface DecodedDataUri {
  body: Uint8Array;
  mime_type: string;
}

/** Decodes the canonical data URI shape accepted for user file content. */
export function decodeFileDataUri(dataUri: string): DecodedDataUri {
  const match = /^data:([^;,\s]+);base64,([A-Za-z0-9+/]+={0,2})$/.exec(dataUri);
  if (match === null) {
    throw new InvalidFileInputError('File data must be a non-empty base64 data URI with a MIME type');
  }
  const mimeType = match[1];
  const payload = match[2];
  if (mimeType === undefined || payload === undefined || payload.length % 4 !== 0) {
    throw new InvalidFileInputError('File data URI contains invalid base64');
  }
  const body = Buffer.from(payload, 'base64');
  if (body.byteLength === 0 || body.toString('base64') !== payload) {
    throw new InvalidFileInputError('File data URI contains invalid base64');
  }
  return { body, mime_type: mimeType };
}
