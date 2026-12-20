import type { IObjectStore, ObjectStoreObject, ObjectStoreObjectMetadata } from '../artifacts/ArtifactsProvider';
import { attachmentObjectKey } from './attachmentPath';

type AttachmentReadStore = Pick<IObjectStore, 'getObject' | 'headObject' | 'presignGet'>;

/** Reads attachments only from the tenant and session fixed at construction. */
export class SessionAttachmentResolver {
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

  getObject(input: { attachment_id: string; max_bytes: number }): Promise<ObjectStoreObject | undefined> {
    return this.#objectStore.getObject({
      relative_path: this.#key(input.attachment_id),
      max_bytes: input.max_bytes,
    });
  }

  getDownloadUrl(input: { attachment_id: string }): Promise<string> {
    return this.#objectStore.presignGet({ relative_path: this.#key(input.attachment_id) });
  }

  #key(attachmentId: string): string {
    return attachmentObjectKey({
      tenant_id: this.#tenantId,
      session_id: this.#sessionId,
      attachment_id: attachmentId,
    });
  }
}
