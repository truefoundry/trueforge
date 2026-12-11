'use client';

import type { SearchUsersFn } from '../hooks/useSessionUserSearch.js';
import { Icon } from '../icons/Icon.js';
import type { DirectoryUser } from '../server/types.js';
import { auiInputClass } from './lib/inputClasses.js';
import { Button } from './primitives/Button.js';
import {
  AccessSelector,
  InviteCollaborators,
  PersonRow,
  RoleSelect,
  type ShareAccessPermission,
  type ShareRoleOption,
} from './sharePermissionsParts.js';

export type { ShareAccessPermission, ShareRoleOption } from './sharePermissionsParts.js';

export type ShareCollaborator = {
  subjectId: string;
  displayName: string | null;
  email: string | null;
  role?: string;
};

export type ShareOwner = {
  id: string;
  displayName: string;
};

export type SharePermissionsContentProps = {
  title?: string;
  permission: ShareAccessPermission;
  tenantId: string | undefined;
  canChangePermission: boolean;
  canShare: boolean;
  loading: boolean;
  owner: ShareOwner | undefined;
  ownerIsCurrentUser: boolean;
  collaborators: readonly ShareCollaborator[];
  shareUrl: string;
  copied: boolean;
  showShareUrl: boolean;
  /** Static collaborator role label when role dropdowns are not used (e.g. sessions today). */
  collaboratorRoleLabel?: string;
  roleOptions?: readonly ShareRoleOption[];
  tenantRoleOptions?: readonly ShareRoleOption[];
  tenantRole?: string;
  inviteDefaultRole?: string;
  updatingSubjectId?: string;
  searchUsers?: SearchUsersFn;
  accessAriaLabel?: string;
  onPermissionChange: (next: ShareAccessPermission) => void;
  onTenantRoleChange?: (next: string) => void;
  onInvite: (users: DirectoryUser[], role: string | undefined) => Promise<boolean>;
  onCollaboratorRoleChange?: (subjectId: string, role: string) => void;
  onRemoveCollaborator: (subjectId: string) => void;
  onCopyLink: () => void;
};

export function SharePermissionsContent({
  title = 'Change permissions',
  permission,
  tenantId,
  canChangePermission,
  canShare,
  loading,
  owner,
  ownerIsCurrentUser,
  collaborators,
  shareUrl,
  copied,
  showShareUrl,
  collaboratorRoleLabel = 'Can access',
  roleOptions,
  tenantRoleOptions,
  tenantRole,
  inviteDefaultRole,
  updatingSubjectId,
  searchUsers,
  accessAriaLabel = 'Sharing',
  onPermissionChange,
  onTenantRoleChange,
  onInvite,
  onCollaboratorRoleChange,
  onRemoveCollaborator,
  onCopyLink,
}: SharePermissionsContentProps) {
  const excludedIds = new Set([...collaborators.map(grant => grant.subjectId), ...(owner == null ? [] : [owner.id])]);
  const resolvedTenantRoleOptions = tenantRoleOptions ?? roleOptions;
  const showTenantRole =
    permission === 'tenant' && resolvedTenantRoleOptions != null && tenantRole != null && onTenantRoleChange != null;

  return (
    <>
      <div className="flex w-full items-center gap-2">
        <Icon name="user-cog" size="1.25rem" className="text-text-primary shrink-0" />
        <p className="text-text-primary min-w-0 flex-1 text-base font-semibold">{title}</p>
      </div>
      <div className="flex w-full items-center gap-2">
        <div className="min-w-0 flex-1">
          <AccessSelector
            permission={permission}
            tenantId={tenantId}
            disabled={!canChangePermission || loading}
            onChange={onPermissionChange}
            accessAriaLabel={accessAriaLabel}
          />
        </div>
        {showTenantRole ? (
          <RoleSelect
            value={tenantRole}
            options={resolvedTenantRoleOptions}
            disabled={!canChangePermission || loading}
            ariaLabel="Tenant access role"
            size="field"
            onChange={onTenantRoleChange}
          />
        ) : null}
      </div>
      {canShare ? (
        <InviteCollaborators
          excludedIds={excludedIds}
          {...(roleOptions === undefined ? {} : { roleOptions })}
          {...(inviteDefaultRole === undefined ? {} : { defaultRole: inviteDefaultRole })}
          {...(searchUsers === undefined ? {} : { searchUsers })}
          onInvite={onInvite}
        />
      ) : null}
      {collaborators.length > 0 || owner != null ? (
        <div className="flex w-full flex-col gap-1">
          {owner == null ? null : (
            <PersonRow
              label={ownerIsCurrentUser ? `${owner.displayName} (you)` : owner.displayName}
              roleLabel="Owner"
            />
          )}
          {collaborators.map(grant => {
            const label = grant.displayName ?? grant.email ?? grant.subjectId;
            const roleValue = grant.role;
            const canEditRole =
              canShare && roleOptions != null && roleValue != null && onCollaboratorRoleChange != null;
            return (
              <PersonRow
                key={grant.subjectId}
                label={label}
                {...(canEditRole
                  ? {
                      roleSelect: (
                        <RoleSelect
                          value={roleValue}
                          options={roleOptions}
                          disabled={updatingSubjectId === grant.subjectId}
                          ariaLabel={`Access role for ${label}`}
                          onChange={next => onCollaboratorRoleChange(grant.subjectId, next)}
                        />
                      ),
                    }
                  : { roleLabel: collaboratorRoleLabel })}
                {...(canShare
                  ? {
                      action: {
                        label: `Remove ${label}`,
                        onClick: () => onRemoveCollaborator(grant.subjectId),
                      },
                    }
                  : {})}
              />
            );
          })}
        </div>
      ) : null}
      {showShareUrl ? (
        <>
          <div role="separator" className="bg-border h-px w-full" />
          <div className="flex w-full items-center gap-2">
            <Icon name="link" size="1rem" className="text-text-primary shrink-0" />
            <p className="text-text-primary min-w-0 flex-1 text-sm font-semibold">Share URL</p>
          </div>
          <div className="flex h-8 w-full items-center gap-2">
            <input
              readOnly
              value={shareUrl}
              aria-label="Share URL"
              className={auiInputClass('h-8 min-w-0 flex-1 px-3.5 text-[0.8125rem]')}
            />
            <Button.Primary
              type="button"
              size="large"
              className="h-8 shrink-0 rounded px-2.5 text-xs"
              onClick={onCopyLink}
            >
              <Icon name={copied ? 'check' : 'copy'} size="0.875rem" />
              {copied ? 'Copied' : 'Copy'}
            </Button.Primary>
          </div>
        </>
      ) : null}
    </>
  );
}
