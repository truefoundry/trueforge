import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { Alert } from '@/atoms/primitives/Alert.js';

describe('Alert', () => {
  it('defaults to a warning announced as a status', () => {
    render(<Alert>Check this first</Alert>);
    const alert = screen.getByRole('status');
    expect(alert).toHaveTextContent('Check this first');
    expect(alert).toHaveAttribute('data-variant', 'warning');
    expect(alert).toHaveClass('text-warning-bg');
  });

  it('announces destructive alerts as alerts', () => {
    render(<Alert variant="destructive">Save failed</Alert>);
    expect(screen.getByRole('alert')).toHaveAttribute('data-variant', 'destructive');
  });

  it('lets callers override the role and add classes', () => {
    render(
      <Alert variant="info" role="note" className="mt-2">
        Good to know
      </Alert>,
    );
    expect(screen.getByRole('note')).toHaveClass('mt-2', 'text-primary-button-bg');
  });
});
