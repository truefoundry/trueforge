import type { IObjectStore } from '@truefoundry/trueforge-core/core';
import { createHash } from 'node:crypto';
import { attachmentObjectKey } from '../../../src/attachments/attachmentPath';
import { prepareStoredAttachments } from '../../../src/attachments/prepareStoredAttachments';

function objectStore(input: {
  headObject?: IObjectStore['headObject'];
  presignPut?: IObjectStore['presignPut'];
}): IObjectStore {
  return {
    headObject: input.headObject ?? (() => Promise.resolve(undefined)),
    presignPut: input.presignPut ?? (() => Promise.resolve({ url: 'https://example.test/put', headers: {} })),
    presignGet: () => Promise.resolve({ url: 'https://example.test/get', object: undefined }),
    listObjects: () => Promise.resolve([]),
    deleteObjects: () => Promise.resolve(),
  };
}

function fileDataUri(size: number): string {
  return `data:application/octet-stream;base64,${Buffer.alloc(size, 1).toString('base64')}`;
}

describe('prepareStoredAttachments', () => {
  it('uploads every file when their total size is one byte over the threshold', async () => {
    const presignPut: IObjectStore['presignPut'] = jest.fn(() =>
      Promise.resolve({ url: 'https://example.test/put', headers: {} }),
    );
    const smallFilename = 'reports/Q4 final\\初稿.bin';
    const result = await prepareStoredAttachments({
      messages: [
        {
          type: 'user.message',
          content: [
            { type: 'file', name: smallFilename, data: fileDataUri(1) },
            { type: 'text', text: 'between files' },
            { type: 'file', name: 'large.bin', data: fileDataUri(102_400) },
          ],
        },
      ],
      objectStore: objectStore({ presignPut }),
      tenant_id: 'tenant-1',
      session_id: 'session-1',
      inline_max_bytes: 102_400,
    });

    expect(result?.[0]?.content).toEqual([
      expect.objectContaining({
        type: 'file',
        data_type: 'attachment_ref',
        attachment_id: expect.stringMatching(/^[0-9a-hjkmnp-tv-z]{26}$/),
        name: smallFilename,
        mime_type: 'application/octet-stream',
        size_bytes: 1,
      }),
      { type: 'text', text: 'between files' },
      expect.objectContaining({
        type: 'file',
        name: 'large.bin',
        mime_type: 'application/octet-stream',
        size_bytes: 102_400,
      }),
    ]);
    expect(presignPut).toHaveBeenCalledTimes(2);
    expect(presignPut).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        relative_path: expect.stringMatching(/^attachments\/tenant-1\/session-1\/[0-9a-hjkmnp-tv-z]{26}$/),
        size_bytes: 1,
        sha256_b64: createHash('sha256').update(Buffer.alloc(1, 1)).digest('base64'),
        file_content: expect.any(Uint8Array),
        content_type: 'application/octet-stream',
        name: smallFilename,
      }),
    );
  });

  it.each([
    ['unpadded base64', 'data:text/plain;base64,+/+/YQ'],
    ['line-wrapped base64', 'data:text/plain;base64,+/+/\nYQ=='],
    ['base64url', 'data:text/plain;base64,-_-_YQ=='],
    ['a charset parameter', 'data:text/plain;charset=utf-8;base64,+/+/YQ=='],
  ])('accepts %s inline and stored', async (_label, data) => {
    const presignPut: IObjectStore['presignPut'] = jest.fn(() =>
      Promise.resolve({ url: 'https://example.test/put', headers: {} }),
    );
    const input = {
      messages: [{ type: 'user.message' as const, content: [{ type: 'file' as const, name: 'notes.txt', data }] }],
      objectStore: objectStore({ presignPut }),
      tenant_id: 'tenant-1',
      session_id: 'session-1',
    };

    const inline = await prepareStoredAttachments({ ...input, inline_max_bytes: 4 });
    expect(inline?.[0]?.content).toEqual([
      { type: 'file', data_type: 'raw_bytes', name: 'notes.txt', data, mime_type: 'text/plain', size_bytes: 4 },
    ]);
    expect(presignPut).not.toHaveBeenCalled();

    await prepareStoredAttachments({ ...input, inline_max_bytes: 3 });
    expect(presignPut).toHaveBeenCalledWith(
      expect.objectContaining({
        size_bytes: 4,
        sha256_b64: createHash('sha256').update(Buffer.from('+/+/YQ==', 'base64')).digest('base64'),
        content_type: 'text/plain',
      }),
    );
  });

  it('reuses only metadata read through the session-scoped resolver', async () => {
    const headObject: IObjectStore['headObject'] = jest.fn(() =>
      Promise.resolve({
        size_bytes: 42,
        content_type: 'image/png',
        name: 'trusted.png',
      }),
    );

    const result = await prepareStoredAttachments({
      messages: [
        {
          type: 'user.message',
          content: [{ type: 'file', data_type: 'attachment_ref', attachment_id: 'attachment-1' }],
        },
      ],
      objectStore: objectStore({ headObject }),
      tenant_id: 'tenant-1',
      session_id: 'session-1',
      inline_max_bytes: 102_400,
    });

    expect(result?.[0]?.content).toEqual([
      {
        type: 'file',
        data_type: 'attachment_ref',
        attachment_id: 'attachment-1',
        name: 'trusted.png',
        mime_type: 'image/png',
        size_bytes: 42,
      },
    ]);
    expect(headObject).toHaveBeenCalledWith({
      relative_path: attachmentObjectKey({
        tenant_id: 'tenant-1',
        session_id: 'session-1',
        attachment_id: 'attachment-1',
      }),
    });
  });
});
