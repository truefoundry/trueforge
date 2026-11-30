import type { Subject } from '@truefoundry/trueforge-core/agent-session';
import type { IArtifactsProvider } from '@truefoundry/trueforge-core/core';
import type { ArtifactsConfig } from '../config';
import type { IArtifactStore } from '../db/artifactStore';
import type { ResolveObjectStore } from '../resolvers';
import { newId } from '../utils/id';

/**
 * `push_artifact` provider for one turn, or undefined when artifacts are off for the tenant. Records
 * are bound to the session's tenant, creator and agent, never to model input.
 */
export function resolveTurnArtifactsProvider(input: {
  tenant_id: string;
  session_id: string;
  /** The session's registry agent; null for inline-spec sessions. */
  agent_id: string | null;
  subject: Subject;
  artifactStore: Pick<IArtifactStore, 'getArtifact' | 'createArtifactWithVersion' | 'createVersion'> | undefined;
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
  const createdBy = { created_by_subject: subject, created_by_session_id: session_id, created_by_agent_id: agent_id };
  return {
    tenantId: tenant_id,
    objectStore,
    limits: { max_files: artifactsConfig.max_files, max_total_bytes: artifactsConfig.max_total_bytes },
    artifacts: {
      checkPushAccess: async ({ artifact_id }) => {
        const artifact = await artifactStore.getArtifact({ tenant_id, id: artifact_id });
        if (artifact === undefined) {
          return `Artifact not found: ${artifact_id}`;
        }
        if (artifact.created_by_subject.subject_id !== subject.subject_id) {
          return 'User does not have access to push to this artifact.';
        }
        return undefined;
      },
      newArtifactId: newId,
      createArtifactWithVersion: async ({ id, name, files_metadata }) => {
        const { version } = await artifactStore.createArtifactWithVersion({
          id,
          tenant_id,
          name,
          files_metadata,
          ...createdBy,
        });
        return version;
      },
      createVersion: ({ artifact_id, files_metadata }) =>
        artifactStore.createVersion({ tenant_id, artifact_id, files_metadata, ...createdBy }),
    },
  };
}
