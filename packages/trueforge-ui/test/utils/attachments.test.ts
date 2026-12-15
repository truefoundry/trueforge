import { describe, expect, it } from 'vitest';

import { dataUriToBlob } from '@/utils/attachments.js';

// jsdom's Blob has no `text()`, so read it the way the preview loader does.
function readBlobText(blob: Blob | undefined): Promise<string | undefined> {
  if (blob == null) return Promise.resolve(undefined);
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      resolve(typeof reader.result === 'string' ? reader.result : undefined);
    };
    reader.onerror = () => {
      reject(reader.error ?? new Error('Failed to read blob'));
    };
    reader.readAsText(blob);
  });
}

describe('dataUriToBlob', () => {
  it('decodes a base64 data URI into a blob', async () => {
    const data = `data:text/plain;base64,${Buffer.from('héllo').toString('base64')}`;

    expect(await readBlobText(dataUriToBlob(data))).toBe('héllo');
  });

  it.each(['plain text', 'data:text/plain;base64,***'])('returns undefined for %s', data => {
    expect(dataUriToBlob(data)).toBeUndefined();
  });
});
