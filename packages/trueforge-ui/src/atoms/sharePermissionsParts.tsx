'use client';

import { useState, type ReactNode } from 'react';

import { useSessionUserSearch, type SearchUsersFn } from '../hooks/useSessionUserSearch.js';
import { Icon } from '../icons/Icon.js';
import type { DirectoryUser } from '../server/types.js';
import { cn } from './lib/cn.js';
import { auiSelectOptionClass, auiSelectTriggerClass } from './lib/selectClasses.js';
import { Avatar, AvatarFallback } from './primitives/Avatar.js';
import { Button } from './primitives/Button.js';
import { DropdownMenu } from './primitives/DropdownMenu.js';
import { MultiSelectInput } from './primitives/MultiSelectInput.js';
import { getUserInitials } from './UserAvatar.js';

export type ShareAccessPermission = 'private' | 'tenant';

export type ShareRoleOption = {
  value: string;
  label: string;
};

const SHARE_PERMISSIONS: Record<ShareAccessPermission, { title: string; description: string }> = {
  private: { title: 'Restricted', description: 'Only people with access can open' },
  tenant: { title: 'Everyone within this tenant', description: 'Everyone has access' },
};

const SHARE_PERMISSION_VALUES: readonly ShareAccessPermission[] = ['private', 'tenant'];

function permissionCopy({
  permission,
  tenantId,
}: {
  permission: ShareAccessPermission;
  tenantId: string | undefined;
}): { title: string; description: string } {
  if (permission === 'tenant' && tenantId != null && tenantId.length > 0) {
    return { title: `Everyone within ${tenantId}`, description: SHARE_PERMISSIONS.tenant.description };
  }
  return SHARE_PERMISSIONS[permission];
}

export function RoleSelect({
  value,
  options,
  disabled,
  ariaLabel,
  onChange,
  /** Wider trigger for invite/tenant rows; compact for per-user rows. */
  size = 'compact',
}: {
  value: string;
  options: readonly ShareRoleOption[];
  disabled?: boolean;
  ariaLabel: string;
  onChange: (next: string) => void;
  size?: 'compact' | 'field';
}) {
  const selected = options.find(option => option.value === value) ?? options[0];
  if (selected == null) return null;

  return (
    <DropdownMenu
      align="end"
      captureOutsideClick
      className="z-210 min-w-40 gap-1 p-1"
      trigger={
        <button
          type="button"
          disabled={disabled}
          aria-label={ariaLabel}
          className={auiSelectTriggerClass(
            cn(
              'h-8 w-auto shrink-0 bg-secondary-bg disabled:cursor-not-allowed disabled:opacity-50',
              size === 'field' ? 'px-3' : 'px-2.5',
            ),
          )}
        >
          <span className="text-text-primary text-sm font-semibold">{selected.label}</span>
          <Icon name="chevron-down" size="1rem" className="text-text-secondary shrink-0" />
        </button>
      }
    >
      {options.map(option => (
        <button
          key={option.value}
          type="button"
          role="option"
          aria-label={option.label}
          aria-selected={option.value === value}
          className={auiSelectOptionClass()}
          onClick={() => onChange(option.value)}
        >
          <span className="font-semibold">{option.label}</span>
          <Icon name="check" className={option.value === value ? 'opacity-100' : 'opacity-0'} />
        </button>
      ))}
    </DropdownMenu>
  );
}

export function AccessSelector({
  permission,
  tenantId,
  disabled,
  onChange,
  accessAriaLabel,
}: {
  permission: ShareAccessPermission;
  tenantId: string | undefined;
  disabled: boolean;
  onChange: (next: ShareAccessPermission) => void;
  accessAriaLabel: string;
}) {
  const selected = permissionCopy({ permission, tenantId });

  return (
    <DropdownMenu
      align="start"
      captureOutsideClick
      containerClassName="w-full"
      className="z-210 w-108 gap-1 p-1"
      trigger={
        <button
          type="button"
          disabled={disabled}
          aria-label={accessAriaLabel}
          className={auiSelectTriggerClass(
            'h-auto w-full bg-secondary-bg px-4 py-1.75 disabled:cursor-not-allowed disabled:opacity-50',
          )}
        >
          <span className="flex min-w-0 items-center gap-2">
            <Icon name="check" size="1rem" className="text-text-primary shrink-0" />
            <span className="flex min-w-0 items-baseline gap-2 text-sm">
              <span className="text-text-primary font-semibold">{selected.title}</span>
              <span className="text-text-secondary truncate">{selected.description}</span>
            </span>
          </span>
          <Icon name="chevron-down" size="1rem" className="text-text-secondary shrink-0" />
        </button>
      }
    >
      {SHARE_PERMISSION_VALUES.map(value => {
        const copy = permissionCopy({ permission: value, tenantId });
        return (
          <button
            key={value}
            type="button"
            role="option"
            aria-label={copy.title}
            aria-selected={value === permission}
            className={auiSelectOptionClass()}
            onClick={() => onChange(value)}
          >
            <span aria-hidden className="flex min-w-0 flex-1 items-baseline gap-2">
              <span className="font-semibold">{copy.title}</span>
              <span className="text-text-secondary truncate">{copy.description}</span>
            </span>
            <Icon name="check" className={value === permission ? 'opacity-100' : 'opacity-0'} />
          </button>
        );
      })}
    </DropdownMenu>
  );
}

