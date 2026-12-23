import type {
  IAttachmentReader,
  IObjectStore,
  ObjectStoreObject,
  ObjectStoreObjectMetadata,
} from '@truefoundry/trueforge-core/core';
import { attachmentObjectKey } from './attachmentPath';

type AttachmentReadStore = Pick<IObjectStore, 'headObject' | 'presignGet'>;

/** Reads attachments only from the tenant and session fixed at construction. */
export class SessionAttachmentResolver implements IAttachmentReader {
  readonly #objectStore: AttachmentReadStore;
  readonly #tenantId: string;
  readonly #sessionId: string;

  constructor(input: { objectStore: AttachmentReadStore; tenant_id: string; session_id: string }) {
    this.#objectStore = input.objectStore;
    this.#tenantId = input.tenant_id;
    this.#sessionId = input.session_id;
  }

  getMetadata(input: { attachment_id: string }): Promise<ObjectStoreObjectMetadata | undefined> {
    return this.#objectStore.headObject({ relative_path: this.#key(input.attachment_id) });
  }

  async getObject(input: { attachment_id: string; max_bytes: number }): Promise<ObjectStoreObject | undefined> {
    const { object } = await this.#objectStore.presignGet({
      relative_path: this.#key(input.attachment_id),
      download: true,
      max_bytes: input.max_bytes,
    });
    return object;
  }

  async getDownloadUrl(input: { attachment_id: string }): Promise<string> {
    const { url } = await this.#objectStore.presignGet({ relative_path: this.#key(input.attachment_id) });
    return url;
  }

  #key(attachmentId: string): string {
    return attachmentObjectKey({
      tenant_id: this.#tenantId,
      session_id: this.#sessionId,
      attachment_id: attachmentId,
    });
  }
}
