import { type ObjectStoreObject, ObjectStoreObjectTooLargeError } from '../../../src/core/artifacts/ArtifactsProvider';
import { AttachmentContentCache } from '../../../src/core/attachments/AttachmentContentCache';

function storedObject(content: string): ObjectStoreObject {
  const body = new TextEncoder().encode(content);
  return {
    body,
    size_bytes: body.byteLength,
    content_type: 'text/plain',
    metadata: {},
  };
}

describe('AttachmentContentCache', () => {
  it('loads concurrent requests for one attachment once', async () => {
    const object = storedObject('hello');
    const getObject = jest.fn(() => Promise.resolve(object));
    const cache = new AttachmentContentCache({ resolver: { getObject }, max_bytes: 10 });

    await expect(
      Promise.all([
        cache.getObject({ attachment_id: 'a1' }),
        cache.getObject({ attachment_id: 'a1' }),
        cache.getObject({ attachment_id: 'a1' }),
      ]),
    ).resolves.toEqual([object, object, object]);
    expect(getObject).toHaveBeenCalledTimes(1);
    expect(getObject).toHaveBeenCalledWith({ attachment_id: 'a1', max_bytes: 10 });
  });

  it('bounds concurrent first reads by the aggregate remaining budget', async () => {
    const objects = new Map([
      ['a1', storedObject('abc')],
      ['a2', storedObject('def')],
    ]);
    const getObject = jest.fn(({ attachment_id, max_bytes }: { attachment_id: string; max_bytes: number }) => {
      const object = objects.get(attachment_id);
      if (object !== undefined && object.body.byteLength > max_bytes) {
        return Promise.reject(new ObjectStoreObjectTooLargeError({ size_bytes: object.body.byteLength, max_bytes }));
      }
      return Promise.resolve(object);
    });
    const cache = new AttachmentContentCache({ resolver: { getObject }, max_bytes: 5 });

    const results = await Promise.allSettled([
      cache.getObject({ attachment_id: 'a1' }),
      cache.getObject({ attachment_id: 'a2' }),
    ]);

    expect(results).toEqual([
      { status: 'fulfilled', value: objects.get('a1') },
      {
        status: 'rejected',
        reason: new ObjectStoreObjectTooLargeError({ size_bytes: 3, max_bytes: 2 }),
      },
    ]);
    expect(getObject).toHaveBeenNthCalledWith(1, { attachment_id: 'a1', max_bytes: 5 });
    expect(getObject).toHaveBeenNthCalledWith(2, { attachment_id: 'a2', max_bytes: 2 });
  });

  it('caches a missing attachment without consuming the budget', async () => {
    const getObject = jest.fn(() => Promise.resolve(undefined));
    const cache = new AttachmentContentCache({ resolver: { getObject }, max_bytes: 5 });

    await expect(cache.getObject({ attachment_id: 'missing' })).resolves.toBeUndefined();
    await expect(cache.getObject({ attachment_id: 'missing' })).resolves.toBeUndefined();

    expect(getObject).toHaveBeenCalledTimes(1);
    expect(getObject).toHaveBeenCalledWith({ attachment_id: 'missing', max_bytes: 5 });
  });

  it.each([-1, 1.5, Number.MAX_SAFE_INTEGER + 1])('rejects invalid byte budget %s', max_bytes => {
    expect(
      () =>
        new AttachmentContentCache({
          resolver: { getObject: () => Promise.resolve(undefined) },
          max_bytes,
        }),
    ).toThrow('max_bytes must be a non-negative safe integer');
  });
});
