import { describe, expect, it } from 'vitest';

import {
  ARTIFACT_ATTACHMENT_MIME_TYPE,
  ARTIFACT_FILE_ATTACHMENT_TYPE_PREFIX,
  ARTIFACT_FOLDER_ATTACHMENT_TYPE,
  artifactAttachmentType,
  artifactPartToAttachment,
  createArtifactAttachment,
  isArtifactAttachment,
  parseArtifactAttachment,
  parseArtifactAttachmentType,
} from '../src/artifactAttachment.js';

describe('artifactAttachment', () => {
  it('creates a CreateAttachment that encodes the artifact id and icon metadata', () => {
    expect(
      createArtifactAttachment({
        artifactId: 'art-1',
        name: 'Q3 report',
        entryPoint: 'report.pdf',
      }),
    ).toEqual({
      type: `${ARTIFACT_FILE_ATTACHMENT_TYPE_PREFIX}report.pdf`,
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

    expect(
      createArtifactAttachment({ artifactId: 'art-2', name: 'Site', isDir: true, entryPoint: 'index.html' }),
    ).toEqual({
      type: ARTIFACT_FOLDER_ATTACHMENT_TYPE,
      name: 'Site',
      contentType: ARTIFACT_ATTACHMENT_MIME_TYPE,
      content: [
        {
          type: 'file',
          mimeType: ARTIFACT_ATTACHMENT_MIME_TYPE,
          filename: 'Site',
          data: 'art-2',
        },
      ],
    });
  });

  it('detects and parses artifact attachments', () => {
    const attachment = artifactPartToAttachment({ artifactId: 'art-2', name: 'Deck' }, 'att-1');
    expect(isArtifactAttachment(attachment)).toBe(true);
    expect(parseArtifactAttachment(attachment)).toEqual({
      artifactId: 'art-2',
      name: 'Deck',
      isDir: false,
      entryPoint: undefined,
    });
  });

  it('parses folder and entry-point type encodings', () => {
    expect(artifactAttachmentType({ isDir: true })).toBe(ARTIFACT_FOLDER_ATTACHMENT_TYPE);
    expect(parseArtifactAttachmentType(ARTIFACT_FOLDER_ATTACHMENT_TYPE)).toEqual({
      isDir: true,
      entryPoint: undefined,
    });
    expect(parseArtifactAttachmentType(`${ARTIFACT_FILE_ATTACHMENT_TYPE_PREFIX}notes.pdf`)).toEqual({
      isDir: false,
      entryPoint: 'notes.pdf',
    });
    expect(parseArtifactAttachmentType('file')).toEqual({ isDir: false, entryPoint: undefined });

    const staged = createArtifactAttachment({
      artifactId: 'art-3',
      name: 'Dummy PDF',
      entryPoint: 'dummy.pdf',
    });
    expect(parseArtifactAttachment(staged)).toEqual({
      artifactId: 'art-3',
      name: 'Dummy PDF',
      isDir: false,
      entryPoint: 'dummy.pdf',
    });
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
