import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { DropdownMenu, DropdownMenuItem } from '@/atoms/primitives/DropdownMenu.js';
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

  it('keeps the submenu gap when opened during the parent menu scale-in animation', () => {
    // Parent menu resting box is x 100-300 (offsetWidth 200), scaled at 0.96 around center -> x 104-296 (width 192).
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) {
      return this.getAttribute('role') === 'menu' && this.contains(screen.getByRole('menuitem', { name: 'Skills' }))
        ? 200
        : 0;
    });
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      if (this.getAttribute('role') === 'menu') return new DOMRect(104, 202, 192, 96);
      return new DOMRect(116, 202, 168, 30);
    });

    render(
      <div role="menu">
        <DropdownSubmenu open trigger={<DropdownMenuItem>Skills</DropdownMenuItem>}>
          <div>Skills body</div>
        </DropdownSubmenu>
      </div>,
    );

    const panel = screen.getByText('Skills body').closest('[role="menu"]');
    expect(panel).toHaveStyle({ left: '304px' });
  });

  it('keeps the resting top and left for an upward translateY(-100%) menu mid-scale-in', () => {
    // Fixed menu at top: 500px, left: 100px with translateY(-100%) and 200x200 layout box has resting
    // box (100, 300)-(300, 500). At scale 0.96 (applied before translateY(-100%)), visual menu top is
    // 500 + 100 - 0.96 * 300 = 312 and a row at local y=120 sits at 500 + 100 + 0.96 * (120 - 300) = 427.2.
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) {
      return this.getAttribute('role') === 'menu' && this.contains(screen.getByRole('menuitem', { name: 'Skills' }))
        ? 200
        : 0;
    });
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return this.getAttribute('role') === 'menu' && this.contains(screen.getByRole('menuitem', { name: 'Skills' }))
        ? 200
        : 0;
    });
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      if (this.getAttribute('role') === 'menu') return new DOMRect(104, 312, 192, 192);
      return new DOMRect(116, 427.2, 168, 30);
    });

    render(
      <div role="menu" style={{ top: '500px', left: '100px', transform: 'translateY(-100%)' }}>
        <DropdownSubmenu open trigger={<DropdownMenuItem>Skills</DropdownMenuItem>}>
          <div>Skills body</div>
        </DropdownSubmenu>
      </div>,
    );

    const panel = screen.getByText('Skills body').closest('[role="menu"]');
    expect(panel).toHaveStyle({ left: '304px', top: '420px' });
  });

  it('moves focus into the panel when the keyboard opens it', () => {
    render(
      <DropdownSubmenu trigger={<DropdownMenuItem>Connectors</DropdownMenuItem>}>
        <input aria-label="Search connectors" />
        <div role="menuitemcheckbox" aria-checked={false} tabIndex={0}>
          GitHub
        </div>
      </DropdownSubmenu>,
    );

    fireEvent.keyDown(screen.getByRole('menuitem', { name: 'Connectors' }), { key: 'ArrowRight' });

    expect(screen.getByRole('textbox', { name: 'Search connectors' })).toHaveFocus();
  });

  it('moves focus into a panel that focusing the row already opened', () => {
    render(
      <DropdownSubmenu trigger={<DropdownMenuItem>Connectors</DropdownMenuItem>}>
        <input aria-label="Search connectors" />
      </DropdownSubmenu>,
    );

    const row = screen.getByRole('menuitem', { name: 'Connectors' });
    act(() => row.focus());
    expect(screen.getByRole('textbox', { name: 'Search connectors' })).not.toHaveFocus();

    fireEvent.keyDown(row, { key: 'Enter' });

    expect(screen.getByRole('textbox', { name: 'Search connectors' })).toHaveFocus();
  });

  it('returns focus to the row on Escape without closing the parent menu', () => {
    const onParentOpenChange = vi.fn();
    render(
      <DropdownMenu open onOpenChange={onParentOpenChange} trigger={<button>Add</button>}>
        <DropdownSubmenu trigger={<DropdownMenuItem>Connectors</DropdownMenuItem>}>
          <input aria-label="Search connectors" />
        </DropdownSubmenu>
      </DropdownMenu>,
    );

    const row = screen.getByRole('menuitem', { name: 'Connectors' });
    fireEvent.keyDown(row, { key: 'ArrowRight' });
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Search connectors' }), { key: 'Escape' });

    expect(row).toHaveFocus();
    expect(screen.queryByRole('textbox', { name: 'Search connectors' })).not.toBeInTheDocument();
    expect(onParentOpenChange).not.toHaveBeenCalled();
  });

  it('closes on ArrowLeft from a panel row but keeps ArrowLeft for caret movement in the search field', () => {
    render(
      <DropdownSubmenu trigger={<DropdownMenuItem>Connectors</DropdownMenuItem>}>
        <input aria-label="Search connectors" />
        <div role="menuitemcheckbox" aria-checked={false} tabIndex={0}>
          GitHub
        </div>
      </DropdownSubmenu>,
    );

    const row = screen.getByRole('menuitem', { name: 'Connectors' });
    fireEvent.keyDown(row, { key: 'ArrowRight' });
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Search connectors' }), { key: 'ArrowLeft' });
    expect(screen.getByRole('textbox', { name: 'Search connectors' })).toBeInTheDocument();

    fireEvent.keyDown(screen.getByRole('menuitemcheckbox', { name: 'GitHub' }), { key: 'ArrowLeft' });

    expect(row).toHaveFocus();
    expect(screen.queryByRole('menuitemcheckbox', { name: 'GitHub' })).not.toBeInTheDocument();
  });
});
