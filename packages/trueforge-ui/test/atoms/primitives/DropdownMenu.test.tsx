import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { DropdownMenu, DropdownMenuItem, DropdownMenuSeparator } from '@/atoms/primitives/DropdownMenu.js';
import { DropdownSubmenu } from '@/atoms/primitives/DropdownSubmenu.js';

describe('DropdownMenu', () => {
  it('leaves arrow keys alone while focus is inside a nested submenu panel', () => {
    render(
      <DropdownMenu trigger={<button>Actions</button>} open onOpenChange={() => undefined}>
        <DropdownMenuItem>Add files</DropdownMenuItem>
        <DropdownSubmenu trigger={<DropdownMenuItem>Skills</DropdownMenuItem>} open onOpenChange={() => undefined}>
          <div role="menuitemcheckbox" aria-checked={false} tabIndex={0}>
            Research
          </div>
          <div role="menuitemcheckbox" aria-checked={false} tabIndex={0}>
            Writer
          </div>
        </DropdownSubmenu>
      </DropdownMenu>,
    );

    const research = screen.getByRole('menuitemcheckbox', { name: 'Research' });
    research.focus();
    fireEvent.keyDown(research, { key: 'ArrowDown' });

    expect(research).toHaveFocus();
  });

  it('opens and closes from clicks, menu selection, and outside interaction', () => {
    const onTriggerClick = vi.fn();
    const onSelect = vi.fn();

    render(
      <div>
        <DropdownMenu trigger={<button onClick={onTriggerClick}>Actions</button>} className="host-menu">
          <DropdownMenuItem onClick={onSelect}>Rename</DropdownMenuItem>
        </DropdownMenu>
        <button>Outside</button>
      </div>,
    );

    const trigger = screen.getByRole('button', { name: 'Actions' });
    expect(trigger).toHaveAttribute('aria-haspopup', 'menu');
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(trigger).not.toHaveAttribute('aria-controls');

    fireEvent.click(trigger);

    const menu = screen.getByRole('menu');
    expect(onTriggerClick).toHaveBeenCalledOnce();
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    expect(trigger).toHaveAttribute('aria-controls', menu.id);
    expect(menu).toHaveClass('host-menu');

    fireEvent.click(screen.getByRole('menuitem', { name: 'Rename' }));

    expect(onSelect).toHaveBeenCalledOnce();
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(trigger).toHaveAttribute('aria-expanded', 'false');

    fireEvent.click(trigger);
    expect(screen.getByRole('menu')).toBeInTheDocument();

    fireEvent.mouseDown(screen.getByRole('button', { name: 'Outside' }));

    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  it('merges trigger keyboard handling and manages focus across enabled items', () => {
    const onTriggerKeyDown = vi.fn();
    const onDisabledClick = vi.fn();

    render(
      <DropdownMenu
        trigger={
          <button data-host-trigger="true" onKeyDown={onTriggerKeyDown}>
            Actions
          </button>
        }
      >
        <DropdownMenuItem data-item-id="first">First</DropdownMenuItem>
        <DropdownMenuItem disabled onClick={onDisabledClick}>
          Disabled
        </DropdownMenuItem>
        <DropdownMenuItem data-item-id="last">Last</DropdownMenuItem>
      </DropdownMenu>,
    );

    const trigger = screen.getByRole('button', { name: 'Actions' });
    expect(trigger).toHaveAttribute('data-host-trigger', 'true');

    trigger.focus();
    fireEvent.keyDown(trigger, { key: 'Enter' });

    expect(onTriggerKeyDown).toHaveBeenCalledOnce();
    expect(screen.getByRole('menuitem', { name: 'First' })).toHaveFocus();

    const disabled = screen.getByRole('menuitem', { name: 'Disabled' });
    expect(disabled).toBeDisabled();

    fireEvent.keyDown(document, { key: 'ArrowDown' });
    expect(screen.getByRole('menuitem', { name: 'Last' })).toHaveFocus();

    fireEvent.keyDown(document, { key: 'ArrowDown' });
    expect(screen.getByRole('menuitem', { name: 'First' })).toHaveFocus();

    fireEvent.keyDown(document, { key: 'End' });
    expect(screen.getByRole('menuitem', { name: 'Last' })).toHaveFocus();

    fireEvent.keyDown(document, { key: 'Home' });
    expect(screen.getByRole('menuitem', { name: 'First' })).toHaveFocus();

    fireEvent.keyDown(document, { key: 'ArrowUp' });
    expect(screen.getByRole('menuitem', { name: 'Last' })).toHaveFocus();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();

    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Disabled' }));
    expect(onDisabledClick).not.toHaveBeenCalled();
  });

  it('forwards item and separator host attributes', () => {
    render(
      <DropdownMenu trigger={<button>Actions</button>}>
        <DropdownMenuItem name="rename" aria-label="Rename item">
          Rename
        </DropdownMenuItem>
        <DropdownMenuSeparator data-divider="actions" aria-label="More actions" />
      </DropdownMenu>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Actions' }));

    expect(screen.getByRole('menuitem', { name: 'Rename item' })).toHaveAttribute('name', 'rename');
    expect(screen.getByRole('separator', { name: 'More actions' })).toHaveAttribute('data-divider', 'actions');
  });

  it('portals the menu outside an overflow-hidden ancestor', () => {
    render(
      <div data-testid="clipped" style={{ overflow: 'hidden', height: 24 }}>
        <DropdownMenu trigger={<button>Actions</button>}>
          <DropdownMenuItem>Edit</DropdownMenuItem>
          <DropdownMenuItem>Resume</DropdownMenuItem>
          <DropdownMenuItem>Delete</DropdownMenuItem>
        </DropdownMenu>
      </div>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Actions' }));

    const menu = screen.getByRole('menu');
    expect(menu).toBeInTheDocument();
    expect(screen.getByTestId('clipped').contains(menu)).toBe(false);
    expect(menu.className).toContain('fixed');
  });

  it('keeps the menu open for interactive content when closeOnClick is false', () => {
    render(
      <DropdownMenu closeOnClick={false} trigger={<button>Actions</button>}>
        <button type="button">Interactive content</button>
      </DropdownMenu>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Actions' }));
    fireEvent.click(screen.getByRole('button', { name: 'Interactive content' }));

    expect(screen.getByRole('menu')).toBeInTheDocument();
  });

  it('keeps a parent menu open while selecting from a nested portaled menu', () => {
    const onSelect = vi.fn();
    render(
      <DropdownMenu closeOnClick={false} trigger={<button>Settings</button>}>
        <DropdownMenu trigger={<button>Type</button>}>
          <DropdownMenuItem onClick={onSelect}>JSON</DropdownMenuItem>
        </DropdownMenu>
      </DropdownMenu>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    fireEvent.click(screen.getByRole('button', { name: 'Type' }));

    const nestedItem = screen.getByRole('menuitem', { name: 'JSON' });
    fireEvent.mouseDown(nestedItem);
    fireEvent.click(nestedItem);

    expect(onSelect).toHaveBeenCalledOnce();
    expect(screen.getAllByRole('menu')).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Settings' })).toHaveAttribute('aria-expanded', 'true');
  });

  it('supports controlled open state', () => {
    const onOpenChange = vi.fn();
    const { rerender } = render(
      <DropdownMenu open={false} onOpenChange={onOpenChange} trigger={<button>Actions</button>}>
        <DropdownMenuItem>Rename</DropdownMenuItem>
      </DropdownMenu>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Actions' }));
    expect(onOpenChange).toHaveBeenLastCalledWith(true);
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();

    rerender(
      <DropdownMenu open onOpenChange={onOpenChange} trigger={<button>Actions</button>}>
        <DropdownMenuItem>Rename</DropdownMenuItem>
      </DropdownMenu>,
    );
    expect(screen.getByRole('menu')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Actions' }));
    expect(onOpenChange).toHaveBeenLastCalledWith(false);
    expect(screen.getByRole('menu')).toBeInTheDocument();
  });

  it('closes on focus leaving the menu only when closeOnFocusOutside is set', () => {
    const onOpenChange = vi.fn();
    const { rerender } = render(
      <div>
        <DropdownMenu open onOpenChange={onOpenChange} trigger={<button>Actions</button>}>
          <DropdownMenuItem>Rename</DropdownMenuItem>
        </DropdownMenu>
        <button>Save</button>
      </div>,
    );

    screen.getByRole('button', { name: 'Save' }).focus();
    expect(onOpenChange).not.toHaveBeenCalled();

    rerender(
      <div>
        <DropdownMenu open onOpenChange={onOpenChange} closeOnFocusOutside trigger={<button>Actions</button>}>
          <DropdownMenuItem>Rename</DropdownMenuItem>
        </DropdownMenu>
        <button>Save</button>
      </div>,
    );
    screen.getByRole('menuitem', { name: 'Rename' }).focus();
    expect(onOpenChange).not.toHaveBeenCalled();

    screen.getByRole('button', { name: 'Save' }).focus();
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('treats focus inside a portaled nested submenu as inside the menu', () => {
    const onOpenChange = vi.fn();
    render(
      <DropdownMenu open onOpenChange={onOpenChange} closeOnFocusOutside trigger={<button>Actions</button>}>
        <DropdownSubmenu trigger={<DropdownMenuItem>Skills</DropdownMenuItem>} open onOpenChange={() => undefined}>
          <input aria-label="Search skills" />
        </DropdownSubmenu>
      </DropdownMenu>,
    );

    screen.getByRole('textbox', { name: 'Search skills' }).focus();

    expect(onOpenChange).not.toHaveBeenCalled();
  });

  describe('viewport fit', () => {
    const originalInnerHeight = window.innerHeight;

    afterEach(() => {
      vi.restoreAllMocks();
      Object.defineProperty(window, 'innerHeight', { configurable: true, value: originalInnerHeight });
    });

    function renderMenuNearBottom({ triggerTop, menuHeight }: { triggerTop: number; menuHeight: number }) {
      Object.defineProperty(window, 'innerHeight', { configurable: true, value: 600 });
      // The menu's bounding rect is deliberately wrong (as when the entrance scale animation runs): only
      // `offsetHeight` carries the layout height.
      vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(900, triggerTop, 28, 28));
      vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function mockHeight(this: HTMLElement) {
        return this.getAttribute('role') === 'menu' ? menuHeight : 0;
      });
      render(
        <DropdownMenu trigger={<button>Actions</button>}>
          <DropdownMenuItem>Share</DropdownMenuItem>
          <DropdownMenuItem>Download</DropdownMenuItem>
        </DropdownMenu>,
      );
      fireEvent.click(screen.getByRole('button', { name: 'Actions' }));
      return screen.getByRole('menu');
    }

    it('opens below the trigger when the menu fits', () => {
      const menu = renderMenuNearBottom({ triggerTop: 100, menuHeight: 160 });

      expect(menu.style.top).toBe('132px');
      expect(menu.style.transform).not.toContain('translateY');
      expect(menu.style.maxHeight).toBe('');
    });

    it('opens above the trigger when the menu would run past the bottom of the viewport', () => {
      const menu = renderMenuNearBottom({ triggerTop: 500, menuHeight: 160 });

      expect(menu.style.top).toBe('496px');
      expect(menu.style.transform).toContain('translateY(-100%)');
    });

    it('measures the rendered height, so a menu with its own max height does not flip needlessly', () => {
      // The menu has 900px of content but renders at 160px because the host class caps it.
      vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(900);
      const menu = renderMenuNearBottom({ triggerTop: 500, menuHeight: 40 });

      expect(menu.style.top).toBe('532px');

      expect(menu.style.maxHeight).toBe('');
    });

    it('opens on the side with more room when neither side fits, without capping the height', () => {
      const menu = renderMenuNearBottom({ triggerTop: 300, menuHeight: 900 });

      expect(menu.style.top).toBe('296px');
      expect(menu.style.transform).toContain('translateY(-100%)');
      expect(menu.style.maxHeight).toBe('');
      expect(menu.style.overflowY).toBe('');
    });

    it('re-places the menu when it grows after opening', () => {
      let observed: (() => void) | undefined;
      vi.stubGlobal(
        'ResizeObserver',
        class {
          constructor(callback: () => void) {
            observed = callback;
          }
          observe() {}
          disconnect() {}
        },
      );
      let menuHeight = 40;
      Object.defineProperty(window, 'innerHeight', { configurable: true, value: 600 });
      vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(900, 500, 28, 28));
      vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function mockHeight(this: HTMLElement) {
        return this.getAttribute('role') === 'menu' ? menuHeight : 0;
      });
      render(
        <DropdownMenu trigger={<button>Actions</button>}>
          <DropdownMenuItem>Share</DropdownMenuItem>
        </DropdownMenu>,
      );
      fireEvent.click(screen.getByRole('button', { name: 'Actions' }));
      expect(screen.getByRole('menu').style.top).toBe('532px');

      menuHeight = 200;
      act(() => observed?.());

      expect(screen.getByRole('menu').style.top).toBe('496px');
      vi.unstubAllGlobals();
    });
  });
});
