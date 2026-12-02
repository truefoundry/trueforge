import type { Subject } from '@truefoundry/trueforge-core/agent-session';
import type { IArtifactsProvider } from '@truefoundry/trueforge-core/core';
import type { ArtifactsConfig } from '../config';
import type { ArtifactRecord, IArtifactStore } from '../db/artifactStore';
import type { ResolveObjectStore } from '../resolvers';
import { PAGE_LIMIT } from '../schemas/common';

/**
 * Artifact tools provider for one turn, or undefined when artifacts are off for the tenant. Records
 * are bound to the session's tenant, creator and agent, never to model input.
 */
export function resolveTurnArtifactsProvider(input: {
  tenant_id: string;
  session_id: string;
  /** The session's registry agent; null for inline-spec sessions. */
  agent_id: string | null;
  subject: Subject;
  artifactStore: Pick<IArtifactStore, 'getArtifact' | 'listArtifacts' | 'createVersion'> | undefined;
  resolveObjectStore: ResolveObjectStore | undefined;
  artifactsConfig: ArtifactsConfig | undefined;
}): IArtifactsProvider | undefined {
  const { tenant_id, session_id, agent_id, subject, artifactStore, resolveObjectStore, artifactsConfig } = input;
  if (artifactStore === undefined || resolveObjectStore === undefined || artifactsConfig === undefined) {
    return undefined;
  }
  const objectStore = resolveObjectStore(tenant_id);
  if (objectStore === undefined) {
    return undefined;
  }
  return {
    tenantId: tenant_id,
    objectStore,
    limits: { max_files: artifactsConfig.max_files, max_total_bytes: artifactsConfig.max_total_bytes },
    getArtifactWithAccess: async ({ artifact_id }) => {
      const artifact = await artifactStore.getArtifact({ tenant_id, id: artifact_id });
      if (artifact === undefined) {
        return undefined;
      }
      // Only the creator can push new versions.
      const access = artifact.created_by_subject.subject_id === subject.subject_id ? 'write' : 'none';
      return { name: artifact.name, access, latest_file_metadata: artifact.latest_file_metadata };
    },
    listArtifacts: async ({ limit }) => {
      const records: ArtifactRecord[] = [];
      let page_token: string | undefined;
      do {
        // Only the creator can access an artifact for now.
        const { data, pagination } = await artifactStore.listArtifacts({
          tenant_id,
          created_by_subject_id: subject.subject_id,
          limit: limit ?? PAGE_LIMIT,
          page_token,
        });
        records.push(...data);
        page_token = limit === null ? pagination.next_page_token : undefined;
      } while (page_token !== undefined);
      return records.map(artifact => ({
        artifact_id: artifact.id,
        name: artifact.name,
        created_by_subject: { subject_display_name: artifact.created_by_subject.subject_display_name },
        latest_file_metadata: artifact.latest_file_metadata,
        created_at: artifact.created_at,
        updated_at: artifact.updated_at,
      }));
    },
    createVersion: async ({ artifact_id, name, files_metadata }) => {
      const created = await artifactStore.createVersion({
        tenant_id,
        artifact_id,
        name,
        files_metadata,
        created_by_subject: subject,
        created_by_session_id: session_id,
        created_by_agent_id: agent_id,
      });
      return created === undefined ? undefined : { version: created.version };
    },
  };
}
