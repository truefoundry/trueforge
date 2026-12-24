// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { AgentSessionScrollToTopButton } from '@/atoms/agent-details/AgentSessionScrollToTopButton.js';

describe('AgentSessionScrollToTopButton', () => {
  it('renders a light-gray up arrow and invokes clicks', () => {
    const onClick = vi.fn();
    render(<AgentSessionScrollToTopButton onClick={onClick} />);

    const button = screen.getByRole('button', { name: 'Scroll to top' });
    expect(button).toHaveAttribute('type', 'button');
    expect(button).toHaveAttribute('title', 'Scroll to top');
    expect(button).toHaveClass('absolute', 'right-4', 'bottom-4', 'text-text-secondary');
    expect(button.querySelector('svg')).toHaveClass('lucide-arrow-up');

    fireEvent.click(button);
    expect(onClick).toHaveBeenCalledOnce();
  });
});