export function PersonRow({
  label,
  roleLabel,
  roleSelect,
  action,
}: {
  label: string;
  roleLabel?: string;
  roleSelect?: ReactNode;
  action?: { label: string; onClick: () => void };
}) {
  return (
    <div className="flex h-8 w-full items-center gap-2 text-sm">
      <Avatar size="sm">
        <AvatarFallback>{getUserInitials(label) || '?'}</AvatarFallback>
      </Avatar>
      <span className="text-text-primary min-w-0 flex-1 truncate">{label}</span>
      {roleSelect ?? (roleLabel == null ? null : <span className="text-text-secondary shrink-0">{roleLabel}</span>)}
      {action == null ? null : (
        <button
          type="button"
          aria-label={action.label}
          title={action.label}
          className="text-text-secondary hover:text-text-primary shrink-0 cursor-pointer"
          onClick={action.onClick}
        >
          <Icon name="xmark" size="0.875rem" />
        </button>
      )}
    </div>
  );
}

export function InviteCollaborators({
  excludedIds,
  roleOptions,
  defaultRole,
  searchUsers,
  onInvite,
}: {
  excludedIds: ReadonlySet<string>;
  roleOptions?: readonly ShareRoleOption[];
  defaultRole?: string;
  searchUsers?: SearchUsersFn;
  onInvite: (users: DirectoryUser[], role: string | undefined) => Promise<boolean>;
}) {
  const { query, setQuery, users, loading, hasMore, loadMore } = useSessionUserSearch({
    enabled: true,
    ...(searchUsers === undefined ? {} : { searchUsers }),
  });
  const [selected, setSelected] = useState<DirectoryUser[]>([]);
  const [inviteRole, setInviteRole] = useState(defaultRole ?? roleOptions?.[0]?.value ?? '');
  const [inviting, setInviting] = useState(false);
  const selectedIds = new Set(selected.map(user => user.id));
  const candidates = users.filter(user => !excludedIds.has(user.id) && !selectedIds.has(user.id));

  const submit = async () => {
    if (selected.length === 0 || inviting) return;
    setInviting(true);
    const ok = await onInvite(selected, roleOptions == null ? undefined : inviteRole);
    setInviting(false);
    if (ok) {
      setSelected([]);
      setQuery('');
    }
  };

  const handleSelect = (user: DirectoryUser) => {
    setSelected(current => [...current, user]);
    setQuery('');
  };

  const handleRemove = (user: DirectoryUser) => {
    setSelected(current => current.filter(item => item.id !== user.id));
  };

  return (
    <div className="flex w-full items-start gap-2">
      <MultiSelectInput
        selected={selected}
        options={candidates}
        getKey={user => user.id}
        getLabel={user => user.displayName}
        renderOption={user => (
          <span className="flex min-w-0 flex-1 items-baseline gap-2">
            <span className="font-semibold">{user.displayName}</span>
            {user.email == null ? null : <span className="text-text-secondary truncate">{user.email}</span>}
          </span>
        )}
        onRemove={handleRemove}
        onSelect={handleSelect}
        query={query}
        onQueryChange={setQuery}
        placeholder="Add people by name or email"
        aria-label="Search users"
        optionsLabel="Matching users"
        noDataPlaceholder={loading ? undefined : 'No matching users'}
        menuFooter={
          hasMore ? (
            <button
              type="button"
              className="text-text-secondary hover:text-text-primary cursor-pointer px-2 py-1.5 text-left text-sm"
              disabled={loading}
              onClick={loadMore}
            >
              {loading ? 'Loading…' : 'Load more'}
            </button>
          ) : null
        }
        className="min-w-0 flex-1"
      />
      {roleOptions == null ? null : (
        <RoleSelect
          value={inviteRole}
          options={roleOptions}
          ariaLabel="Invite access role"
          size="field"
          onChange={setInviteRole}
        />
      )}
      <Button.Primary
        type="button"
        size="large"
        className="h-8 shrink-0 rounded px-2.5 text-xs"
        disabled={selected.length === 0 || inviting}
        onClick={() => {
          void submit();
        }}
      >
        <Icon name="users" size="0.875rem" />
        Add
      </Button.Primary>
    </div>
  );
}
