import { type ObjectStoreObject, ObjectStoreObjectTooLargeError } from '../artifacts/ArtifactsProvider';

/** Attachment reads already bound by the host to one session. */
export interface IAttachmentReader {
  /** Undefined when the attachment does not exist; rejects when it is larger than `max_bytes`. */
  getObject(input: { attachment_id: string; max_bytes: number }): Promise<ObjectStoreObject | undefined>;
  getDownloadUrl(input: { attachment_id: string }): Promise<string>;
}

type AttachmentObjectReader = Pick<IAttachmentReader, 'getObject'>;

/**
 * Keeps attachment bytes for one execution, serializing first reads so concurrent
 * requests cannot reserve more than the aggregate byte budget.
 */
export class AttachmentContentCache {
  readonly #resolver: AttachmentObjectReader;
  readonly #maxBytes: number;
  readonly #objects = new Map<string, Promise<ObjectStoreObject | undefined>>();
  #retainedBytes = 0;
  #loadTail: Promise<void> = Promise.resolve();

  constructor(input: { resolver: AttachmentObjectReader; max_bytes: number }) {
    if (!Number.isSafeInteger(input.max_bytes) || input.max_bytes < 0) {
      throw new RangeError('max_bytes must be a non-negative safe integer');
    }
    this.#resolver = input.resolver;
    this.#maxBytes = input.max_bytes;
  }

  getObject(input: { attachment_id: string }): Promise<ObjectStoreObject | undefined> {
    const cached = this.#objects.get(input.attachment_id);
    if (cached !== undefined) {
      return cached;
    }

    const load = this.#loadTail.then(() => this.#load(input.attachment_id));
    this.#loadTail = load.then(
      () => undefined,
      () => undefined,
    );
    this.#objects.set(input.attachment_id, load);
    return load;
  }

  async #load(attachmentId: string): Promise<ObjectStoreObject | undefined> {
    const remainingBytes = this.#maxBytes - this.#retainedBytes;
    const object = await this.#resolver.getObject({
      attachment_id: attachmentId,
      max_bytes: remainingBytes,
    });
    if (object !== undefined) {
      if (object.body.byteLength > remainingBytes) {
        throw new ObjectStoreObjectTooLargeError({
          size_bytes: object.body.byteLength,
          max_bytes: remainingBytes,
        });
      }
      this.#retainedBytes += object.body.byteLength;
    }
    return object;
  }
}
