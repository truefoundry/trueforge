import type {
  IAttachmentReader,
  IObjectStore,
  ObjectStoreObject,
  ObjectStoreObjectMetadata,
} from '@truefoundry/trueforge-core/core';
import { Semaphore } from 'async-mutex';
import { attachmentObjectKey } from './attachmentPath';

type AttachmentReadStore = Pick<IObjectStore, 'headObject' | 'presignGet'>;

/** Applies separately to uploads and to each resolver's downloads. */
export const ATTACHMENT_TRANSFER_CONCURRENCY = 3;

/**
 * Reads attachments only from the tenant and session fixed at construction. Keeps every downloaded
 * attachment in memory for the resolver's lifetime (practically for a turn's lifetime).
 */
export class SessionAttachmentResolver implements IAttachmentReader {
  readonly #objectStore: AttachmentReadStore;
  readonly #tenantId: string;
  readonly #sessionId: string;
  readonly #objects = new Map<string, Promise<ObjectStoreObject | undefined>>();
  readonly #downloadSlots = new Semaphore(ATTACHMENT_TRANSFER_CONCURRENCY);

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

    const load = this.#downloadSlots.runExclusive(() => this.#load(input.attachment_id));
    this.#objects.set(input.attachment_id, load);
    return load;
  }

  async getDownloadUrl(input: { attachment_id: string }): Promise<string> {
    const { url } = await this.#objectStore.presignGet({ relative_path: this.#key(input.attachment_id) });
    return url;
  }

  async #load(attachmentId: string): Promise<ObjectStoreObject | undefined> {
    try {
      const { object } = await this.#objectStore.presignGet({
        relative_path: this.#key(attachmentId),
        download: true,
      });
      return object;
    } catch (error) {
      // Drop the rejected promise so a later call retries.
      this.#objects.delete(attachmentId);
      throw error;
    }
  }

  #key(attachmentId: string): string {
    return attachmentObjectKey({
      tenant_id: this.#tenantId,
      session_id: this.#sessionId,
      attachment_id: attachmentId,
    });
  }
}
