import { SessionAttachmentResolver } from '../../../src/core/attachments/SessionAttachmentResolver';

describe('SessionAttachmentResolver', () => {
  const metadata = { size_bytes: 5, content_type: 'text/plain', metadata: { attachment_id: 'a1' } };

  it('scopes metadata, content, and download URLs to its tenant and session', async () => {
    const body = new TextEncoder().encode('hello');
    const headObject = jest.fn(() => Promise.resolve(metadata));
    const presignGet = jest.fn(({ download }: { download?: boolean | undefined }) =>
      Promise.resolve({
        url: 'https://objects.test/download',
        object: download === true ? { ...metadata, body } : undefined,
      }),
    );
    const resolver = new SessionAttachmentResolver({
      objectStore: { headObject, presignGet },
      tenant_id: 't1',
      session_id: 's1',
    });

    await expect(resolver.getMetadata({ attachment_id: 'a1' })).resolves.toEqual(metadata);
    await expect(resolver.getObject({ attachment_id: 'a1', max_bytes: 10 })).resolves.toEqual({
      ...metadata,
      body,
    });
    await expect(resolver.getDownloadUrl({ attachment_id: 'a1' })).resolves.toBe('https://objects.test/download');

    expect(headObject).toHaveBeenCalledWith({ relative_path: 'attachments/t1/s1/a1' });
    expect(presignGet.mock.calls).toEqual([
      [{ relative_path: 'attachments/t1/s1/a1', download: true, max_bytes: 10 }],
      [{ relative_path: 'attachments/t1/s1/a1' }],
    ]);
  });

  it('rejects an unsafe attachment id before accessing the store', () => {
    const headObject = jest.fn(() => Promise.resolve(undefined));
    const resolver = new SessionAttachmentResolver({
      objectStore: {
        headObject,
        presignGet: () => Promise.resolve({ url: 'https://objects.test/download', object: undefined }),
      },
      tenant_id: 't1',
      session_id: 's1',
    });

    expect(() => resolver.getMetadata({ attachment_id: '../a1' })).toThrow(
      'attachment_id is not a safe object-key segment',
    );
    expect(headObject).not.toHaveBeenCalled();
  });
});
