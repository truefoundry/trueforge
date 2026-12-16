'use client';

import { useOptionalCurrentUser } from '../contexts/CurrentUserContext.js';
import { useOptionalServer } from '../server/ServerContext.js';
import type { Artifact } from '../server/types.js';
import { ownerFromSubject } from './shareArtifactDialogHelpers.js';
import { useArtifactAllows } from './useArtifactAllows.js';

/** Creators and artifact managers can change access; without an access port sharing stays unavailable. */
export function useCanManageArtifact(
  artifact: Artifact | null | undefined,
  options?: { enabled?: boolean },
): { canManage: boolean; loading: boolean } {
  const enabled = options?.enabled ?? true;
  const hasAccessPort = useOptionalServer()?.artifactAccess != null;
  const currentUser = useOptionalCurrentUser();
  const ownerId = ownerFromSubject(artifact?.createdBySubject)?.id;
  const isOwner = ownerId != null && currentUser?.subjectId != null && currentUser.subjectId === ownerId;
  const { allows, loading } = useArtifactAllows(artifact, { enabled: enabled && hasAccessPort });
  return { canManage: hasAccessPort && (isOwner || allows('MANAGE')), loading };
}
