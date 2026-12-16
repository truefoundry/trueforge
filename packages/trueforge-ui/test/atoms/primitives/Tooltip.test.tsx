import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import {
  clampCenteredTooltip,
  clampEdgeTooltip,
  LightTooltip,
  resolveHorizontalTooltipSide,
  Tooltip,
} from '@/atoms/primitives/Tooltip.js';

describe('Tooltip', () => {
  it('shows and hides on hover while merging the child callbacks', () => {
    const onMouseEnter = vi.fn();
    const onMouseLeave = vi.fn();

    render(
      <Tooltip content="Copy message" className="host-tooltip" interactive={false}>
        <button onMouseEnter={onMouseEnter} onMouseLeave={onMouseLeave}>
          Copy
        </button>
      </Tooltip>,
    );

    const trigger = screen.getByRole('button', { name: 'Copy' });
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();

    fireEvent.mouseEnter(trigger);

    expect(onMouseEnter).toHaveBeenCalledOnce();
    expect(screen.getByRole('tooltip')).toHaveTextContent('Copy message');
    expect(screen.getByRole('tooltip')).toHaveClass('host-tooltip', 'z-[220]');

    fireEvent.mouseLeave(trigger);

    expect(onMouseLeave).toHaveBeenCalledOnce();
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
  });

  it('does not render an empty tooltip shell', () => {
    render(
      <Tooltip content="">
        <button>Chart</button>
      </Tooltip>,
    );

    fireEvent.mouseEnter(screen.getByRole('button', { name: 'Chart' }));
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
  });

  it('shows and hides on keyboard focus while merging the child callbacks', () => {
    const onFocus = vi.fn();
    const onBlur = vi.fn();

    render(
      <Tooltip content="Open settings">
        <button onFocus={onFocus} onBlur={onBlur}>
          Settings
        </button>
      </Tooltip>,
    );

    const trigger = screen.getByRole('button', { name: 'Settings' });
    act(() => trigger.focus());

    expect(onFocus).toHaveBeenCalledOnce();
    expect(trigger).toHaveFocus();
    expect(screen.getByRole('tooltip')).toHaveAccessibleName('Open settings');

    act(() => trigger.blur());

    expect(onBlur).toHaveBeenCalledOnce();
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
  });

  it('preserves child attributes and disabled behavior', () => {
    const onClick = vi.fn();

    render(
      <Tooltip content="Unavailable">
        <button disabled data-action="archive" onClick={onClick}>
          Archive
        </button>
      </Tooltip>,
    );

    const trigger = screen.getByRole('button', { name: 'Archive' });
    expect(trigger).toBeDisabled();
    expect(trigger).toHaveAttribute('data-action', 'archive');

    fireEvent.click(trigger);

    expect(onClick).not.toHaveBeenCalled();
  });

  it('follows the cursor horizontally when followCursor is set', () => {
    render(
      <Tooltip content="Turn 1" side="bottom" followCursor>
        <button>Chart</button>
      </Tooltip>,
    );

    const trigger = screen.getByRole('button', { name: 'Chart' });
    fireEvent.mouseEnter(trigger, { clientX: 240 });
    expect(screen.getByRole('tooltip')).toHaveStyle({ left: '240px' });

    fireEvent.mouseMove(trigger, { clientX: 410 });
    expect(screen.getByRole('tooltip')).toHaveStyle({ left: '410px' });
  });

  it('pins the tooltip to explicit cursor-anchor coords', () => {
    render(
      <Tooltip content="Turn 1" side="bottom" followCursor anchor={{ left: 640, top: 120 }}>
        <button>Chart</button>
      </Tooltip>,
    );

    const trigger = screen.getByRole('button', { name: 'Chart' });
    fireEvent.mouseEnter(trigger, { clientX: 240 });
    expect(screen.getByRole('tooltip')).toHaveStyle({ left: '640px', top: '126px' });

    fireEvent.mouseMove(trigger, { clientX: 410 });
    expect(screen.getByRole('tooltip')).toHaveStyle({ left: '640px', top: '126px' });
  });

  it('supports controlled visibility independently of trigger hover', () => {
    const { rerender } = render(
      <Tooltip content="Pinned" open>
        <button>Chart</button>
      </Tooltip>,
    );

    const trigger = screen.getByRole('button', { name: 'Chart' });
    expect(screen.getByRole('tooltip')).toHaveTextContent('Pinned');
    fireEvent.mouseLeave(trigger);
    expect(screen.getByRole('tooltip')).toBeInTheDocument();

    rerender(
      <Tooltip content="Pinned" open={false}>
        <button>Chart</button>
      </Tooltip>,
    );
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
  });

  it('repositions when a controlled anchor changes', () => {
    const { rerender } = render(
      <Tooltip content="Turn 1" side="bottom" anchor={{ left: 200, top: 100 }} open>
        <button>Chart</button>
      </Tooltip>,
    );

    expect(screen.getByRole('tooltip')).toHaveStyle({ left: '200px', top: '106px' });
    rerender(
      <Tooltip content="Turn 1" side="bottom" anchor={{ left: 240, top: 180 }} open>
        <button>Chart</button>
      </Tooltip>,
    );
    expect(screen.getByRole('tooltip')).toHaveStyle({ left: '240px', top: '186px' });
  });

  it('clamps a centered tooltip so it stays inside the viewport', () => {
    expect(
      clampCenteredTooltip({
        left: 800,
        top: 40,
        width: 320,
        height: 80,
        side: 'bottom',
        viewportWidth: 900,
        viewportHeight: 600,
      }),
    ).toEqual({ left: 732, top: 40 });

    expect(
      clampCenteredTooltip({
        left: 10,
        top: 40,
        width: 200,
        height: 80,
        side: 'bottom',
        viewportWidth: 900,
        viewportHeight: 600,
      }),
    ).toEqual({ left: 108, top: 40 });
  });

  it('clamps a right-side tooltip so it stays inside the viewport', () => {
    expect(
      clampEdgeTooltip({
        left: 860,
        top: 40,
        width: 200,
        height: 32,
        side: 'right',
        viewportWidth: 900,
        viewportHeight: 600,
      }),
    ).toEqual({ left: 692, top: 40 });
  });

  it('flips a right-side tooltip to the left when only the left side fits', () => {
    expect(
      resolveHorizontalTooltipSide({
        preferredSide: 'right',
        anchorLeft: 700,
        anchorRight: 820,
        width: 200,
        viewportWidth: 900,
      }),
    ).toEqual({ side: 'left', left: 694 });
  });

  it('keeps a right-side tooltip on the right when that side fits', () => {
    expect(
      resolveHorizontalTooltipSide({
        preferredSide: 'right',
        anchorLeft: 40,
        anchorRight: 120,
        width: 200,
        viewportWidth: 900,
      }),
    ).toEqual({ side: 'right', left: 126 });
  });

  it('opens to the right of the trigger when side is right', () => {
    render(
      <Tooltip content="Beside tip" side="right">
        <button>Anchor</button>
      </Tooltip>,
    );

    fireEvent.mouseEnter(screen.getByRole('button', { name: 'Anchor' }));

    const tooltip = screen.getByRole('tooltip');
    expect(tooltip).toHaveTextContent('Beside tip');
    expect(tooltip).toHaveStyle({ transform: 'translate(0, -50%)' });
  });

  it('places beside positionRef instead of the hover trigger', () => {
    const positionRef = { current: document.createElement('div') };
    positionRef.current.getBoundingClientRect = () =>
      ({
        top: 10,
        bottom: 40,
        left: 20,
        right: 300,
        width: 280,
        height: 30,
        x: 20,
        y: 10,
        toJSON() {
          return {};
        },
      }) as DOMRect;

    render(
      <div>
        <Tooltip content="Row tip" side="right" positionRef={positionRef} interactive={false}>
          <button>Desc</button>
        </Tooltip>
      </div>,
    );

    fireEvent.mouseEnter(screen.getByRole('button', { name: 'Desc' }));

    const tooltip = screen.getByRole('tooltip');
    expect(tooltip).toHaveTextContent('Row tip');
    // 300 (positionRef.right) + 6 (gap)
    expect(tooltip).toHaveStyle({ left: '306px', top: '25px', transform: 'translate(0, -50%)' });
  });

  it('opens below the trigger when side is bottom', () => {
    render(
      <Tooltip content="Below tip" side="bottom">
        <button>Anchor</button>
      </Tooltip>,
    );

    fireEvent.mouseEnter(screen.getByRole('button', { name: 'Anchor' }));

    const tooltip = screen.getByRole('tooltip');
    expect(tooltip).toHaveTextContent('Below tip');
    expect(tooltip).toHaveStyle({ transform: 'translate(-50%, 0)' });
    expect(tooltip.className).toMatch(/fixed/);
  });

  it('lines the popup up with the left edge of the trigger when align is start', () => {
    render(
      <Tooltip content="Aligned tip" side="bottom" align="start">
        <button>Anchor</button>
      </Tooltip>,
    );

    fireEvent.mouseEnter(screen.getByRole('button', { name: 'Anchor' }));

    expect(screen.getByRole('tooltip')).toHaveStyle({ transform: 'translate(0, 0)', left: '0px' });
  });

  it('keeps the tooltip open on click when dismissOnClick is false', () => {
    render(
      <Tooltip content="Copy session link" dismissOnClick={false}>
        <button>Link</button>
      </Tooltip>,
    );

    const trigger = screen.getByRole('button', { name: 'Link' });
    fireEvent.mouseEnter(trigger);
    fireEvent.click(trigger);

    expect(screen.getByRole('tooltip')).toHaveTextContent('Copy session link');
  });

  it('dismisses on click while still invoking the child handler', () => {
    const onClick = vi.fn();

    render(
      <Tooltip content="Open picker">
        <button onClick={onClick}>Chip</button>
      </Tooltip>,
    );

    const trigger = screen.getByRole('button', { name: 'Chip' });
    fireEvent.mouseEnter(trigger);
    expect(screen.getByRole('tooltip')).toBeInTheDocument();

    fireEvent.click(trigger);

    expect(onClick).toHaveBeenCalledOnce();
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
  });
});

