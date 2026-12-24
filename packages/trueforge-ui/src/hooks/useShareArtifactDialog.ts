'use client';

import { skipToken, useMutation, useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useState } from 'react';

import { useToasterOptional } from '../containers/ToasterContainer.js';
import { buildArtifactShareHref } from '../routing/paths.js';
import { useOptionalResolvedRoutes } from '../routing/ResolvedRoutesContext.js';
import { useServerQueryClient } from '../server/queryClient.js';
import { queryKeys } from '../server/queryKeys.js';
import { useOptionalServer } from '../server/ServerContext.js';
import {
  TENANT_ACCESS_SUBJECT_ID,
  type Artifact,
  type ArtifactAccessGrant,
  type ArtifactAccessRole,
  type ArtifactAccessServer,
  type DirectoryUser,
} from '../server/types.js';
import { drainListPages } from '../utils/drainListPages.js';
import {
  isTenantGrant,
  isUserGrantFor,
  ownerFromSubject,
  toUserSubjects,
  type ArtifactShareOwner,
} from './shareArtifactDialogHelpers.js';
import { useCanManageArtifact } from './useCanManageArtifact.js';

export const ARTIFACT_SHARE_PRIVATE = 'private' as const;
export const ARTIFACT_SHARE_TENANT = 'tenant' as const;

export type ArtifactSharePermission = typeof ARTIFACT_SHARE_PRIVATE | typeof ARTIFACT_SHARE_TENANT;
export type { ArtifactShareOwner };

