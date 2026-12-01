export interface ArtifactPushLimits {
  max_files: number;
  max_total_bytes: number;
}

export interface ArtifactObject {
  key: string;
  size_bytes: number;
  sha256_b64: string;
}

/** Object storage that clients read from and write to directly with presigned URLs. */
export interface IObjectStore {
  /** PUT URL signed to the object's size and sha256; `headers` must be sent unchanged. */
  presignPut(object: ArtifactObject): Promise<{ url: string; headers: Record<string, string> }>;
  /** Short-lived GET URL for the object. */
  presignGet(input: Pick<ArtifactObject, 'key'>): Promise<string>;
  /** Every object whose key starts with `prefix`. */
  listObjects(input: { prefix: string }): Promise<Pick<ArtifactObject, 'key' | 'size_bytes'>[]>;
}

interface ArtifactFilesMetadata {
  entry_point: string;
  total_bytes: number;
  root_path: string;
}

/** Artifact operations for push_artifact, bound by the host to the session's tenant, user and agent. */
export interface ScopedArtifacts {
  /** Error message when the artifact is missing or the user may not push to it; undefined when allowed. */
  checkPushAccess(input: { artifact_id: string }): Promise<string | undefined>;
  /**
   * Adds the next version, first creating the artifact when it does not exist and `name` (already validated by
   * `ArtifactNameSchema`) is set. Undefined when the artifact is missing with a null `name`, or not the user's.
   */
  createVersion(input: {
    artifact_id: string;
    name: string | null;
    files_metadata: ArtifactFilesMetadata;
  }): Promise<{ version: number } | undefined>;
}

/** What `push_artifact` needs from the host for one turn. */
export interface IArtifactsProvider {
  tenantId: string;
  artifacts: ScopedArtifacts;
  objectStore: IObjectStore;
  limits: ArtifactPushLimits;
}
