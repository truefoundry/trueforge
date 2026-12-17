'use client';

import { skipToken, useMutation, useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useState } from 'react';

import { useToasterOptional } from '../containers/ToasterContainer.js';
import { buildSharedSessionHref } from '../routing/paths.js';
import { useOptionalResolvedRoutes } from '../routing/ResolvedRoutesContext.js';
import { useServerQueryClient } from '../server/queryClient.js';
import { queryKeys } from '../server/queryKeys.js';
import { useOptionalServer, useServerCapabilities } from '../server/ServerContext.js';
import type { DirectoryUser, SessionAccessGrant, SessionSubject } from '../server/types.js';
import { useCopySharedSessionLink } from './useCopySharedSessionLink.js';
import { useResourcePermissions } from './useResourcePermissions.js';

export const SESSION_SHARE_PRIVATE = 'private' as const;
export const SESSION_SHARE_TENANT = 'tenant' as const;

export type SessionSharePermission = typeof SESSION_SHARE_PRIVATE | typeof SESSION_SHARE_TENANT;

function isUserGrantFor(subjectId: string) {
  return (grant: SessionAccessGrant) => grant.subjectType === 'user' && grant.subjectId === subjectId;
}

/** Takes only the invited users from an invite response, so the response cannot undo newer tenant or removal changes. */
function mergeInvitedGrants({
  current,
  granted,
  invitedIds,
}: {
  current: SessionAccessGrant[];
  granted: SessionAccessGrant[];
  invitedIds: ReadonlySet<string>;
}): SessionAccessGrant[] {
  const isInvited = (grant: SessionAccessGrant) => grant.subjectType === 'user' && invitedIds.has(grant.subjectId);
  return [...current.filter(grant => !isInvited(grant)), ...granted.filter(isInvited)];
}

