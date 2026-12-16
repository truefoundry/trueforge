'use client';

import { useState, type ReactNode } from 'react';

import { useSessionUserSearch, type SearchUsersFn } from '../hooks/useSessionUserSearch.js';
import { Icon } from '../icons/Icon.js';
import type { DirectoryUser } from '../server/types.js';
import { cn } from './lib/cn.js';
import { auiSelectOptionClass, auiSelectTriggerClass } from './lib/selectClasses.js';
import { Avatar, AvatarFallback } from './primitives/Avatar.js';
import { Button } from './primitives/Button.js';
import { DropdownMenu, DropdownMenuItem } from './primitives/DropdownMenu.js';
import { MultiSelectInput } from './primitives/MultiSelectInput.js';
import { Skeleton } from './primitives/Skeleton.js';
import { getUserInitials } from './UserAvatar.js';

export type ShareAccessPermission = 'private' | 'tenant';

export type ShareRoleOption = {
  value: string;
  label: string;
  /** Shown under the label in the menu. */
  description?: string;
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
  onRemove,
  /** `field` is a bordered button (tenant-wide role); `inline` is plain text for per-person rows. */
  variant = 'inline',
}: {
  value: string;
  options: readonly ShareRoleOption[];
  disabled?: boolean;
  ariaLabel: string;
  onChange: (next: string) => void;
  /** Adds a "Remove access" item below the roles. */
  onRemove?: () => void;
  variant?: 'inline' | 'field';
}) {
  const selected = options.find(option => option.value === value);
  if (selected == null) {
    return (
      <Skeleton
        role="status"
        aria-busy="true"
        aria-label={ariaLabel}
        className={variant === 'field' ? 'h-8 w-24 shrink-0' : 'h-4 w-16 shrink-0'}
      />
    );
  }

  return (
    <DropdownMenu
      align="end"
      captureOutsideClick
      className="z-210 min-w-64 gap-0.5 p-1.5"
      trigger={
        <button
          type="button"
          disabled={disabled}
          aria-label={ariaLabel}
          className={
            variant === 'field'
              ? auiSelectTriggerClass(
                  'h-8 w-auto shrink-0 bg-card-bg px-3 font-medium disabled:cursor-not-allowed disabled:opacity-50',
                )
              : 'text-text-secondary hover:text-text-primary flex h-8 shrink-0 cursor-pointer items-center gap-1 text-sm disabled:cursor-not-allowed disabled:opacity-50'
          }
        >
          <span className={variant === 'field' ? 'text-text-primary text-sm' : undefined}>{selected.label}</span>
          <Icon name="chevron-down" size="1rem" className="text-text-secondary shrink-0" />
        </button>
      }
    >
      {options.map(option => (
        <button
          key={option.value}
          type="button"
          role="menuitem"
          aria-label={option.label}
          aria-current={option.value === value ? 'true' : undefined}
          className={auiSelectOptionClass(
            cn('items-start justify-between gap-3 px-2.5 py-2', option.value === value && 'bg-ghost-button-hover'),
          )}
          onClick={() => onChange(option.value)}
        >
          <span className="flex min-w-0 flex-col items-start">
            <span className={option.value === value ? 'font-semibold' : 'font-medium'}>{option.label}</span>
            {option.description == null ? null : (
              <span className="text-text-secondary text-xs">{option.description}</span>
            )}
          </span>
          <Icon name="check" className={cn('mt-0.5', option.value === value ? 'opacity-100' : 'opacity-0')} />
        </button>
      ))}
      {onRemove == null ? null : (
        <>
          <div role="separator" className="bg-border mx-1 my-1.5 h-px" />
          <DropdownMenuItem className="text-failure-bg gap-2.5 px-2.5 py-2 font-medium" onClick={onRemove}>
            <Icon name="user-minus" size="1rem" className="shrink-0" />
            Remove access
          </DropdownMenuItem>
        </>
      )}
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
          className="flex w-full cursor-pointer flex-col items-start text-left disabled:cursor-not-allowed disabled:opacity-50"
        >
          <span className="text-text-primary flex max-w-full items-center gap-1 text-sm font-medium">
            <span className="min-w-0 truncate">{selected.title}</span>
            <Icon name="chevron-down" size="1rem" className="shrink-0" />
          </span>
          <span className="text-text-secondary max-w-full truncate text-xs">{selected.description}</span>
        </button>
      }
    >
      {SHARE_PERMISSION_VALUES.map(value => {
        const copy = permissionCopy({ permission: value, tenantId });
        return (
          <button
            key={value}
            type="button"
            role="menuitem"
            aria-label={copy.title}
            aria-current={value === permission ? 'true' : undefined}
            className={auiSelectOptionClass()}
            onClick={() => onChange(value)}
          >
            <span aria-hidden className="flex min-w-0 flex-1 flex-col items-start gap-0.5 text-left">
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
}: {
  label: string;
  roleLabel?: string;
  roleSelect?: ReactNode;
}) {
  return (
    <div className="flex h-8 w-full items-center gap-2 text-sm">
      <Avatar size="sm">
        <AvatarFallback>{getUserInitials(label) || '?'}</AvatarFallback>
      </Avatar>
      <span className="text-text-primary min-w-0 flex-1 truncate">{label}</span>
      {roleSelect ?? (roleLabel == null ? null : <span className="text-text-secondary shrink-0">{roleLabel}</span>)}
    </div>
  );
}

export function InviteCollaborators({
  excludedIds,
  searchUsers,
  onInvite,
}: {
  excludedIds: ReadonlySet<string>;
  searchUsers?: SearchUsersFn;
  onInvite: (users: DirectoryUser[]) => Promise<boolean>;
}) {
  const { query, setQuery, users, loading, hasMore, loadMore } = useSessionUserSearch({
    enabled: true,
    ...(searchUsers === undefined ? {} : { searchUsers }),
  });
  const [selected, setSelected] = useState<DirectoryUser[]>([]);
  const [inviting, setInviting] = useState(false);
  const selectedIds = new Set(selected.map(user => user.id));
  const candidates = users.filter(user => !excludedIds.has(user.id) && !selectedIds.has(user.id));

  const submit = async () => {
    if (selected.length === 0 || inviting) return;
    setInviting(true);
    const ok = await onInvite(selected);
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
