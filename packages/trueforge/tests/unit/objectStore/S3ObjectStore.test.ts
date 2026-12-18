import {
  DeleteObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { ObjectStoreObjectTooLargeError } from '@truefoundry/trueforge-core/core';
import { S3ObjectStore } from '../../../src/objectStore/S3ObjectStore';

const SHA256_B64 = 'jNu2+qtXI4r4KfDiYJuqkhR0bqxH82xwinR2S54qVEM=';
const HELLO_SHA256_B64 = 'LPJNul+wow4m6DsqxbninhsWHlwfp0JecwQzYpOLmCQ=';
const LAST_MODIFIED = new Date('2026-01-01T00:00:00.000Z');
const OBJECT = { relative_path: 'artifacts/t1/a1/p1/index.html', size_bytes: 307, sha256_b64: SHA256_B64 };

function createStore(prefix = 'trueforge') {
  const client = new S3Client({
    region: 'us-east-1',
    credentials: { accessKeyId: 'AKIAFAKE', secretAccessKey: 'fake' },
  });
  const store = new S3ObjectStore({ client, bucket: 'bucket', prefix, presignTtlSeconds: 300 });
  return { client, store };
}

describe('S3ObjectStore', () => {
  it('puts a write-once object with an adapter-computed checksum', async () => {
    const { client, store } = createStore();
    const send = jest.spyOn(client, 'send').mockImplementation(() => Promise.resolve({ $metadata: {} }));
    const body = new TextEncoder().encode('hello');

    await store.putObject({
      relative_path: 'attachments/t1/s1/a1',
      body,
      content_type: 'text/plain',
      metadata: { attachment_id: 'a1' },
    });

    const command = send.mock.calls[0]?.[0];
    expect(command).toBeInstanceOf(PutObjectCommand);
    expect(command?.input).toEqual({
      Bucket: 'bucket',
      Key: 'trueforge/attachments/t1/s1/a1',
      Body: body,
      ContentLength: 5,
      ContentType: 'text/plain',
      ChecksumSHA256: HELLO_SHA256_B64,
      IfNoneMatch: '*',
      Metadata: { attachment_id: 'a1' },
    });
  });

  it('heads object metadata', async () => {
    const { client, store } = createStore();
    const send = jest.spyOn(client, 'send').mockImplementation(() =>
      Promise.resolve({
        $metadata: {},
        ContentLength: 5,
        ContentType: 'text/plain',
        Metadata: { attachment_id: 'a1' },
      }),
    );

    await expect(store.headObject({ relative_path: 'attachments/t1/s1/a1' })).resolves.toEqual({
      size_bytes: 5,
      content_type: 'text/plain',
      metadata: { attachment_id: 'a1' },
    });
    expect(send.mock.calls[0]?.[0]).toBeInstanceOf(HeadObjectCommand);
  });

  it('returns undefined when head or get cannot find the object', async () => {
    const { client, store } = createStore();
    jest
      .spyOn(client, 'send')
      .mockImplementationOnce(() =>
        Promise.reject(Object.assign(new Error('missing'), { $metadata: { httpStatusCode: 404 } })),
      )
      .mockImplementationOnce(() => Promise.reject(Object.assign(new Error('missing'), { name: 'NoSuchKey' })));

    await expect(store.headObject({ relative_path: 'missing' })).resolves.toBeUndefined();
    await expect(store.getObject({ relative_path: 'missing', max_bytes: 10 })).resolves.toBeUndefined();
  });

  it('gets an object within the byte limit', async () => {
    const { client, store } = createStore();
    const body = new TextEncoder().encode('hello');
    const transformToByteArray = jest.fn(() => Promise.resolve(body));
    const send = jest.spyOn(client, 'send').mockImplementation(() =>
      Promise.resolve({
        $metadata: {},
        ContentLength: 5,
        ContentType: 'text/plain',
        Metadata: { attachment_id: 'a1' },
        Body: { transformToByteArray },
      }),
    );

    await expect(store.getObject({ relative_path: 'attachments/t1/s1/a1', max_bytes: 5 })).resolves.toEqual({
      body,
      size_bytes: 5,
      content_type: 'text/plain',
      metadata: { attachment_id: 'a1' },
    });
    expect(send.mock.calls[0]?.[0]).toBeInstanceOf(GetObjectCommand);
  });

  it('rejects an oversized object before reading its body', async () => {
    const { client, store } = createStore();
    const transformToByteArray = jest.fn(() => Promise.resolve(new Uint8Array()));
    jest.spyOn(client, 'send').mockImplementation(() =>
      Promise.resolve({
        $metadata: {},
        ContentLength: 11,
        Body: { transformToByteArray },
      }),
    );

    await expect(store.getObject({ relative_path: 'attachments/t1/s1/a1', max_bytes: 10 })).rejects.toEqual(
      new ObjectStoreObjectTooLargeError({ size_bytes: 11, max_bytes: 10 }),
    );
    expect(transformToByteArray).not.toHaveBeenCalled();
  });

  it('deletes one object', async () => {
    const { client, store } = createStore();
    const send = jest.spyOn(client, 'send').mockImplementation(() => Promise.resolve({ $metadata: {} }));

    await store.deleteObject({ relative_path: 'attachments/t1/s1/a1' });

    const command = send.mock.calls[0]?.[0];
    expect(command).toBeInstanceOf(DeleteObjectCommand);
    expect(command?.input).toEqual({ Bucket: 'bucket', Key: 'trueforge/attachments/t1/s1/a1' });
  });

  it('presigns a PUT bound to size and checksum headers', async () => {
    const { store } = createStore();

    const request = await store.presignPut(OBJECT);

    const url = new URL(request.url);
    expect(url.pathname).toBe('/trueforge/artifacts/t1/a1/p1/index.html');
    expect(url.searchParams.get('X-Amz-SignedHeaders')).toBe('content-length;host;x-amz-checksum-sha256');
    expect(url.searchParams.get('X-Amz-Expires')).toBe('300');
    expect(request.headers).toEqual({ 'content-length': '307', 'x-amz-checksum-sha256': SHA256_B64 });
  });

  it('presigns a GET under the store prefix', async () => {
    const { store } = createStore();

    const url = new URL(await store.presignGet({ relative_path: OBJECT.relative_path }));
    expect(url.pathname).toBe('/trueforge/artifacts/t1/a1/p1/index.html');
    expect(url.searchParams.get('X-Amz-SignedHeaders')).toBe('host');
    expect(url.searchParams.get('X-Amz-Expires')).toBe('300');
  });

  it('uses the path as-is when the prefix is empty', async () => {
    const { client, store } = createStore('');
    const send = jest.spyOn(client, 'send').mockImplementation(() =>
      Promise.resolve({
        $metadata: {},
        Contents: [{ Key: 'artifacts/t1/a1/p1/index.html', Size: 307, LastModified: LAST_MODIFIED }],
      }),
    );

    const url = new URL((await store.presignPut(OBJECT)).url);
    await expect(store.listObjects({ prefix: 'artifacts/t1/a1/p1/', single_level: false })).resolves.toEqual([
      {
        is_dir: false,
        relative_path: 'artifacts/t1/a1/p1/index.html',
        size_bytes: 307,
        last_modified: LAST_MODIFIED.toISOString(),
      },
    ]);

    expect(url.pathname).toBe('/artifacts/t1/a1/p1/index.html');
    expect(send.mock.calls[0]?.[0]?.input).toMatchObject({ Prefix: 'artifacts/t1/a1/p1/' });
  });

  it('lists objects under the prefix across pages, relative to the store prefix', async () => {
    const { client, store } = createStore();
    const send = jest
      .spyOn(client, 'send')
      .mockImplementationOnce(() =>
        Promise.resolve({
          $metadata: {},
          IsTruncated: true,
          NextContinuationToken: 'next',
          Contents: [{ Key: 'trueforge/artifacts/t1/a1/p1/index.html', Size: 307, LastModified: LAST_MODIFIED }],
        }),
      )
      .mockImplementationOnce(() =>
        Promise.resolve({
          $metadata: {},
          IsTruncated: false,
          Contents: [{ Key: 'trueforge/artifacts/t1/a1/p1/img/chart.png', Size: 3, LastModified: LAST_MODIFIED }],
        }),
      );

    const listed = await store.listObjects({ prefix: 'artifacts/t1/a1/p1/', single_level: false });
    expect(listed).toHaveLength(2);
    expect(listed).toEqual(
      expect.arrayContaining([
        {
          is_dir: false,
          relative_path: 'artifacts/t1/a1/p1/index.html',
          size_bytes: 307,
          last_modified: LAST_MODIFIED.toISOString(),
        },
        {
          is_dir: false,
          relative_path: 'artifacts/t1/a1/p1/img/chart.png',
          size_bytes: 3,
          last_modified: LAST_MODIFIED.toISOString(),
        },
      ]),
    );
    const [first, second] = send.mock.calls.map(([command]) => command);
    expect(first).toBeInstanceOf(ListObjectsV2Command);
    expect(first?.input).toEqual({ Bucket: 'bucket', Prefix: 'trueforge/artifacts/t1/a1/p1/' });
    expect(second?.input).toEqual({
      Bucket: 'bucket',
      Prefix: 'trueforge/artifacts/t1/a1/p1/',
      ContinuationToken: 'next',
    });
  });

  it('lists one directory level across pages', async () => {
    const { client, store } = createStore();
    const send = jest
      .spyOn(client, 'send')
      .mockImplementationOnce(() =>
        Promise.resolve({
          $metadata: {},
          IsTruncated: true,
          NextContinuationToken: 'next',
          Contents: [{ Key: 'trueforge/artifacts/t1/a1/p1/index.html', Size: 307, LastModified: LAST_MODIFIED }],
          CommonPrefixes: [{ Prefix: 'trueforge/artifacts/t1/a1/p1/data/' }],
        }),
      )
      .mockImplementationOnce(() =>
        Promise.resolve({
          $metadata: {},
          IsTruncated: false,
          CommonPrefixes: [{ Prefix: 'trueforge/artifacts/t1/a1/p1/img/' }],
        }),
      );

    const listed = await store.listObjects({ prefix: 'artifacts/t1/a1/p1/', single_level: true });
    expect(listed).toHaveLength(3);
    expect(listed).toEqual(
      expect.arrayContaining([
        { is_dir: true, relative_path: 'artifacts/t1/a1/p1/data/', size_bytes: null, last_modified: null },
        { is_dir: true, relative_path: 'artifacts/t1/a1/p1/img/', size_bytes: null, last_modified: null },
        {
          is_dir: false,
          relative_path: 'artifacts/t1/a1/p1/index.html',
          size_bytes: 307,
          last_modified: LAST_MODIFIED.toISOString(),
        },
      ]),
    );
    expect(send.mock.calls.map(([command]) => command.input)).toEqual([
      { Bucket: 'bucket', Prefix: 'trueforge/artifacts/t1/a1/p1/', Delimiter: '/' },
      { Bucket: 'bucket', Prefix: 'trueforge/artifacts/t1/a1/p1/', Delimiter: '/', ContinuationToken: 'next' },
    ]);
  });

  it('deletes every object under the prefix in batches of 1000', async () => {
    const { client, store } = createStore();
    const keys = Array.from({ length: 1001 }, (_, i) => `trueforge/artifacts/t1/a1/p${String(i)}/index.html`);
    const send = jest
      .spyOn(client, 'send')
      .mockImplementationOnce(() =>
        Promise.resolve({
          $metadata: {},
          Contents: keys.map(Key => ({ Key, Size: 1, LastModified: LAST_MODIFIED })),
        }),
      )
      .mockImplementation(() => Promise.resolve({ $metadata: {} }));

    await store.deleteObjects({ prefix: 'artifacts/t1/a1/' });

    const [list, ...deletes] = send.mock.calls.map(([command]) => command);
    expect(list?.input).toEqual({ Bucket: 'bucket', Prefix: 'trueforge/artifacts/t1/a1/' });
    const deleteCommands = deletes.filter(command => command instanceof DeleteObjectsCommand);
    expect(deletes).toHaveLength(2);
    expect(deleteCommands).toHaveLength(2);
    expect(deleteCommands.flatMap(command => (command.input.Delete?.Objects ?? []).map(({ Key }) => Key))).toEqual(
      keys,
    );
  });

  it('throws when S3 reports per-key delete errors', async () => {
    const { client, store } = createStore();
    jest
      .spyOn(client, 'send')
      .mockImplementationOnce(() =>
        Promise.resolve({
          $metadata: {},
          Contents: [{ Key: 'trueforge/artifacts/t1/a1/p1/index.html', Size: 1, LastModified: LAST_MODIFIED }],
        }),
      )
      .mockImplementationOnce(() =>
        Promise.resolve({ $metadata: {}, Errors: [{ Key: 'x', Code: 'AccessDenied', Message: 'Access Denied' }] }),
      );

    await expect(store.deleteObjects({ prefix: 'artifacts/t1/a1/' })).rejects.toThrow('Access Denied');
  });

  it('sends no delete when nothing is stored under the prefix', async () => {
    const { client, store } = createStore();
    const send = jest.spyOn(client, 'send').mockImplementation(() => Promise.resolve({ $metadata: {}, KeyCount: 0 }));

    await store.deleteObjects({ prefix: 'artifacts/t1/a1/' });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('lists nothing when no object was uploaded', async () => {
    const { client, store } = createStore();
    jest.spyOn(client, 'send').mockImplementation(() => Promise.resolve({ $metadata: {}, KeyCount: 0 }));

    await expect(store.listObjects({ prefix: 'artifacts/t1/a1/p1/', single_level: false })).resolves.toEqual([]);
  });
});
