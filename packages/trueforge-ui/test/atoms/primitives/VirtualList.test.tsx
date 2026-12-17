// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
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

  it('sizes the container to the full list so the scrollbar reflects every row', async () => {
    const { container } = renderList();
    await screen.findByText('item-0');

    const list = container.querySelector<HTMLElement>('[data-slot="virtual-list"]');
    // 200 rows * 6.25rem estimate (rows measure 100px = 6.25rem as well).
    expect(list?.style.height).toBe('1250rem');
  });

  it('keeps pinned rows mounted outside the visible window', async () => {
    renderList({ pinnedIndexes: [199] });

    expect(await screen.findByText('item-199')).toBeInTheDocument();
    expect(screen.queryByText('item-120')).not.toBeInTheDocument();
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
});
