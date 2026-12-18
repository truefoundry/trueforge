import {
  DeleteObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import {
  type ArtifactFile,
  type IObjectStore,
  type ObjectStoreEntry,
  type ObjectStoreObjectMetadata,
  ObjectStoreObjectTooLargeError,
  type ObjectStorePutInput,
} from '@truefoundry/trueforge-core/core';
import { createHash } from 'node:crypto';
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

function objectMetadata(input: {
  ContentLength?: number | undefined;
  ContentType?: string | undefined;
  Metadata?: Record<string, string> | undefined;
}): ObjectStoreObjectMetadata {
  if (input.ContentLength === undefined) {
    throw new Error('Object-store response did not include content length');
  }
  return {
    size_bytes: input.ContentLength,
    content_type: input.ContentType,
    metadata: input.Metadata ?? {},
  };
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

  async putObject({ relative_path, body, content_type, metadata }: ObjectStorePutInput): Promise<void> {
    await this.#client.send(
      new PutObjectCommand({
        Bucket: this.#bucket,
        Key: this.#key(relative_path),
        Body: body,
        ContentLength: body.byteLength,
        ContentType: content_type,
        ChecksumSHA256: createHash('sha256').update(body).digest('base64'),
        IfNoneMatch: '*',
        Metadata: metadata,
      }),
    );
  }

  async headObject({ relative_path }: { relative_path: string }) {
    try {
      const response = await this.#client.send(
        new HeadObjectCommand({ Bucket: this.#bucket, Key: this.#key(relative_path) }),
      );
      return objectMetadata(response);
    } catch (error) {
      if (isNotFound(error)) {
        return undefined;
      }
      throw error;
    }
  }

  async getObject({ relative_path, max_bytes }: { relative_path: string; max_bytes: number }) {
    if (!Number.isSafeInteger(max_bytes) || max_bytes < 0) {
      throw new RangeError('max_bytes must be a non-negative safe integer');
    }
    try {
      const response = await this.#client.send(
        new GetObjectCommand({ Bucket: this.#bucket, Key: this.#key(relative_path) }),
      );
      const metadata = objectMetadata(response);
      if (metadata.size_bytes > max_bytes) {
        throw new ObjectStoreObjectTooLargeError({ size_bytes: metadata.size_bytes, max_bytes });
      }
      if (response.Body === undefined) {
        throw new Error('Object-store response did not include a body');
      }
      const body = await response.Body.transformToByteArray();
      if (body.byteLength > max_bytes) {
        throw new ObjectStoreObjectTooLargeError({ size_bytes: body.byteLength, max_bytes });
      }
      return { ...metadata, body };
    } catch (error) {
      if (isNotFound(error)) {
        return undefined;
      }
      throw error;
    }
  }

  async deleteObject({ relative_path }: { relative_path: string }): Promise<void> {
    await this.#client.send(new DeleteObjectCommand({ Bucket: this.#bucket, Key: this.#key(relative_path) }));
  }

  async presignPut({ relative_path, size_bytes, sha256_b64 }: ArtifactFile) {
    const command = new PutObjectCommand({
      Bucket: this.#bucket,
      Key: this.#key(relative_path),
      ContentLength: size_bytes,
      ChecksumSHA256: sha256_b64,
    });
    // Keeps the checksum a signed header, so S3 rejects a body that does not match it.
    const url = await getSignedUrl(this.#client, command, {
      expiresIn: this.#presignTtlSeconds,
      signableHeaders: new Set(['content-length']),
      unhoistableHeaders: new Set(['x-amz-checksum-sha256']),
    });
    return { url, headers: { 'content-length': String(size_bytes), 'x-amz-checksum-sha256': sha256_b64 } };
  }

  async presignGet({ relative_path }: Pick<ArtifactFile, 'relative_path'>) {
    const command = new GetObjectCommand({ Bucket: this.#bucket, Key: this.#key(relative_path) });
    return getSignedUrl(this.#client, command, { expiresIn: this.#presignTtlSeconds });
  }

  async listObjects({ prefix, single_level }: { prefix: string; single_level: boolean }) {
    const dirs: ObjectStoreEntry[] = [];
    const files: ObjectStoreEntry[] = [];
    const rootLength = this.#key('').length;
    let continuationToken: string | undefined;
    do {
      const page = await this.#client.send(
        new ListObjectsV2Command({
          Bucket: this.#bucket,
          Prefix: this.#key(prefix),
          ...(single_level ? { Delimiter: '/' } : {}),
          ...(continuationToken !== undefined ? { ContinuationToken: continuationToken } : {}),
        }),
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
      const { Errors = [] } = await this.#client.send(
        new DeleteObjectsCommand({
          Bucket: this.#bucket,
          Delete: { Objects: keys.slice(start, start + DELETE_OBJECTS_MAX_KEYS).map(Key => ({ Key })), Quiet: true },
        }),
      );
      // S3 reports per-key failures in a successful response.
      if (Errors.length > 0) {
        throw new Error(
          `Failed to delete ${String(Errors.length)} objects under ${prefix}: ${Errors[0]?.Message ?? ''}`,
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
