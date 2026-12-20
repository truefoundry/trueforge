import { SessionAttachmentResolver } from '../../../src/core/attachments/SessionAttachmentResolver';

describe('SessionAttachmentResolver', () => {
  const metadata = { size_bytes: 5, content_type: 'text/plain', metadata: { attachment_id: 'a1' } };

  it('scopes metadata, content, and download URLs to its tenant and session', async () => {
    const body = new TextEncoder().encode('hello');
    const headObject = jest.fn(() => Promise.resolve(metadata));
    const getObject = jest.fn(() => Promise.resolve({ ...metadata, body }));
    const presignGet = jest.fn(() => Promise.resolve('https://objects.test/download'));
    const resolver = new SessionAttachmentResolver({
      objectStore: { headObject, getObject, presignGet },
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
    expect(getObject).toHaveBeenCalledWith({ relative_path: 'attachments/t1/s1/a1', max_bytes: 10 });
    expect(presignGet).toHaveBeenCalledWith({ relative_path: 'attachments/t1/s1/a1' });
  });

  it('rejects an unsafe attachment id before accessing the store', () => {
    const headObject = jest.fn(() => Promise.resolve(undefined));
    const resolver = new SessionAttachmentResolver({
      objectStore: {
        headObject,
        getObject: () => Promise.resolve(undefined),
        presignGet: () => Promise.resolve('https://objects.test/download'),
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
