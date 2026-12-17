// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { SharePermissionsContent, type SharePermissionsContentProps } from '@/atoms/SharePermissionsContent.js';
import { SlotsProvider } from '@/theme/SlotsProvider.js';

const roleOptions = [
  { value: 'editor', label: 'Can edit' },
  { value: 'viewer', label: 'Can view' },
];

function renderContent(overrides: Partial<SharePermissionsContentProps> = {}) {
  const props: SharePermissionsContentProps = {
    permission: 'private',
    tenantId: 'acme',
    canChangePermission: true,
    canShare: true,
    loading: false,
    owner: undefined,
    ownerIsCurrentUser: false,
    collaborators: [{ subjectId: 'u1', displayName: 'Alice', email: null, role: 'editor' }],
    shareUrl: 'https://example.com/share',
    copied: false,
    showShareUrl: false,
    onPermissionChange: vi.fn(),
    onInvite: vi.fn(async () => true),
    onRemoveCollaborator: vi.fn(),
    onCopyLink: vi.fn(),
    ...overrides,
  };
  render(
    <SlotsProvider>
      <SharePermissionsContent {...props} />
    </SlotsProvider>,
  );
  return props;
}

describe('SharePermissionsContent collaborator roles', () => {
  it('shows each collaborator role label when the viewer cannot share', () => {
    renderContent({ canShare: false, roleOptions });

    expect(screen.getByText('Can edit')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Access role for Alice' })).not.toBeInTheDocument();
  });

  it('shows a placeholder instead of the first option when the role is not in the options', () => {
    const onCollaboratorRoleChange = vi.fn();
    renderContent({
      roleOptions,
      onCollaboratorRoleChange,
      collaborators: [{ subjectId: 'u1', displayName: 'Alice', email: null, role: 'owner' }],
    });

    expect(screen.getByRole('status', { name: 'Access role for Alice' })).toHaveAttribute('aria-busy', 'true');
    expect(screen.queryByText('Can edit')).not.toBeInTheDocument();
    expect(onCollaboratorRoleChange).not.toHaveBeenCalled();
  });

  it('keeps Remove access reachable when role options are empty', () => {
    const { onRemoveCollaborator } = renderContent({ roleOptions: [], onCollaboratorRoleChange: vi.fn() });

    fireEvent.click(screen.getByRole('button', { name: 'Access role for Alice' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove access' }));

    expect(onRemoveCollaborator).toHaveBeenCalledWith('u1');
  });
});
