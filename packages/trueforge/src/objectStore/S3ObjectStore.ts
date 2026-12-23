import {
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import {
  type IObjectStore,
  OBJECT_STORE_ERROR,
  type ObjectStoreEntry,
  type ObjectStoreGetInput,
  type ObjectStoreObjectMetadata,
  ObjectStoreObjectTooLargeError,
  type ObjectStorePutInput,
} from '@truefoundry/trueforge-core/core';
import type { S3Config } from '../config';

const DELETE_OBJECTS_MAX_KEYS = 1000;

function isNotFound(error: unknown): boolean {
  if (!(error instanceof Object)) {
    return false;
  }
  const name: unknown = Reflect.get(error, 'name');
  if (name === 'NotFound' || name === 'NoSuchKey') {
    return true;
  }
  const metadata: unknown = Reflect.get(error, '$metadata');
  return metadata instanceof Object && Reflect.get(metadata, 'httpStatusCode') === 404;
}

/** Must see the raw S3 error, so apply it before `labelS3Error`. */
async function undefinedIfNotFound<T>(call: Promise<T>): Promise<T | undefined> {
  try {
    return await call;
  } catch (error) {
    if (isNotFound(error)) {
      return undefined;
    }
    throw error;
  }
}

function objectMetadata(input: {
  ContentLength?: number | undefined;
  ContentType?: string | undefined;
  Metadata?: Record<string, string> | undefined;
}): ObjectStoreObjectMetadata {
  if (input.ContentLength === undefined) {
    throw new Error(`${OBJECT_STORE_ERROR}: response did not include content length`);
  }
  return {
    size_bytes: input.ContentLength,
    content_type: input.ContentType,
    metadata: input.Metadata ?? {},
  };
}

async function labelS3Error<T>(call: Promise<T>): Promise<T> {
  try {
    return await call;
  } catch (error) {
    const reason = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
    throw new Error(`${OBJECT_STORE_ERROR}: ${reason}`, { cause: error });
  }
}

export class S3ObjectStore implements IObjectStore {
  readonly #client: S3Client;
  readonly #bucket: string;
  readonly #prefix: string;
  readonly #presignTtlSeconds: number;

  constructor(input: { client: S3Client; bucket: string; prefix: string; presignTtlSeconds: number }) {
    this.#client = input.client;
    this.#bucket = input.bucket;
    this.#prefix = input.prefix;
    this.#presignTtlSeconds = input.presignTtlSeconds;
  }

  async headObject({ relative_path }: { relative_path: string }) {
    const response = await labelS3Error(
      undefinedIfNotFound(
        this.#client.send(new HeadObjectCommand({ Bucket: this.#bucket, Key: this.#key(relative_path) })),
      ),
    );
    return response === undefined ? undefined : objectMetadata(response);
  }

  async #download({ relative_path, max_bytes }: { relative_path: string; max_bytes: number }) {
    if (!Number.isSafeInteger(max_bytes) || max_bytes < 0) {
      throw new RangeError('max_bytes must be a non-negative safe integer');
    }
    const response = await labelS3Error(
      undefinedIfNotFound(
        this.#client.send(new GetObjectCommand({ Bucket: this.#bucket, Key: this.#key(relative_path) })),
      ),
    );
    if (response === undefined) {
      return undefined;
    }
    const metadata = objectMetadata(response);
    if (response.Body === undefined) {
      throw new Error(`${OBJECT_STORE_ERROR}: response did not include a body`);
    }
    const body = await labelS3Error(response.Body.transformToByteArray());
    if (body.byteLength > max_bytes) {
      throw new ObjectStoreObjectTooLargeError({ size_bytes: body.byteLength, max_bytes });
    }
    return { ...metadata, body };
  }

  async presignPut({
    relative_path,
    size_bytes,
    sha256_b64,
    file_content,
    content_type,
    metadata,
  }: ObjectStorePutInput) {
    const input = {
      Bucket: this.#bucket,
      Key: this.#key(relative_path),
      ContentLength: size_bytes,
      ChecksumSHA256: sha256_b64,
    };
    if (file_content) {
      await labelS3Error(
        this.#client.send(
          new PutObjectCommand({
            ...input,
            Body: file_content,
            ContentType: content_type,
            Metadata: metadata,
            IfNoneMatch: '*',
          }),
        ),
      );
    }
    const command = new PutObjectCommand(input);
    // Keeps the checksum a signed header, so S3 rejects a body that does not match it.
    const url = await labelS3Error(
      getSignedUrl(this.#client, command, {
        expiresIn: this.#presignTtlSeconds,
        signableHeaders: new Set(['content-length']),
        unhoistableHeaders: new Set(['x-amz-checksum-sha256']),
      }),
    );
    return { url, headers: { 'content-length': String(size_bytes), 'x-amz-checksum-sha256': sha256_b64 } };
  }

  async presignGet(input: ObjectStoreGetInput) {
    const object = input.download === true ? await this.#download(input) : undefined;
    const command = new GetObjectCommand({ Bucket: this.#bucket, Key: this.#key(input.relative_path) });
    const url = await labelS3Error(getSignedUrl(this.#client, command, { expiresIn: this.#presignTtlSeconds }));
    return { url, object };
  }

  async listObjects({ prefix, single_level }: { prefix: string; single_level: boolean }) {
    const dirs: ObjectStoreEntry[] = [];
    const files: ObjectStoreEntry[] = [];
    const rootLength = this.#key('').length;
    let continuationToken: string | undefined;
    do {
      const page = await labelS3Error(
        this.#client.send(
          new ListObjectsV2Command({
            Bucket: this.#bucket,
            Prefix: this.#key(prefix),
            ...(single_level ? { Delimiter: '/' } : {}),
            ...(continuationToken !== undefined ? { ContinuationToken: continuationToken } : {}),
          }),
        ),
      );
      for (const object of page.Contents ?? []) {
        if (object.Key !== undefined && object.Size !== undefined && object.LastModified !== undefined) {
          files.push({
            is_dir: false,
            relative_path: object.Key.slice(rootLength),
            size_bytes: object.Size,
            last_modified: object.LastModified.toISOString(),
          });
        }
      }
      for (const { Prefix } of page.CommonPrefixes ?? []) {
        if (Prefix !== undefined) {
          dirs.push({ is_dir: true, relative_path: Prefix.slice(rootLength), size_bytes: null, last_modified: null });
        }
      }
      continuationToken = page.IsTruncated === true ? page.NextContinuationToken : undefined;
    } while (continuationToken !== undefined);
    return [...files, ...dirs];
  }

  async deleteObjects({ prefix }: { prefix: string }) {
    const keys = (await this.listObjects({ prefix, single_level: false })).map(file => this.#key(file.relative_path));
    for (let start = 0; start < keys.length; start += DELETE_OBJECTS_MAX_KEYS) {
      const { Errors = [] } = await labelS3Error(
        this.#client.send(
          new DeleteObjectsCommand({
            Bucket: this.#bucket,
            Delete: { Objects: keys.slice(start, start + DELETE_OBJECTS_MAX_KEYS).map(Key => ({ Key })), Quiet: true },
          }),
        ),
      );
      // S3 reports per-key failures in a successful response.
      if (Errors.length > 0) {
        throw new Error(
          `${OBJECT_STORE_ERROR}: failed to delete ${String(Errors.length)} objects under ${prefix}: ${Errors[0]?.Message ?? ''}`,
        );
      }
    }
  }

  #key(relativePath: string): string {
    return this.#prefix === '' ? relativePath : `${this.#prefix}/${relativePath}`;
  }
}

export function createS3ObjectStore(config: S3Config): S3ObjectStore {
  return new S3ObjectStore({
    client: new S3Client({
      ...(config.region !== undefined ? { region: config.region } : {}),
    }),
    bucket: config.bucket,
    prefix: config.prefix,
    presignTtlSeconds: config.presign_ttl_seconds,
  });
}
