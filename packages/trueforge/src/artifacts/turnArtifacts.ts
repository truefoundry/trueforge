import {
  type CreateTurnUserMessage,
  InvalidPageTokenError,
  type Subject,
  type UserMessage,
} from '@truefoundry/trueforge-core/agent-session';
import type { IArtifactsProvider } from '@truefoundry/trueforge-core/core';
import { HTTPException } from 'hono/http-exception';
import { toWireArtifact } from '../apis/artifacts';
import type { ArtifactsSettings } from '../config';
import type { IArtifactStore } from '../db/artifactStore';
import type { ResolveObjectStore } from '../resolvers';

/**
 * Rejects artifacts the user cannot pull and adds each attached artifact's stored name to the persisted part.
 */
export async function resolveAttachedArtifacts(input: {
  messages: CreateTurnUserMessage[] | undefined;
  artifactsProvider: IArtifactsProvider | undefined;
}): Promise<UserMessage[] | undefined> {
  const { messages, artifactsProvider } = input;
  if (messages === undefined) {
    return undefined;
  }
  return Promise.all(
    messages.map(async message => {
      if (typeof message.content === 'string') {
        return { type: message.type, content: message.content };
      }
      const content = await Promise.all(
        message.content.map(async part => {
          if (part.type !== 'artifact') {
            return part;
          }
          if (artifactsProvider === undefined) {
            throw new HTTPException(422, { message: 'Artifacts are not enabled.' });
          }
          const artifact = await artifactsProvider.getArtifactWithAccess({ artifact_id: part.artifact_id });
          // 404 for both cases so another user's artifact ids are not revealed.
          if (artifact?.access === undefined) {
            throw new HTTPException(404, { message: `Artifact not found: ${part.artifact_id}` });
          }
          return { ...part, name: artifact.name };
        }),
      );
      return { ...message, content };
    }),
  );
}

const BYTES_PER_MB = 1024 * 1024;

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
  artifactStore: Pick<IArtifactStore, 'getArtifact' | 'listArtifacts' | 'createVersion' | 'updateArtifact'> | undefined;
  resolveObjectStore: ResolveObjectStore | undefined;
  artifactsSettings: ArtifactsSettings | undefined;
}): IArtifactsProvider | undefined {
  const { tenant_id, session_id, agent_id, subject, artifactStore, resolveObjectStore, artifactsSettings } = input;
  if (artifactStore === undefined || resolveObjectStore === undefined || artifactsSettings === undefined) {
    return undefined;
  }
  const objectStore = resolveObjectStore(tenant_id);
  if (objectStore === undefined) {
    return undefined;
  }
  return {
    tenantId: tenant_id,
    objectStore,
    limits: { max_files: artifactsSettings.max_files, max_total_bytes: artifactsSettings.max_total_mb * BYTES_PER_MB },
    getArtifactWithAccess: async ({ artifact_id }) => {
      const artifact = await artifactStore.getArtifact({ tenant_id, id: artifact_id });
      if (artifact === undefined) {
        return undefined;
      }
      // Only the creator can push new versions.
      const access = artifact.created_by_subject.subject_id === subject.subject_id ? 'write' : undefined;
      return { name: artifact.name, access, latest_file_metadata: artifact.latest_file_metadata };
    },
    listArtifacts: async ({ limit, page_token }) => {
      let page;
      try {
        // Only the creator can access an artifact for now.
        page = await artifactStore.listArtifacts({
          tenant_id,
          created_by_subject_id: subject.subject_id,
          name: undefined,
          limit,
          page_token: page_token ?? undefined,
        });
      } catch (error) {
        if (error instanceof InvalidPageTokenError) {
          return { ok: false, error: 'invalid_page_token' };
        }
        throw error;
      }
      return {
        ok: true,
        page: {
          artifacts: page.data.map(artifact => ({
            artifact_id: artifact.id,
            name: artifact.name,
            created_by_subject: { subject_display_name: artifact.created_by_subject.subject_display_name },
            files_metadata: {
              is_dir: artifact.latest_file_metadata.is_dir ?? false,
              total_bytes: artifact.latest_file_metadata.total_bytes,
              entry_point: artifact.latest_file_metadata.entry_point,
            },
            created_at: artifact.created_at,
            updated_at: artifact.updated_at,
          })),
          next_page_token: page.pagination.next_page_token ?? null,
        },
      };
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
    updateArtifact: async ({ artifact_id, name }) => {
      const updated = await artifactStore.updateArtifact({
        tenant_id,
        id: artifact_id,
        created_by_subject_id: subject.subject_id,
        name,
      });
      return updated === undefined ? undefined : toWireArtifact(updated);
    },
  };
}