describe('LightTooltip', () => {
  it('forwards its title and tooltip attributes', () => {
    render(
      <LightTooltip title="Light help" className="host-light-tooltip" size="small">
        <button>Help</button>
      </LightTooltip>,
    );

    fireEvent.focus(screen.getByRole('button', { name: 'Help' }));

    const tooltip = screen.getByRole('tooltip');
    expect(tooltip).toHaveTextContent('Light help');
    expect(tooltip).toHaveClass('host-light-tooltip');
  });
});

describe('Tooltip interactive mode', () => {
  it('keeps the tooltip open when the cursor moves from the trigger into the popup', () => {
    vi.useFakeTimers();
    render(
      <Tooltip content="Rich content" interactive>
        <button>Trigger</button>
      </Tooltip>,
    );

    const trigger = screen.getByRole('button', { name: 'Trigger' });
    fireEvent.mouseEnter(trigger);
    expect(screen.getByRole('tooltip')).toBeInTheDocument();

    fireEvent.mouseLeave(trigger);
    expect(screen.getByRole('tooltip')).toBeInTheDocument();

    fireEvent.mouseEnter(screen.getByRole('tooltip'));
    act(() => {
      vi.advanceTimersByTime(250);
    });
    expect(screen.getByRole('tooltip')).toBeInTheDocument();
    vi.useRealTimers();
  });

  it('hides only after the close delay when the cursor leaves without entering the popup', () => {
    vi.useFakeTimers();
    render(
      <Tooltip content="Rich content" interactive>
        <button>Trigger</button>
      </Tooltip>,
    );

    const trigger = screen.getByRole('button', { name: 'Trigger' });
    fireEvent.mouseEnter(trigger);
    fireEvent.mouseLeave(trigger);
    expect(screen.getByRole('tooltip')).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(99);
    });
    expect(screen.getByRole('tooltip')).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
    vi.useRealTimers();
  });

  it('gives the tooltip element pointer-events-auto when interactive', () => {
    render(
      <Tooltip content="Rich content" interactive>
        <button>Trigger</button>
      </Tooltip>,
    );

    fireEvent.mouseEnter(screen.getByRole('button', { name: 'Trigger' }));
    const tooltip = screen.getByRole('tooltip');
    expect(tooltip.className).toMatch(/pointer-events-auto/);
    expect(tooltip.className).not.toMatch(/pointer-events-none/);
  });

  it('is interactive by default', () => {
    render(
      <Tooltip content="Simple tip">
        <button>Trigger</button>
      </Tooltip>,
    );

    fireEvent.mouseEnter(screen.getByRole('button', { name: 'Trigger' }));
    const tooltip = screen.getByRole('tooltip');
    expect(tooltip.className).toMatch(/pointer-events-auto/);
    expect(tooltip.className).not.toMatch(/pointer-events-none/);
  });

  it('uses pointer-events-none when interactive is false', () => {
    render(
      <Tooltip content="Simple tip" interactive={false}>
        <button>Trigger</button>
      </Tooltip>,
    );

    fireEvent.mouseEnter(screen.getByRole('button', { name: 'Trigger' }));
    const tooltip = screen.getByRole('tooltip');
    expect(tooltip.className).toMatch(/pointer-events-none/);
  });

  it('closes the previous tooltip immediately when another opens', () => {
    render(
      <>
        <Tooltip content="Duration detail">
          <button>Duration</button>
        </Tooltip>
        <Tooltip content="Tokens detail">
          <button>Tokens</button>
        </Tooltip>
      </>,
    );

    fireEvent.mouseEnter(screen.getByRole('button', { name: 'Duration' }));
    expect(screen.getByRole('tooltip')).toHaveTextContent('Duration detail');

    fireEvent.mouseEnter(screen.getByRole('button', { name: 'Tokens' }));
    expect(screen.getByRole('tooltip')).toHaveTextContent('Tokens detail');
    expect(screen.queryByText('Duration detail')).not.toBeInTheDocument();
  });
});
