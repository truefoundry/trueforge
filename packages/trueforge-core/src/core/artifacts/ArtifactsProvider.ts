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
  /** Every object whose path starts with `prefix`. */
  listObjects(input: { prefix: string }): Promise<Pick<ArtifactFile, 'relative_path' | 'size_bytes'>[]>;
}

interface ArtifactFilesMetadata {
  entry_point: string;
  total_bytes: number;
  root_path: string;
}

/** The user's access to an artifact; `write` allows pushing new versions. */
type ArtifactAccess = 'none' | 'write';

/** What `push_artifact` needs from the host for one turn, bound to the session's tenant, user and agent. */
export interface IArtifactsProvider {
  tenantId: string;
  objectStore: IObjectStore;
  limits: ArtifactPushLimits;
  /** Undefined when the artifact is not in the tenant. */
  getArtifactAccess(input: { artifact_id: string }): Promise<{ name: string; access: ArtifactAccess } | undefined>;
  /** `name` is already validated by `ArtifactNameSchema`. */
  createArtifact(input: { artifact_id: string; name: string }): Promise<void>;
  /** Adds the next version. Undefined when the artifact is not in the tenant. */
  createVersion(input: {
    artifact_id: string;
    files_metadata: ArtifactFilesMetadata;
  }): Promise<{ version: number } | undefined>;
}
