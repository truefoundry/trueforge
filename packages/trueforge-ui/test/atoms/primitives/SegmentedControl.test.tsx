// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { SegmentedControl } from '@/atoms/primitives/SegmentedControl.js';

const OPTIONS = [
  { value: 'a', label: 'Alpha' },
  { value: 'b', label: 'Beta' },
] as const;

describe('SegmentedControl', () => {
  it('marks the selected option and reports a new choice', () => {
    const onChange = vi.fn();
    render(<SegmentedControl options={OPTIONS} value="a" onChange={onChange} aria-label="Letters" />);

    expect(screen.getByRole('group', { name: 'Letters' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Alpha' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Beta' })).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(screen.getByRole('button', { name: 'Beta' }));
    expect(onChange).toHaveBeenCalledWith('b');
  });

  it('keeps keyboard focus on the button that was chosen', () => {
    function Controlled() {
      const [value, setValue] = useState<'a' | 'b'>('a');
      return <SegmentedControl options={OPTIONS} value={value} onChange={setValue} aria-label="Letters" />;
    }
    render(<Controlled />);

    const beta = screen.getByRole('button', { name: 'Beta' });
    beta.focus();
    fireEvent.click(beta);

    expect(screen.getByRole('button', { name: 'Beta' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Beta' })).toBe(beta);
    expect(document.activeElement).toBe(beta);
  });

  it('shows icon buttons named by their label when iconOnly is set', () => {
    const onChange = vi.fn();
    const iconOptions = [
      { value: 'a', label: 'Alpha', icon: 'table' },
      { value: 'b', label: 'Beta', icon: 'code' },
    ] as const;
    render(<SegmentedControl options={iconOptions} value="a" onChange={onChange} aria-label="Letters" iconOnly />);

    const beta = screen.getByRole('button', { name: 'Beta' });
    expect(beta).not.toHaveTextContent('Beta');
    expect(screen.getByRole('button', { name: 'Alpha' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(beta);
    expect(onChange).toHaveBeenCalledWith('b');
  });

  it('joins the options in one bordered group', () => {
    render(<SegmentedControl options={OPTIONS} value="a" onChange={vi.fn()} aria-label="Letters" />);

    const group = screen.getByRole('group', { name: 'Letters' });
    expect(group).toHaveClass('border');
    expect(group.querySelectorAll('button')).toHaveLength(2);
    for (const button of group.querySelectorAll('button')) expect(button).not.toHaveClass('border');
  });
});