export function useShareArtifactDialog(
  artifact: Artifact | null | undefined,
  options?: { enabled?: boolean },
): {
  permission: ArtifactSharePermission;
  tenantRole: ArtifactAccessRole;
  canManage: boolean;
  /** True while the viewer's grants load, when a missing manage grant does not yet mean access was lost. */
  permissionsLoading: boolean;
  canChangePermission: boolean;
  canShare: boolean;
  loading: boolean;
  shareUrl: string;
  copied: boolean;
  tenantId: string | undefined;
  owner: ArtifactShareOwner | undefined;
  collaborators: ArtifactAccessGrant[];
  updatingSubjectId: string | undefined;
  load: () => Promise<void>;
  changePermission: (next: ArtifactSharePermission) => Promise<void>;
  changeTenantRole: (next: ArtifactAccessRole) => Promise<void>;
  invite: (users: DirectoryUser[], role: ArtifactAccessRole) => Promise<boolean>;
  changeCollaboratorRole: (params: { subjectId: string; role: ArtifactAccessRole }) => Promise<void>;
  removeCollaborator: (subjectId: string) => Promise<void>;
  copySharedArtifactLink: () => Promise<void>;
  searchUsers: ArtifactAccessServer['searchUsers'];
} {
  const enabled = options?.enabled ?? true;
  const server = useOptionalServer();
  const queryClient = useServerQueryClient();
  const toaster = useToasterOptional();
  const routes = useOptionalResolvedRoutes();
  const artifactId = artifact?.id;
  const hasArtifact = artifactId != null && artifactId.length > 0;
  const artifactAccess = server?.artifactAccess;
  const owner = ownerFromSubject(artifact?.createdBySubject);
  const { canManage, loading: permissionsLoading } = useCanManageArtifact(artifact, { enabled });
  const [tenantId, setTenantId] = useState<string | undefined>();
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState(false);

  const grantsKey = queryKeys.artifacts.grants(artifactId ?? '');
  const grantsEnabled = enabled && canManage && hasArtifact && artifactAccess != null;
  const grantsQuery = useQuery(
    {
      queryKey: grantsKey,
      queryFn:
        grantsEnabled && artifactAccess != null
          ? () =>
              drainListPages({
                fetchPage: pageToken =>
                  artifactAccess.listAccess({ artifactId, ...(pageToken === undefined ? {} : { pageToken }) }),
              })
          : skipToken,
    },
    queryClient,
  );
  const { refetch: refetchGrants } = grantsQuery;
  const grants = grantsQuery.data;
  const collaborators = useMemo(
    () => (grants ?? []).filter(grant => grant.subjectType === 'user' && !isTenantGrant(grant)),
    [grants],
  );
  const tenantGrant = grants?.find(isTenantGrant);
  const serverPermission = tenantGrant != null ? ARTIFACT_SHARE_TENANT : ARTIFACT_SHARE_PRIVATE;
  const serverTenantRole: ArtifactAccessRole =
    tenantGrant?.role === 'artifact-editor' ? 'artifact-editor' : 'artifact-viewer';

  const grantsError = grantsQuery.error;
  useEffect(() => {
    if (grantsError != null) toaster?.showError(grantsError);
  }, [grantsError, toaster]);

  useEffect(() => {
    if (!copied) return undefined;
    const timer = window.setTimeout(() => setCopied(false), 2000);
    return () => window.clearTimeout(timer);
  }, [copied]);

  // Inside onSettled the settling mutation still counts as pending, so one means it is the last grant write.
  // Grant writes can also change the viewer's own access (e.g. removing themselves), so permissions refresh too.
  const revalidateGrantsWhenIdle = () => {
    if (queryClient.isMutating({ mutationKey: grantsKey }) > 1) return undefined;
    return Promise.all([
      queryClient.invalidateQueries({ queryKey: grantsKey }),
      queryClient.invalidateQueries({ queryKey: queryKeys.permissions.all() }),
    ]);
  };

  const permissionMutation = useMutation(
    {
      mutationKey: grantsKey,
      mutationFn: async (next: ArtifactSharePermission) => {
        if (artifactAccess == null || !hasArtifact || tenantId == null) {
          throw new Error('Artifact sharing is unavailable.');
        }
        if (next === ARTIFACT_SHARE_TENANT) {
          await artifactAccess.updateAccess({
            artifactId,
            grant: [{ subjectType: 'user', subjectId: TENANT_ACCESS_SUBJECT_ID, role: 'artifact-viewer' }],
          });
        } else {
          await artifactAccess.updateAccess({ artifactId, revoke: [{ subjectId: TENANT_ACCESS_SUBJECT_ID }] });
        }
      },
      onSettled: () => queryClient.invalidateQueries({ queryKey: grantsKey }),
      onError: caught => toaster?.showError(caught),
    },
    queryClient,
  );
  const {
    mutateAsync: changePermissionAsync,
    isPending: permissionPending,
    variables: pendingPermission,
  } = permissionMutation;
  const permission = permissionPending && pendingPermission != null ? pendingPermission : serverPermission;

  const tenantRoleMutation = useMutation(
    {
      mutationKey: grantsKey,
      mutationFn: async (next: ArtifactAccessRole) => {
        if (artifactAccess == null || !hasArtifact || tenantId == null) {
          throw new Error('Artifact sharing is unavailable.');
        }
        if (next === 'artifact-manager') throw new Error('Tenant manager access is unavailable.');
        return artifactAccess.updateAccess({
          artifactId,
          revoke: [{ subjectId: TENANT_ACCESS_SUBJECT_ID }],
          grant: [{ subjectType: 'user', subjectId: TENANT_ACCESS_SUBJECT_ID, role: next }],
        });
      },
      onMutate: async next => {
        await queryClient.cancelQueries({ queryKey: grantsKey });
        const previous = queryClient.getQueryData<ArtifactAccessGrant[]>(grantsKey);
        queryClient.setQueryData<ArtifactAccessGrant[]>(grantsKey, current =>
          current?.map(grant => (isTenantGrant(grant) ? { ...grant, role: next } : grant)),
        );
        return { previous };
      },
      onError: (caught, _next, context) => {
        if (context?.previous != null) queryClient.setQueryData(grantsKey, context.previous);
        toaster?.showError(caught);
      },
      onSettled: () => revalidateGrantsWhenIdle(),
    },
    queryClient,
  );
  const {
    mutateAsync: changeTenantRoleAsync,
    isPending: tenantRolePending,
    variables: pendingTenantRole,
  } = tenantRoleMutation;
  const tenantRole = tenantRolePending && pendingTenantRole != null ? pendingTenantRole : serverTenantRole;

  const inviteMutation = useMutation(
    {
      mutationKey: grantsKey,
      mutationFn: async ({ users, role }: { users: DirectoryUser[]; role: ArtifactAccessRole }) => {
        if (artifactAccess == null || !hasArtifact) throw new Error('Artifact sharing is unavailable.');
        return artifactAccess.updateAccess({
          artifactId,
          grant: toUserSubjects({ users, role }),
        });
      },
      onMutate: async () => {
        await queryClient.cancelQueries({ queryKey: grantsKey });
      },
      onSettled: () => revalidateGrantsWhenIdle(),
      onError: caught => toaster?.showError(caught),
    },
    queryClient,
  );
  const { mutateAsync: inviteAsync } = inviteMutation;

  const roleMutation = useMutation(
    {
      mutationKey: grantsKey,
      mutationFn: async ({ subjectId, role }: { subjectId: string; role: ArtifactAccessRole }) => {
        if (artifactAccess == null || !hasArtifact) throw new Error('Artifact sharing is unavailable.');
        return artifactAccess.updateAccess({
          artifactId,
          revoke: [{ subjectId }],
          grant: [{ subjectType: 'user', subjectId, role }],
        });
      },
      onMutate: async ({ subjectId, role }) => {
        await queryClient.cancelQueries({ queryKey: grantsKey });
        const previous = queryClient.getQueryData<ArtifactAccessGrant[]>(grantsKey)?.find(isUserGrantFor(subjectId));
        queryClient.setQueryData<ArtifactAccessGrant[]>(grantsKey, current =>
          current?.map(grant => (isUserGrantFor(subjectId)(grant) ? { ...grant, role } : grant)),
        );
        return { previous };
      },
      onError: (caught, { subjectId }, context) => {
        const previous = context?.previous;
        if (previous != null) {
          queryClient.setQueryData<ArtifactAccessGrant[]>(grantsKey, current =>
            current?.map(grant => (isUserGrantFor(subjectId)(grant) ? previous : grant)),
          );
        }
        toaster?.showError(caught);
      },
      onSettled: () => revalidateGrantsWhenIdle(),
    },
    queryClient,
  );
  const { mutateAsync: changeRoleAsync, isPending: rolePending, variables: pendingRoleChange } = roleMutation;

  const removeMutation = useMutation(
    {
      mutationKey: grantsKey,
      mutationFn: async (subjectId: string) => {
        if (artifactAccess == null || !hasArtifact) throw new Error('Artifact sharing is unavailable.');
        await artifactAccess.updateAccess({ artifactId, revoke: [{ subjectId }] });
      },
      onMutate: async subjectId => {
        await queryClient.cancelQueries({ queryKey: grantsKey });
        const matches = isUserGrantFor(subjectId);
        const removed = queryClient.getQueryData<ArtifactAccessGrant[]>(grantsKey)?.find(matches);
        queryClient.setQueryData<ArtifactAccessGrant[]>(grantsKey, current =>
          current?.filter(grant => !matches(grant)),
        );
        return { removed };
      },
      onError: (caught, subjectId, context) => {
        const removed = context?.removed;
        if (removed != null) {
          const matches = isUserGrantFor(subjectId);
          queryClient.setQueryData<ArtifactAccessGrant[]>(grantsKey, current =>
            current == null || current.some(matches) ? current : [...current, removed],
          );
        }
        toaster?.showError(caught);
      },
      onSettled: () => revalidateGrantsWhenIdle(),
    },
    queryClient,
  );
  const { mutateAsync: removeAsync } = removeMutation;

  const shareUrl = hasArtifact && artifact != null ? buildArtifactShareHref({ artifact, routes }) : '';
  const grantsLoading = grantsEnabled && grantsQuery.isPending;
  const canChangePermission = canManage && artifactAccess != null && tenantId != null && !grantsLoading;
  const canShare = canManage && artifactAccess != null && !grantsLoading;

  const load = useCallback(async () => {
    if (!hasArtifact || server == null) return;
    setLoading(true);
    try {
      if (server.getMe != null) {
        try {
          const me = await server.getMe();
          if (me.tenantId.length > 0) setTenantId(me.tenantId);
        } catch {
          // Keep the generic tenant label when identity is unavailable.
        }
      }
      if (grantsEnabled) await refetchGrants();
    } catch (caught) {
      toaster?.showError(caught);
    } finally {
      setLoading(false);
    }
  }, [grantsEnabled, hasArtifact, refetchGrants, server, toaster]);

  const changePermission = useCallback(
    async (next: ArtifactSharePermission) => {
      if (!canChangePermission || next === permission || !hasArtifact || tenantId == null) return;
      await changePermissionAsync(next).catch(() => undefined);
    },
    [canChangePermission, changePermissionAsync, hasArtifact, permission, tenantId],
  );

  const changeTenantRole = useCallback(
    async (next: ArtifactAccessRole) => {
      if (
        !canChangePermission ||
        next === 'artifact-manager' ||
        next === tenantRole ||
        !hasArtifact ||
        tenantId == null
      )
        return;
      await changeTenantRoleAsync(next).catch(() => undefined);
    },
    [canChangePermission, changeTenantRoleAsync, hasArtifact, tenantId, tenantRole],
  );

  const invite = useCallback(
    async (users: DirectoryUser[], role: ArtifactAccessRole) => {
      if (!canShare || !hasArtifact || users.length === 0) return false;
      try {
        await inviteAsync({ users, role });
        return true;
      } catch {
        return false;
      }
    },
    [canShare, hasArtifact, inviteAsync],
  );

  const changeCollaboratorRole = useCallback(
    async ({ subjectId, role }: { subjectId: string; role: ArtifactAccessRole }) => {
      if (!canShare || !hasArtifact) return;
      const current = collaborators.find(isUserGrantFor(subjectId));
      if (current?.role === role) return;
      await changeRoleAsync({ subjectId, role }).catch(() => undefined);
    },
    [canShare, changeRoleAsync, collaborators, hasArtifact],
  );

  const removeCollaborator = useCallback(
    async (subjectId: string) => {
      if (!canShare || !hasArtifact) return;
      await removeAsync(subjectId).catch(() => undefined);
    },
    [canShare, hasArtifact, removeAsync],
  );

  const copySharedArtifactLink = useCallback(async () => {
    if (!hasArtifact || shareUrl.length === 0) return;
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      toaster?.showSuccess({
        title: 'Link copied to your clipboard',
        description:
          permission === ARTIFACT_SHARE_TENANT
            ? 'Anyone in your workspace can open this link.'
            : 'Only invited collaborators can open this link.',
      });
    } catch {
      // Clipboard access depends on the host browser and document permissions.
    }
  }, [hasArtifact, permission, shareUrl, toaster]);

  return {
    permission,
    tenantRole,
    canManage,
    permissionsLoading,
    canChangePermission,
    canShare,
    loading: loading || grantsLoading,
    shareUrl,
    copied,
    tenantId,
    owner,
    collaborators: canShare ? collaborators : [],
    updatingSubjectId: rolePending ? pendingRoleChange?.subjectId : undefined,
    load,
    changePermission,
    changeTenantRole,
    invite,
    changeCollaboratorRole,
    removeCollaborator,
    copySharedArtifactLink,
    searchUsers: artifactAccess?.searchUsers ?? (async () => ({ data: [] })),
  };
}
