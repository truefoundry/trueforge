import type { ArtifactFilesMetadata } from './artifactFilesMetadata';

export interface ArtifactPushLimits {
  max_files: number;
  max_total_bytes: number;
}

export interface ArtifactFile {
  /** Relative to the pushed directory, or to the object store's root for `IObjectStore`. */
  relative_path: string;
  size_bytes: number;
  sha256_b64: string;
}

export interface ObjectStorePutInput {
  relative_path: string;
  size_bytes: number;
  sha256_b64: string;
  /** When set, the backend uploads these bytes itself, without replacing an existing object. */
  file_content?: Uint8Array | undefined;
  /** Stored with `file_content`; ignored when only presigning. */
  content_type?: string | undefined;
  /** Stored with `file_content`; keys and values must be portable across object-store providers. */
  metadata?: Record<string, string> | undefined;
}

export type ObjectStoreGetInput =
  | { relative_path: string; download?: false | undefined }
  | { relative_path: string; download: true; max_bytes: number };

export interface ObjectStoreObjectMetadata {
  size_bytes: number;
  content_type: string | undefined;
  metadata: Record<string, string>;
}

export interface ObjectStoreObject extends ObjectStoreObjectMetadata {
  body: Uint8Array;
}

export class ObjectStoreObjectTooLargeError extends Error {
  constructor({ size_bytes, max_bytes }: { size_bytes: number; max_bytes: number }) {
    super(`Object is ${String(size_bytes)} bytes, exceeding the ${String(max_bytes)} byte limit`);
    this.name = 'ObjectStoreObjectTooLargeError';
  }
}

/** Starts the message of every object store failure. Production alerts count log lines with this text. */
export const OBJECT_STORE_ERROR = 'Object store error';

// TODO: make this generic enough for a local file system store.
/** Object storage used through backend operations and direct client presigned URLs. */
export interface IObjectStore {
  /** Metadata for an object, or undefined when it does not exist. */
  headObject(input: { relative_path: string }): Promise<ObjectStoreObjectMetadata | undefined>;
  /**
   * PUT URL signed to the file's size and sha256; `headers` must be sent unchanged. Uploads first when
   * `file_content` is set.
   */
  presignPut(input: ObjectStorePutInput): Promise<{ url: string; headers: Record<string, string> }>;
  /** Short-lived GET URL for the file. `object` is set only when `download` is true and the file exists. */
  presignGet(input: ObjectStoreGetInput): Promise<{ url: string; object: ObjectStoreObject | undefined }>;
  /**
   * Every file whose path starts with `prefix`, or with `single_level` only the immediate children of the
   * `prefix` directory (ending with `/`): files, then sub-directories (ending with `/`).
   */
  listObjects(input: { prefix: string; single_level: boolean }): Promise<ObjectStoreEntry[]>;
  /** Deletes every file whose path starts with `prefix`. */
  deleteObjects(input: { prefix: string }): Promise<void>;
}

/** Attachment access already bound by the host to one session. */
export interface IAttachmentReader {
  getDownloadUrl(input: { attachment_id: string }): Promise<string>;
}

/** Attachment bytes shared by all threads of one execution; the host bounds the total size. */
export interface IAttachmentContentCache {
  /** Undefined when the attachment does not exist; rejects when it does not fit the host's limit. */
  getObject(input: { attachment_id: string }): Promise<ObjectStoreObject | undefined>;
}

/** `last_modified` is an ISO-8601 UTC instant. */
export type ObjectStoreEntry =
  | { is_dir: true; relative_path: string; size_bytes: null; last_modified: null }
  | ({ is_dir: false; last_modified: string } & Pick<ArtifactFile, 'relative_path' | 'size_bytes'>);

/** The user's access to an artifact; `read` allows pulling and only `write` allows pushing new versions. */
type ArtifactAccess = 'read' | 'write';

/** One `list_artifacts` result item; timestamps are ISO-8601 UTC instants. */
export interface ListedArtifact {
  artifact_id: string;
  name: string;
  created_by_subject: { subject_display_name: string };
  files_metadata: { is_dir: boolean; total_bytes: number; entry_point: string };
  created_at: string;
  updated_at: string;
}

/** `update_artifact` result, shaped like the update artifact API's artifact; timestamps are ISO-8601 UTC instants. */
export interface UpdatedArtifact {
  id: string;
  name: string;
  created_by_subject: { subject_id: string; subject_type: string; subject_display_name: string };
  files_metadata: { is_dir: boolean; size_bytes: number; entry_point: string };
  created_at: string;
  updated_at: string;
}

/** What the artifact tools need from the host for one turn, bound to the session's tenant, user and agent. */
export interface IArtifactsProvider {
  tenantId: string;
  objectStore: IObjectStore;
  limits: ArtifactPushLimits;
  /** Undefined when the artifact is not in the tenant; `access` is undefined when the user has no access. */
  getArtifactWithAccess(input: {
    artifact_id: string;
  }): Promise<
    { name: string; access: ArtifactAccess | undefined; latest_file_metadata: ArtifactFilesMetadata } | undefined
  >;
  /**
   * One page of existing artifacts the Agent can pull, most recently updated first; a null `page_token` is the
   * first page. Other failures reject.
   */
  listArtifacts(input: {
    limit: number;
    page_token: string | null;
  }): Promise<
    | { ok: true; page: { artifacts: ListedArtifact[]; next_page_token: string | null } }
    | { ok: false; error: 'invalid_page_token' }
  >;
  /**
   * Adds the next version, first creating the artifact when it is missing and `name` (already validated by
   * `ArtifactNameSchema`) is set. Undefined when the artifact is missing and `name` is null.
   */
  createVersion(input: {
    artifact_id: string;
    name: string | null;
    files_metadata: ArtifactFilesMetadata;
  }): Promise<{ version: number } | undefined>;
  /** Renames the artifact (`name` already validated by `ArtifactNameSchema`); undefined when it is missing. */
  updateArtifact(input: { artifact_id: string; name: string }): Promise<UpdatedArtifact | undefined>;
}
