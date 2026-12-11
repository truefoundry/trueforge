import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { ComposerLeftSection, ComposerRightSection, ComposerSendButton } from '@/atoms/ComposerSections.js';
import { ServerProvider } from '@/server/ServerContext.js';
import type { AgentBuilderCapabilitiesResponse } from '@/server/types.js';
import { createMockAgentUIServer, createMockArtifactServer, tenantSessionSharing } from '../server/mockServer.js';

const enabledCapabilities: AgentBuilderCapabilitiesResponse['data'] = {
  sandbox: { enabled: true },
  skill: { enabled: true },
  autoModelRouting: { status: 'disabled' },
  sessionSharing: tenantSessionSharing,
  artifacts: { status: 'enabled' },
};

describe('ComposerLeftSection', () => {
  it('renders an attachment button that adds files or photos directly', () => {
    const onAttach = vi.fn();
    render(<ComposerLeftSection disabled={false} isRunning={false} onAttach={onAttach} />);

    const trigger = screen.getByRole('button', { name: 'Add Files or photos' });
    expect(trigger).toHaveAttribute('type', 'button');
    expect(trigger).not.toHaveAttribute('title');
    expect(trigger.querySelector('svg')).toHaveClass('lucide-paperclip');
    fireEvent.mouseEnter(trigger);
    expect(screen.getByRole('tooltip')).toHaveTextContent('Add files');
    expect(screen.queryByRole('button', { name: 'Attach' })).not.toBeInTheDocument();
    fireEvent.click(trigger);
    expect(onAttach).toHaveBeenCalledOnce();
    expect(screen.queryByRole('menuitem')).not.toBeInTheDocument();
  });

  it('renders nothing when attachment handling is unavailable', () => {
    const { container } = render(<ComposerLeftSection disabled isRunning />);
    expect(container).toBeEmptyDOMElement();
  });

  it('shows Add artifact after Add Files when artifacts are enabled', () => {
    const onAttach = vi.fn();
    const server = createMockAgentUIServer({ artifacts: createMockArtifactServer() });

    render(
      <ServerProvider server={server} capabilities={enabledCapabilities}>
        <ComposerLeftSection disabled={false} isRunning={false} onAttach={onAttach} />
      </ServerProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    const items = screen.getAllByRole('menuitem');
    expect(items.map(item => item.textContent)).toEqual(['Add Files or photos', 'Add artifact']);
  });
});

describe('ComposerRightSection', () => {
  it('reserves no default UI in either idle or running state', () => {
    const { container, rerender } = render(<ComposerRightSection disabled={false} isRunning={false} />);
    expect(container).toBeEmptyDOMElement();

    rerender(<ComposerRightSection disabled isRunning />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe('ComposerSendButton', () => {
  it('disables submission until the composer can submit', () => {
    const onSubmit = vi.fn();
    const { rerender } = render(
      <ComposerSendButton
        disabled={false}
        canSubmit={false}
        isRunning={false}
        hasContent={false}
        onSubmit={onSubmit}
      />,
    );

    const unavailableButton = screen.getByRole('button', { name: 'Send message' });
    expect(unavailableButton).toBeDisabled();
    fireEvent.click(unavailableButton);
    expect(onSubmit).not.toHaveBeenCalled();

    rerender(<ComposerSendButton disabled={false} canSubmit isRunning={false} hasContent onSubmit={onSubmit} />);
    const availableButton = screen.getByRole('button', { name: 'Send message' });
    expect(availableButton).toBeEnabled();
    expect(availableButton).not.toHaveAttribute('title');
    fireEvent.click(availableButton);
    expect(onSubmit).toHaveBeenCalledOnce();
  });

  it('uses blockedReason as the send tooltip while submission is blocked', () => {
    render(
      <ComposerSendButton
        disabled={false}
        canSubmit={false}
        isRunning={false}
        hasContent
        blockedReason="Loading environment…"
        onSubmit={() => {}}
      />,
    );

    const blocked = screen.getByRole('button', { name: 'Loading environment…' });
    expect(blocked).toBeDisabled();
    expect(blocked).not.toHaveAttribute('title');
    fireEvent.mouseEnter(blocked.parentElement!);
    expect(screen.getByRole('tooltip')).toHaveTextContent('Loading environment…');
  });

  it('shows cancel only while running with an empty composer', () => {
    const onSubmit = vi.fn();
    const onCancel = vi.fn();
    render(
      <ComposerSendButton
        disabled={false}
        canSubmit={false}
        isRunning
        hasContent={false}
        onSubmit={onSubmit}
        onCancel={onCancel}
      />,
    );

    const cancelButton = screen.getByRole('button', { name: 'Cancel' });
    expect(cancelButton).toHaveTextContent('Cancel');
    expect(screen.queryByRole('button', { name: 'Send message' })).not.toBeInTheDocument();
    fireEvent.click(cancelButton);
    expect(onCancel).toHaveBeenCalledOnce();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('shows send while running when the composer has content', () => {
    const onSubmit = vi.fn();
    const onCancel = vi.fn();
    render(
      <ComposerSendButton disabled={false} canSubmit isRunning hasContent onSubmit={onSubmit} onCancel={onCancel} />,
    );

    expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }));
    expect(onSubmit).toHaveBeenCalledOnce();
    expect(onCancel).not.toHaveBeenCalled();
  });

  it('shows disabled send while running with content that cannot submit', () => {
    render(
      <ComposerSendButton
        disabled={false}
        canSubmit={false}
        isRunning
        hasContent
        onSubmit={() => {}}
        onCancel={() => {}}
      />,
    );

    expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send message' })).toBeDisabled();
  });

  it('disables cancellation when no cancel handler is supplied', () => {
    render(<ComposerSendButton disabled={false} canSubmit={false} isRunning hasContent={false} onSubmit={() => {}} />);

    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
  });
});
