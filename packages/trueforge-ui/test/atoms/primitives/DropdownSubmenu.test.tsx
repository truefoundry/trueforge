import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { DropdownMenuItem } from '@/atoms/primitives/DropdownMenu.js';
import { DropdownSubmenu } from '@/atoms/primitives/DropdownSubmenu.js';

describe('DropdownSubmenu', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('opens beside the enclosing menu edge, not the row inset by the menu padding', () => {
    // Menu spans x 100–300; its rows are inset 12px on each side, so the row ends at x 288.
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      if (this.getAttribute('role') === 'menu') return new DOMRect(100, 200, 200, 100);
      return new DOMRect(112, 200, 176, 32);
    });

    render(
      <div role="menu">
        <DropdownSubmenu trigger={<DropdownMenuItem>Environment</DropdownMenuItem>}>
          <div>Panel body</div>
        </DropdownSubmenu>
      </div>,
    );

    fireEvent.keyDown(screen.getByRole('menuitem', { name: 'Environment' }), { key: 'ArrowRight' });

    const panel = screen.getByText('Panel body').closest('[role="menu"]');
    expect(panel).toHaveStyle({ left: '304px' });
  });
});
