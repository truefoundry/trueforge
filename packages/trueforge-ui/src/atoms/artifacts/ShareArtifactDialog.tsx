'use client';

import { useCallback, useEffect, useRef, type ReactNode } from 'react';

import { useTrackAnalytics } from '../../analytics/AnalyticsProvider.js';
import { AnalyticsEvents } from '../../analytics/events.js';
import { useOptionalCurrentUser } from '../../contexts/CurrentUserContext.js';
import {
  ARTIFACT_SHARE_TENANT,
  useShareArtifactDialog,
  type ArtifactSharePermission,
} from '../../hooks/useShareArtifactDialog.js';
import type { Artifact, ArtifactAccessRole, DirectoryUser } from '../../server/types.js';
import { Dialog, DialogContent } from '../primitives/Dialog.js';
import { DropdownMenu } from '../primitives/DropdownMenu.js';
import { SharePermissionsContent, type ShareRoleOption } from '../SharePermissionsContent.js';

export type ShareArtifactDialogProps = {
  artifact: Artifact;
  /** When set, the panel anchors to this control like session share. Without it, a centered dialog is used. */
  trigger?: ReactNode;
  /** Controlled open. A parent menu unmounts its items on click, so it cannot host this popup. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
};

const ARTIFACT_ROLE_OPTIONS: readonly ShareRoleOption[] = [
  { value: 'artifact-viewer', label: 'Can view' },
  { value: 'artifact-editor', label: 'Can edit' },
  { value: 'artifact-manager', label: 'Can manage' },
];

const ARTIFACT_TENANT_ROLE_OPTIONS: readonly ShareRoleOption[] = [
  { value: 'artifact-viewer', label: 'Can view' },
  { value: 'artifact-editor', label: 'Can edit' },
];

function isArtifactAccessRole(value: string): value is ArtifactAccessRole {
  return value === 'artifact-viewer' || value === 'artifact-editor' || value === 'artifact-manager';
}

export function ShareArtifactDialog({ artifact, trigger, open, onOpenChange }: ShareArtifactDialogProps) {
  const {
    permission,
    tenantRole,
    canChangePermission,
    canShare,
    loading,
    shareUrl,
    copied,
    tenantId,
    owner,
    collaborators,
    updatingSubjectId,
    load,
    changePermission,
    changeTenantRole,
    invite,
    changeCollaboratorRole,
    removeCollaborator,
    copySharedArtifactLink,
    searchUsers,
  } = useShareArtifactDialog(artifact);
  const track = useTrackAnalytics();
  const currentUser = useOptionalCurrentUser();
  const ownerIsCurrentUser = owner != null && currentUser?.subjectId === owner.id;
  const loadedOpen = useRef(false);
  const anchored = trigger != null;
  const dialogOpen = open ?? false;

  const loadShareDialog = useCallback(async () => {
    track(AnalyticsEvents.Artifact.SHARE_OPENED, { artifact_id: artifact.id });
    await load();
  }, [artifact.id, load, track]);

  useEffect(() => {
    if (open !== true) {
      loadedOpen.current = false;
      return;
    }
    if (loadedOpen.current) return;
    loadedOpen.current = true;
    loadShareDialog().catch(() => undefined);
  }, [loadShareDialog, open]);

  const handleOpenChange = (next: boolean) => {
    onOpenChange?.(next);
    if (next && open === undefined) {
      loadShareDialog().catch(() => undefined);
    }
  };

  const handlePermissionChange = async (next: ArtifactSharePermission) => {
    track(AnalyticsEvents.Artifact.SHARE_PERMISSION_CHANGED, {
      artifact_id: artifact.id,
      permission: next,
    });
    await changePermission(next);
  };

  const handleTenantRoleChange = async (next: string) => {
    if (!isArtifactAccessRole(next) || next === 'artifact-manager') return;
    track(AnalyticsEvents.Artifact.SHARE_ROLE_CHANGED, {
      artifact_id: artifact.id,
      subject_type: 'tenant',
      role: next,
    });
    await changeTenantRole(next);
  };

  const handleInvite = async (users: DirectoryUser[], role: string | undefined) => {
    const inviteRole = role != null && isArtifactAccessRole(role) ? role : 'artifact-viewer';
    const ok = await invite(users, inviteRole);
    if (ok) {
      track(AnalyticsEvents.Artifact.SHARE_COLLABORATORS_INVITED, {
        artifact_id: artifact.id,
        count: users.length,
        role: inviteRole,
      });
    }
    return ok;
  };

  const handleCollaboratorRoleChange = async (subjectId: string, role: string) => {
    if (!isArtifactAccessRole(role)) return;
    track(AnalyticsEvents.Artifact.SHARE_ROLE_CHANGED, {
      artifact_id: artifact.id,
      subject_type: 'user',
      subject_id: subjectId,
      role,
    });
    await changeCollaboratorRole(subjectId, role);
  };

  const handleRemoveCollaborator = async (subjectId: string) => {
    track(AnalyticsEvents.Artifact.SHARE_COLLABORATOR_REMOVED, { artifact_id: artifact.id });
    await removeCollaborator(subjectId);
  };

  const handleCopyLink = async () => {
    track(AnalyticsEvents.Artifact.SHARE_LINK_COPIED, {
      artifact_id: artifact.id,
      permission,
    });
    await copySharedArtifactLink();
  };

  const content = (
    <SharePermissionsContent
      title={`Share "${artifact.name}"`}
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
      showShareUrl={permission === ARTIFACT_SHARE_TENANT || collaborators.length > 0}
      roleOptions={ARTIFACT_ROLE_OPTIONS}
      tenantRoleOptions={ARTIFACT_TENANT_ROLE_OPTIONS}
      tenantRole={tenantRole}
      inviteDefaultRole="artifact-viewer"
      {...(updatingSubjectId === undefined ? {} : { updatingSubjectId })}
      searchUsers={searchUsers}
      accessAriaLabel="Artifact sharing"
      onPermissionChange={handlePermissionChange}
      onTenantRoleChange={handleTenantRoleChange}
      onInvite={handleInvite}
      onCollaboratorRoleChange={handleCollaboratorRoleChange}
      onRemoveCollaborator={handleRemoveCollaborator}
      onCopyLink={handleCopyLink}
    />
  );

  if (anchored) {
    return (
      <DropdownMenu
        trigger={trigger}
        align="end"
        closeOnClick={false}
        open={open}
        onOpenChange={handleOpenChange}
        className="w-120 gap-5 rounded-[0.75rem] p-6 shadow-xs"
      >
        {content}
      </DropdownMenu>
    );
  }

  return (
    <Dialog
      open={dialogOpen}
      onOpenChange={handleOpenChange}
      aria-label={`Share ${artifact.name}`}
      className="max-w-xl"
    >
      <DialogContent className="gap-5">{content}</DialogContent>
    </Dialog>
  );
}

declare module '../../theme/SlotsProvider.js' {
  interface AtomSlots {
    ShareArtifactDialog: typeof ShareArtifactDialog;
  }
}
