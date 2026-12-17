'use client';

import { useMemo } from 'react';

import { useOptionalCurrentUser } from '../contexts/CurrentUserContext.js';
import { useOptionalServer } from '../server/ServerContext.js';
import type { Artifact } from '../server/types.js';
import { ownerFromSubject } from './shareArtifactDialogHelpers.js';
import { useResourcePermissions } from './useResourcePermissions.js';

/** Creators and artifact managers can change access; without an access port sharing stays unavailable. */
export function useCanManageArtifact(artifact: Artifact | null | undefined, options?: { enabled?: boolean }): boolean {
  const enabled = options?.enabled ?? true;
  const hasAccessPort = useOptionalServer()?.artifactAccess != null;
  const currentUser = useOptionalCurrentUser();
  const artifactId = artifact?.id;
  const ownerId = ownerFromSubject(artifact?.createdBySubject)?.id;
  const isOwner = ownerId != null && currentUser?.subjectId != null && currentUser.subjectId === ownerId;
  const resourceIds = useMemo(
    () => (enabled && hasAccessPort && artifactId != null && artifactId.length > 0 ? [artifactId] : []),
    [artifactId, enabled, hasAccessPort],
  );
  const { allows } = useResourcePermissions({ resourceType: 'artifact', resourceIds });
  return hasAccessPort && (isOwner || allows(artifactId, 'MANAGE'));
}