export function useShareSessionDialog(sessionId: string | null | undefined): {
  permission: SessionSharePermission;
  canManage: boolean;
  /** Tenant-wide sharing uses the tenant access grant. */
  canChangePermission: boolean;
  canShare: boolean;
  loading: boolean;
  shareUrl: string;
  copied: boolean;
  tenantId: string | undefined;
  owner: SessionSubject | undefined;
  collaborators: SessionAccessGrant[];
  load: () => Promise<void>;
  changePermission: (next: SessionSharePermission) => Promise<void>;
  invite: (users: DirectoryUser[]) => Promise<boolean>;
  removeCollaborator: (subjectId: string) => Promise<void>;
  copySharedSessionLink: () => Promise<void>;
} {
  const server = useOptionalServer();
  const queryClient = useServerQueryClient();
  const sessionAccess = server?.sessionAccess;
  const capabilities = useServerCapabilities();
  const toaster = useToasterOptional();
  const routes = useOptionalResolvedRoutes();
  const resourceIds = sessionId == null || sessionId.length === 0 ? [] : [sessionId];
  const { allows } = useResourcePermissions({ resourceType: 'session', resourceIds });
  const canManage = allows(sessionId, 'MANAGE');
  const { copied, copySharedSessionLink: copyLink } = useCopySharedSessionLink(sessionId);
  const [tenantId, setTenantId] = useState<string | undefined>();
  const [owner, setOwner] = useState<SessionSubject | undefined>();
  const [loading, setLoading] = useState(false);

  const hasSession = sessionId != null && sessionId.length > 0;
  const grantsKey = queryKeys.sessions.grants(sessionId ?? '');
  const grantsEnabled = canManage && hasSession && sessionAccess != null;
  // Access grants include tenant sharing even when user invitations are unavailable.
  const grantsQuery = useQuery(
    {
      queryKey: grantsKey,
      queryFn: grantsEnabled ? () => sessionAccess.listAccess({ sessionId }) : skipToken,
    },
    queryClient,
  );
  const { refetch: refetchGrants } = grantsQuery;
  const grants = grantsQuery.data;
  const collaborators = useMemo(() => (grants ?? []).filter(grant => grant.subjectType === 'user'), [grants]);
  const serverPermission = grants?.some(grant => grant.subjectType === 'tenant')
    ? SESSION_SHARE_TENANT
    : SESSION_SHARE_PRIVATE;

  // A failed refetch keeps the last grants on screen and only surfaces the error.
  const grantsError = grantsQuery.error;
  useEffect(() => {
    if (grantsError != null) toaster?.showError(grantsError);
  }, [grantsError, toaster]);

  // Inside onSettled the settling mutation still counts as pending, so one means it is the last grant write.
  // Re-reading while another write is in flight would show that write's pre-change state.
  const revalidateGrantsWhenIdle = () =>
    queryClient.isMutating({ mutationKey: grantsKey }) > 1
      ? undefined
      : queryClient.invalidateQueries({ queryKey: grantsKey });

  const permissionMutation = useMutation(
    {
      mutationKey: grantsKey,
      mutationFn: async (next: SessionSharePermission) => {
        if (sessionAccess == null || tenantId == null || !hasSession) {
          throw new Error('Session sharing is unavailable.');
        }
        if (next === SESSION_SHARE_TENANT) {
          await sessionAccess.grantAccess({ sessionId, subjects: [{ subjectType: 'tenant', subjectId: tenantId }] });
        } else {
          await sessionAccess.revokeAccess({ sessionId, subjectType: 'tenant', subjectId: tenantId });
        }
      },
      // Tenant grants change the list shape, so the server list is re-read; the pending
      // target stays displayed until that read lands.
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
  // While a change is in flight the toggle shows its target; once it settles, the server's grants decide.
  const permission = permissionPending && pendingPermission != null ? pendingPermission : serverPermission;

  const inviteMutation = useMutation(
    {
      mutationKey: grantsKey,
      mutationFn: async (users: DirectoryUser[]) => {
        if (sessionAccess == null || !hasSession) throw new Error('Session sharing is unavailable.');
        return sessionAccess.grantAccess({
          sessionId,
          subjects: users.map(user => ({ subjectType: 'user', subjectId: user.id })),
        });
      },
      // Cancels list reads started before the invite so their older snapshot cannot replace the granted list.
      onMutate: async () => {
        await queryClient.cancelQueries({ queryKey: grantsKey });
      },
      onSuccess: (granted, users) => {
        const invitedIds = new Set(users.map(user => user.id));
        queryClient.setQueryData<SessionAccessGrant[]>(grantsKey, current =>
          current == null ? undefined : mergeInvitedGrants({ current, granted, invitedIds }),
        );
      },
      onSettled: () => revalidateGrantsWhenIdle(),
      onError: caught => toaster?.showError(caught),
    },
    queryClient,
  );
  const { mutateAsync: inviteAsync } = inviteMutation;

  const removeMutation = useMutation(
    {
      mutationKey: grantsKey,
      mutationFn: async (subjectId: string) => {
        if (sessionAccess == null || !hasSession) throw new Error('Session sharing is unavailable.');
        await sessionAccess.revokeAccess({ sessionId, subjectType: 'user', subjectId });
      },
      onMutate: async subjectId => {
        await queryClient.cancelQueries({ queryKey: grantsKey });
        const matches = isUserGrantFor(subjectId);
        const removed = queryClient.getQueryData<SessionAccessGrant[]>(grantsKey)?.find(matches);
        queryClient.setQueryData<SessionAccessGrant[]>(grantsKey, current => current?.filter(grant => !matches(grant)));
        return { removed };
      },
      // Restores only this grant, so a failed revoke does not resurrect peers removed concurrently.
      onError: (caught, subjectId, context) => {
        const removed = context?.removed;
        if (removed != null) {
          const matches = isUserGrantFor(subjectId);
          queryClient.setQueryData<SessionAccessGrant[]>(grantsKey, current =>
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

  const shareUrl = hasSession ? buildSharedSessionHref({ sessionId, routes }) : '';
  const canChangePermission = canManage && sessionAccess != null && tenantId != null;
  // Absent until capabilities settle; hide invite so the field does not flash in.
  const canShareWithUsers = capabilities?.sessionSharing.granularity === 'subject';
  const canShare = canManage && sessionAccess != null && canShareWithUsers;

  const load = useCallback(async () => {
    if (!hasSession || server == null) return;
    setLoading(true);
    try {
      const session = await server.getSession({ sessionId });
      setOwner(session.createdBy);
      if (server.getMe != null) {
        try {
          const me = await server.getMe();
          if (me.tenantId.length > 0) setTenantId(me.tenantId);
        } catch {
          // Keep the generic tenant label when identity is unavailable.
        }
      }
      // Re-fetch on every open so external grant/revoke changes are visible.
      if (grantsEnabled) await refetchGrants();
    } catch (caught) {
      toaster?.showError(caught);
    } finally {
      setLoading(false);
    }
  }, [grantsEnabled, hasSession, refetchGrants, server, sessionId, toaster]);

  const changePermission = useCallback(
    async (next: SessionSharePermission) => {
      if (!canChangePermission || next === permission || !hasSession || sessionAccess == null || tenantId == null) {
        return;
      }
      // Errors are already toasted by the mutation; the displayed permission reverts on its own.
      await changePermissionAsync(next).catch(() => undefined);
    },
    [canChangePermission, changePermissionAsync, hasSession, permission, sessionAccess, tenantId],
  );

  const invite = useCallback(
    async (users: DirectoryUser[]) => {
      if (!canShare || !hasSession || sessionAccess == null || users.length === 0) return false;
      try {
        await inviteAsync(users);
        return true;
      } catch {
        return false;
      }
    },
    [canShare, hasSession, inviteAsync, sessionAccess],
  );

  const removeCollaborator = useCallback(
    async (subjectId: string) => {
      if (!canShare || !hasSession || sessionAccess == null) return;
      await removeAsync(subjectId).catch(() => undefined);
    },
    [canShare, hasSession, removeAsync, sessionAccess],
  );

  const copySharedSessionLink = useCallback(async () => {
    if (!(await copyLink())) return;
    toaster?.showSuccess({
      title: 'Link copied to your clipboard',
      description:
        permission === SESSION_SHARE_TENANT
          ? 'Anyone in your workspace can open this link.'
          : 'Only invited collaborators can open this link.',
    });
  }, [copyLink, permission, toaster]);

  return {
    permission,
    canManage,
    canChangePermission,
    canShare,
    loading,
    shareUrl,
    copied,
    tenantId,
    owner,
    collaborators: canShare ? collaborators : [],
    load,
    changePermission,
    invite,
    removeCollaborator,
    copySharedSessionLink,
  };
}
