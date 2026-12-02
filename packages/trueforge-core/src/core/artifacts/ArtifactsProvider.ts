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

// TODO: make this generic enough for a local file system store.
/** Object storage that clients read from and write to directly with presigned URLs. */
export interface IObjectStore {
  /** PUT URL signed to the file's size and sha256; `headers` must be sent unchanged. */
  presignPut(file: ArtifactFile): Promise<{ url: string; headers: Record<string, string> }>;
  /** Short-lived GET URL for the file. */
  presignGet(file: Pick<ArtifactFile, 'relative_path'>): Promise<string>;
  /**
   * Every file whose path starts with `prefix`, or with `single_level` only the immediate children of the
   * `prefix` directory (ending with `/`): files, then sub-directories (ending with `/`).
   */
  listObjects(input: { prefix: string; single_level: boolean }): Promise<ObjectStoreEntry[]>;
}

/** `last_modified` is an ISO-8601 UTC instant. */
export type ObjectStoreEntry =
  | { is_dir: true; relative_path: string; size_bytes: null; last_modified: null }
  | ({ is_dir: false; last_modified: string } & Pick<ArtifactFile, 'relative_path' | 'size_bytes'>);

/** The user's access to an artifact; `read` allows pulling and only `write` allows pushing new versions. */
type ArtifactAccess = 'none' | 'read' | 'write';

/** What the artifact tools need from the host for one turn, bound to the session's tenant, user and agent. */
export interface IArtifactsProvider {
  tenantId: string;
  objectStore: IObjectStore;
  limits: ArtifactPushLimits;
  /** Undefined when the artifact is not in the tenant. */
  getArtifactWithAccess(input: {
    artifact_id: string;
  }): Promise<{ name: string; access: ArtifactAccess; latest_file_metadata: ArtifactFilesMetadata } | undefined>;
  /**
   * Existing artifacts the Agent can pull, most recently updated first, all of them when `limit` is null; timestamps
   * are ISO-8601 UTC instants.
   */
  listArtifacts(input: { limit: number | null }): Promise<
    {
      artifact_id: string;
      name: string;
      created_by_subject: { subject_display_name: string };
      latest_file_metadata: ArtifactFilesMetadata;
      created_at: string;
      updated_at: string;
    }[]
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
}
