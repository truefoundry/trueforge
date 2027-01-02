// @vitest-environment jsdom
import { render, screen, waitFor } from '@testing-library/react';
import { createRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { stubElementLayout } from '../../stubElementLayout.js';

import { VirtualList, type VirtualListHandle } from '@/atoms/primitives/VirtualList.js';

/** Matches any scroll offset far enough down to prove an unmounted row was targeted. */
const pastFirstScreens = { asymmetricMatch: (value: unknown) => typeof value === 'number' && value > 5000 };

const VIEWPORT_HEIGHT = 400;
const ROW_HEIGHT = 100;

const items = Array.from({ length: 200 }, (_, index) => `item-${index}`);

function renderList(props: Partial<Parameters<typeof VirtualList<string>>[0]> = {}) {
  return render(
    <div data-slot="test-scroll">
      <VirtualList
        items={items}
        getKey={item => item}
        renderItem={item => <div>{item}</div>}
        scrollSelector='[data-slot="test-scroll"]'
        estimateSizeRem={6.25}
        overscan={2}
        {...props}
      />
    </div>,
  );
}

describe('VirtualList', () => {
  let restoreLayout: () => void;

  beforeEach(() => {
    restoreLayout = stubElementLayout({ viewportHeight: VIEWPORT_HEIGHT, rowHeight: ROW_HEIGHT });
  });

  afterEach(() => {
    restoreLayout();
  });

  it('mounts only the rows near the viewport', async () => {
    renderList();

    expect(await screen.findByText('item-0')).toBeInTheDocument();
    expect(screen.queryByText('item-150')).not.toBeInTheDocument();
    expect(document.querySelectorAll('[data-index]').length).toBeLessThan(15);
  });

  it('uses normal-flow padding spacers to preserve total scrollable height', async () => {
    const { container } = renderList();
    await screen.findByText('item-0');

    const list = container.querySelector<HTMLElement>('[data-slot="virtual-list"]');
    expect(list?.style.paddingTop).toBe('0rem');
    const paddingBottomRem = Number.parseFloat(list?.style.paddingBottom ?? '0');
    // 200 rows * 6.25rem = 1250rem total; only ~6 rows are mounted at the top, so >1100rem sits in paddingBottom.
    expect(paddingBottomRem).toBeGreaterThan(1100);
  });

  it('scrolls to a row that is not mounted through the handle', async () => {
    const handleRef = createRef<VirtualListHandle>();

    const { container } = renderList({ handleRef });
    await screen.findByText('item-0');
    const scrollRoot = container.querySelector<HTMLElement>('[data-slot="test-scroll"]');
    if (scrollRoot == null) throw new Error('scroll root missing');
    const scrollTo = vi.spyOn(scrollRoot, 'scrollTo').mockImplementation(() => {});

    handleRef.current?.scrollToIndex(100, { align: 'start', behavior: 'auto' });

    expect(scrollTo).toHaveBeenLastCalledWith(expect.objectContaining({ top: pastFirstScreens }));
  });

  it('re-measures scrollMargin when a preceding sibling mounts or unmounts later', async () => {
    const renderWithSibling = (showSibling: boolean) => (
      <div data-slot="test-scroll">
        {showSibling ? <div data-testid="above-sibling">loader</div> : null}
        <VirtualList
          items={items}
          getKey={item => item}
          renderItem={item => <div>{item}</div>}
          scrollSelector='[data-slot="test-scroll"]'
          estimateSizeRem={6.25}
          overscan={2}
        />
      </div>
    );

    const { container, rerender } = render(renderWithSibling(false));
    await screen.findByText('item-0');
    expect(screen.getByText('item-5')).toBeInTheDocument();
    const list = container.querySelector<HTMLElement>('[data-slot="virtual-list"]');
    if (list == null) throw new Error('virtual list missing');

    let listTop = 0;
    list.getBoundingClientRect = () => ({
      top: listTop,
      bottom: listTop + 400,
      left: 0,
      right: 600,
      width: 600,
      height: 400,
      x: 0,
      y: listTop,
      toJSON: () => ({}),
    });

    // Mount a sibling above the list (e.g. HistoryLoader appearing) that shifts the list down by 300px.
    listTop = 300;
    rerender(renderWithSibling(true));

    // With scrollMargin = 300 inside a 400px viewport, only items 0..3 (1 visible + 2 overscan) mount instead of 0..5.
    await waitFor(() => {
      expect(screen.queryByText('item-5')).not.toBeInTheDocument();
    });

    // Unmount the sibling above the list; scrollMargin returns to 0 and item-5 remounts.
    listTop = 0;
    rerender(renderWithSibling(false));
    expect(await screen.findByText('item-5')).toBeInTheDocument();
  });
});
