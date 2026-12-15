import type { GetOwnedIdsInput, Subject, TokenPagination } from '@truefoundry/trueforge-core/agent-session';
import type { ArtifactFilesMetadata } from '@truefoundry/trueforge-core/core';

export interface ArtifactRecord {
  id: string;
  name: string;
  created_by_subject: Subject;
  /** Latest version's `files_metadata`. */
  latest_file_metadata: ArtifactFilesMetadata;
  /** ISO-8601 UTC instant. */
  created_at: string;
  /** ISO-8601 UTC instant. */
  updated_at: string;
}

export interface ArtifactVersionRecord {
  artifact_id: string;
  version: number;
  files_metadata: ArtifactFilesMetadata;
  created_by_subject: Subject;
  created_by_session_id: string;
  /** Creating session's registry agent; null for inline-spec sessions. */
  created_by_agent_id: string | null;
  /** ISO-8601 UTC instant. */
  created_at: string;
}

export interface ListArtifactsInput {
  tenant_id: string;
  created_by_subject_id: string;
  /** Case-insensitive substring match. */
  name: string | undefined;
  limit: number;
  page_token: string | undefined;
}

export interface ListSessionArtifactsInput {
  tenant_id: string;
  session_id: string;
}

export interface GetArtifactInput {
  tenant_id: string;
  id: string;
}

export interface GetCreatorIdsInput {
  tenant_id: string;
  artifact_ids: readonly string[];
}

export interface UpdateArtifactInput {
  tenant_id: string;
  id: string;
  created_by_subject_id: string;
  name: string;
}

export interface CreateArtifactVersionInput {
  tenant_id: string;
  artifact_id: string;
  /** Creates the artifact with this name when it is missing; null only adds to an existing artifact. */
  name: string | null;
  files_metadata: ArtifactFilesMetadata;
  created_by_subject: Subject;
  created_by_session_id: string;
  /** The session's registry agent; null for inline-spec sessions. */
  created_by_agent_id: string | null;
}

/** Reads skip artifacts without `latest_file_metadata`, treating them as missing. */
export interface IArtifactStore {
  /** Undefined when the artifact is not in the tenant. */
  getArtifact(input: GetArtifactInput): Promise<ArtifactRecord | undefined>;
  /**
   * Refreshes `updated_at`. Undefined when the artifact is missing, in another
   * tenant, or not created by `created_by_subject_id`.
   */
  updateArtifact(input: UpdateArtifactInput): Promise<ArtifactRecord | undefined>;
  /** Most recently updated first. */
  listArtifacts(input: ListArtifactsInput): Promise<{ data: ArtifactRecord[]; pagination: TokenPagination }>;
  /** Artifacts with at least one version created in the session, most recently updated first. */
  listSessionArtifacts(input: ListSessionArtifactsInput): Promise<ArtifactRecord[]>;
  /**
   * Atomically creates the artifact when missing and `name` is set, inserts the next version for files already
   * uploaded for it and advances `latest_version`, `latest_file_metadata` and `updated_at`. Undefined when
   * the artifact is missing, in another tenant, or not created by `created_by_subject`.
   */
  createVersion(input: CreateArtifactVersionInput): Promise<ArtifactVersionRecord | undefined>;
  /** Subset of `ids` in the tenant created by `subject_id`. */
  getOwnedIds(input: GetOwnedIdsInput): Promise<readonly string[]>;
  /** Creator subject id by artifact id, for the subset of `artifact_ids` in the tenant. */
  getCreatorIds(input: GetCreatorIdsInput): Promise<ReadonlyMap<string, string>>;
}
