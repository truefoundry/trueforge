// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeAll, describe, expect, it } from 'vitest';

import { DraftComposerActionsMenu, type DraftComposerAction } from '@/atoms/draft/DraftComposerActionsMenu.js';
import { CompactLayoutProvider } from '@/atoms/lib/CompactLayoutContext.js';

const actions: DraftComposerAction[] = [
  { id: 'attach', label: 'Add files', icon: 'paperclip', onSelect: () => undefined },
  { id: 'skills', label: 'Skills', icon: 'sparkles', submenu: <div>Skills panel</div> },
];

describe('DraftComposerActionsMenu', () => {
  beforeAll(() => {
    // jsdom lacks dialog modality, which the compact bottom sheet relies on.
    HTMLDialogElement.prototype.showModal = function showModal() {
      this.setAttribute('open', '');
    };
    HTMLDialogElement.prototype.close = function close() {
      this.removeAttribute('open');
      this.dispatchEvent(new Event('close'));
    };
  });

  it('forgets the nested panel when the parent closes the menu', () => {
    const { rerender } = render(<DraftComposerActionsMenu actions={actions} open onOpenChange={() => undefined} />);
    fireEvent.keyDown(screen.getByRole('menuitem', { name: /Skills/ }), { key: 'ArrowRight' });
    expect(screen.getByText('Skills panel')).toBeInTheDocument();

    // A nested panel closing the menu (e.g. a settings link) flips `open` without a menu callback.
    rerender(<DraftComposerActionsMenu actions={actions} open={false} onOpenChange={() => undefined} />);
    rerender(<DraftComposerActionsMenu actions={actions} open onOpenChange={() => undefined} />);

    expect(screen.queryByText('Skills panel')).not.toBeInTheDocument();
  });

  it('reopens the compact sheet on the root items after the parent closes it', () => {
    const { rerender } = render(
      <CompactLayoutProvider>
        <DraftComposerActionsMenu actions={actions} open onOpenChange={() => undefined} />
      </CompactLayoutProvider>,
    );
    fireEvent.click(screen.getByRole('menuitem', { name: /Skills/ }));
    expect(screen.getByText('Skills panel')).toBeInTheDocument();

    rerender(
      <CompactLayoutProvider>
        <DraftComposerActionsMenu actions={actions} open={false} onOpenChange={() => undefined} />
      </CompactLayoutProvider>,
    );
    rerender(
      <CompactLayoutProvider>
        <DraftComposerActionsMenu actions={actions} open onOpenChange={() => undefined} />
      </CompactLayoutProvider>,
    );

    expect(screen.queryByText('Skills panel')).not.toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: /Skills/ })).toBeInTheDocument();
  });
});
