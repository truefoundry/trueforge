'use client';

import { useEffect, useRef, type ReactNode } from 'react';

import { useTrackAnalytics } from '../analytics/AnalyticsProvider.js';
import { AnalyticsEvents } from '../analytics/events.js';
import { useOptionalCurrentUser } from '../contexts/CurrentUserContext.js';
import { SESSION_SHARE_PRIVATE, SESSION_SHARE_TENANT, useShareSessionDialog } from '../hooks/useShareSessionDialog.js';
import type { DirectoryUser } from '../server/types.js';
import { DropdownMenu } from './primitives/DropdownMenu.js';
import { SharePermissionsContent } from './SharePermissionsContent.js';

export type ShareSessionDialogProps = {
  sessionId: string;
  trigger: ReactNode;
  /** Controlled open. A parent menu unmounts its items on click, so it cannot host this popup. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
};

export function ShareSessionDialog({ sessionId, trigger, open, onOpenChange }: ShareSessionDialogProps) {
  const {
    permission,
    canChangePermission,
    canShare,
    loading,
    shareUrl,
    copied,
    tenantId,
    owner,
    collaborators,
    load,
    changePermission,
    invite,
    removeCollaborator,
    copySharedSessionLink,
  } = useShareSessionDialog(sessionId);
  const track = useTrackAnalytics();
  const currentUser = useOptionalCurrentUser();
  const ownerIsCurrentUser = owner != null && currentUser?.subjectId === owner.id;
  // A parent that mounts this already open never fires the menu's own open event.
  const loadedOpen = useRef(false);

  useEffect(() => {
    if (open !== true) {
      loadedOpen.current = false;
      return;
    }
    if (loadedOpen.current) return;
    loadedOpen.current = true;
    track(AnalyticsEvents.Session.SHARE_OPENED, { session_id: sessionId });
    void load();
  }, [load, open, sessionId, track]);

  const handleOpenChange = (next: boolean) => {
    onOpenChange?.(next);
    if (next && open === undefined) {
      track(AnalyticsEvents.Session.SHARE_OPENED, { session_id: sessionId });
      void load();
    }
  };

  const handlePermissionChange = (next: typeof SESSION_SHARE_PRIVATE | typeof SESSION_SHARE_TENANT) => {
    track(AnalyticsEvents.Session.SHARE_PERMISSION_CHANGED, { session_id: sessionId, permission: next });
    void changePermission(next);
  };

  const handleInvite = async (users: DirectoryUser[]) => {
    const ok = await invite(users);
    if (ok) {
      track(AnalyticsEvents.Session.SHARE_COLLABORATORS_INVITED, {
        session_id: sessionId,
        count: users.length,
      });
    }
    return ok;
  };

  const handleRemoveCollaborator = (subjectId: string) => {
    track(AnalyticsEvents.Session.SHARE_COLLABORATOR_REMOVED, { session_id: sessionId });
    void removeCollaborator(subjectId);
  };

  const handleCopyLink = () => {
    track(AnalyticsEvents.Session.SHARE_LINK_COPIED, {
      session_id: sessionId,
      permission,
    });
    void copySharedSessionLink();
  };

  return (
    <DropdownMenu
      trigger={trigger}
      align="end"
      closeOnClick={false}
      open={open}
      onOpenChange={handleOpenChange}
      className="w-120 gap-5 rounded-[0.75rem] p-6 shadow-xs"
    >
      <SharePermissionsContent
        permission={permission}
        tenantId={tenantId}
        canChangePermission={canChangePermission}
        canShare={canShare}
        loading={loading}
        owner={owner}
        ownerIsCurrentUser={ownerIsCurrentUser}
        collaborators={collaborators}
        shareUrl={shareUrl}
        copied={copied}
        showShareUrl={permission === SESSION_SHARE_TENANT || collaborators.length > 0}
        accessAriaLabel="Session sharing"
        onPermissionChange={handlePermissionChange}
        onInvite={async (users, _role) => handleInvite(users)}
        onRemoveCollaborator={handleRemoveCollaborator}
        onCopyLink={handleCopyLink}
      />
    </DropdownMenu>
  );
}

declare module '../theme/SlotsProvider.js' {
  interface AtomSlots {
    ShareSessionDialog: typeof ShareSessionDialog;
  }
}
