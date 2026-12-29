// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import ConfirmDialog, { type ConfirmDialogProps } from '@/atoms/primitives/ConfirmDialog.js';

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute('open');
    this.dispatchEvent(new Event('close'));
  };
});

function renderDialog(props: Partial<ConfirmDialogProps> = {}) {
  render(
    <ConfirmDialog
      title="Pause chat channel?"
      description="Messages will be ignored."
      confirmLabel="Confirm"
      onCancel={vi.fn()}
      onConfirm={vi.fn()}
      {...props}
    />,
  );
  return screen.getByRole('button', { name: 'Confirm' });
}

describe('ConfirmDialog', () => {
  it('uses a destructive confirm button by default', () => {
    expect(renderDialog()).toHaveClass('bg-failure-bg');
  });

  it('uses a primary confirm button when requested', () => {
    const confirm = renderDialog({ confirmVariant: 'primary' });
    expect(confirm).toHaveClass('bg-primary-button-bg');
    expect(confirm).not.toHaveClass('bg-failure-bg');
  });
});
