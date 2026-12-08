import { describe, expect, it } from 'vitest';

import {
  ARTIFACT_ATTACHMENT_MIME_TYPE,
  artifactPartToAttachment,
  createArtifactAttachment,
  isArtifactAttachment,
  parseArtifactAttachment,
} from '../src/artifactAttachment.js';

describe('artifactAttachment', () => {
  it('creates a CreateAttachment that encodes the artifact id', () => {
    expect(createArtifactAttachment({ artifactId: 'art-1', name: 'Q3 report' })).toEqual({
      type: 'file',
      name: 'Q3 report',
      contentType: ARTIFACT_ATTACHMENT_MIME_TYPE,
      content: [
        {
          type: 'file',
          mimeType: ARTIFACT_ATTACHMENT_MIME_TYPE,
          filename: 'Q3 report',
          data: 'art-1',
        },
      ],
    });
  });

  it('detects and parses artifact attachments', () => {
    const attachment = artifactPartToAttachment({ artifactId: 'art-2', name: 'Deck' }, 'att-1');
    expect(isArtifactAttachment(attachment)).toBe(true);
    expect(parseArtifactAttachment(attachment)).toEqual({ artifactId: 'art-2', name: 'Deck' });
  });

  it('ignores ordinary file attachments', () => {
    const attachment = {
      name: 'doc.pdf',
      contentType: 'application/pdf',
      content: [{ type: 'file' as const, mimeType: 'application/pdf', data: 'AAAA', filename: 'doc.pdf' }],
    };
    expect(isArtifactAttachment(attachment)).toBe(false);
    expect(parseArtifactAttachment(attachment)).toBeUndefined();
  });
});
