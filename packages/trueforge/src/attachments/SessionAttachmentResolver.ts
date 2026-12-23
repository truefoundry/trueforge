import type {
  IAttachmentReader,
  IObjectStore,
  ObjectStoreObject,
  ObjectStoreObjectMetadata,
} from '@truefoundry/trueforge-core/core';
import { attachmentObjectKey } from './attachmentPath';

type AttachmentReadStore = Pick<IObjectStore, 'headObject' | 'presignGet'>;

/** Applies separately to uploads and to each resolver's downloads. */
export const ATTACHMENT_TRANSFER_CONCURRENCY = 3;
const MAX_RETAINED_ATTACHMENT_BYTES = 25 * 1024 * 1024;

/**
 * Reads attachments only from the tenant and session fixed at construction. Keeps downloaded bytes up to a
 * budget; attachments past it are downloaded on each use.
 */
export class SessionAttachmentResolver implements IAttachmentReader {
  readonly #objectStore: AttachmentReadStore;
  readonly #tenantId: string;
  readonly #sessionId: string;
  readonly #objects = new Map<string, Promise<ObjectStoreObject | undefined>>();
  readonly #loadTails: Promise<void>[] = [];
  #loadCount = 0;
  #retainedBytes = 0;

  constructor(input: { objectStore: AttachmentReadStore; tenant_id: string; session_id: string }) {
    this.#objectStore = input.objectStore;
    this.#tenantId = input.tenant_id;
    this.#sessionId = input.session_id;
  }

  getMetadata(input: { attachment_id: string }): Promise<ObjectStoreObjectMetadata | undefined> {
    return this.#objectStore.headObject({ relative_path: this.#key(input.attachment_id) });
  }

  getObject(input: { attachment_id: string }): Promise<ObjectStoreObject | undefined> {
    const cached = this.#objects.get(input.attachment_id);
    if (cached) {
      return cached;
    }

    const queue = this.#loadCount % ATTACHMENT_TRANSFER_CONCURRENCY;
    this.#loadCount += 1;
    const load = (this.#loadTails[queue] ?? Promise.resolve()).then(() => this.#load(input.attachment_id));
    this.#loadTails[queue] = load.then(
      () => undefined,
      () => undefined,
    );
    this.#objects.set(input.attachment_id, load);
    return load;
  }

  async getDownloadUrl(input: { attachment_id: string }): Promise<string> {
    const { url } = await this.#objectStore.presignGet({ relative_path: this.#key(input.attachment_id) });
    return url;
  }

  async #load(attachmentId: string): Promise<ObjectStoreObject | undefined> {
    let object: ObjectStoreObject | undefined;
    try {
      ({ object } = await this.#objectStore.presignGet({ relative_path: this.#key(attachmentId), download: true }));
    } catch (error) {
      // clears the old stored promise mapping cause it is not resolved
      this.#objects.delete(attachmentId);
      throw error;
    }
    if (!object) {
      return undefined;
    }
    if (object.body.byteLength > MAX_RETAINED_ATTACHMENT_BYTES - this.#retainedBytes) {
      // The settled promise would otherwise keep the bytes in memory.
      this.#objects.delete(attachmentId);
    } else {
      this.#retainedBytes += object.body.byteLength;
    }
    return object;
  }

  #key(attachmentId: string): string {
    return attachmentObjectKey({
      tenant_id: this.#tenantId,
      session_id: this.#sessionId,
      attachment_id: attachmentId,
    });
  }
}
