'use client';

import { createContext, useCallback, useContext, useMemo, type ReactNode } from 'react';

import type { Artifact, ResourcePermission } from '../server/types.js';
import { useResourcePermissions, type UseResourcePermissionsResult } from './useResourcePermissions.js';

type ArtifactListPermissions = {
  ids: ReadonlySet<string>;
  allows: UseResourcePermissionsResult['allows'];
  loading: boolean;
};

const ArtifactListPermissionsContext = createContext<ArtifactListPermissions | null>(null);

/**
 * Lists render many artifacts at once, so their grants are fetched in one request here instead of one
 * request per row. Descendant `useArtifactAllows` calls for these artifacts read from it.
 */
export function ArtifactPermissionsProvider({
  artifacts,
  children,
}: {
  artifacts: readonly Artifact[];
  children: ReactNode;
}) {
  const resourceIds = useMemo(() => artifacts.map(artifact => artifact.id), [artifacts]);
  const { allows, loading } = useResourcePermissions({ resourceType: 'artifact', resourceIds });
  const value = useMemo(() => ({ ids: new Set(resourceIds), allows, loading }), [allows, loading, resourceIds]);
  return <ArtifactListPermissionsContext.Provider value={value}>{children}</ArtifactListPermissionsContext.Provider>;
}

/**
 * Grant check for one artifact; it only requests its own grants when no list provider above includes it.
 * `loading` lets callers tell a denied grant from one that is still being fetched.
 */
export function useArtifactAllows(
  artifact: Artifact | null | undefined,
  options?: { enabled?: boolean },
): { allows: (permission: ResourcePermission) => boolean; loading: boolean } {
  const enabled = options?.enabled ?? true;
  const listPermissions = useContext(ArtifactListPermissionsContext);
  const artifactId = artifact?.id;
  const listProvidesGrants = listPermissions != null && artifactId != null && listPermissions.ids.has(artifactId);
  const singleIds = useMemo(
    () => (enabled && !listProvidesGrants && artifactId != null && artifactId.length > 0 ? [artifactId] : []),
    [artifactId, enabled, listProvidesGrants],
  );
  const singleFetch = useResourcePermissions({ resourceType: 'artifact', resourceIds: singleIds });
  const source = listProvidesGrants ? listPermissions : singleFetch;
  const { allows: sourceAllows } = source;
  const allows = useCallback(
    (permission: ResourcePermission) => sourceAllows(artifactId, permission),
    [artifactId, sourceAllows],
  );
  return { allows, loading: source.loading };
}
