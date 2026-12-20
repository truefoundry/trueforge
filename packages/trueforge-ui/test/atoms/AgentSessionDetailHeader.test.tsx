// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { AgentSessionDetailHeader } from '@/atoms/agent-details/AgentSessionDetailHeader.js';
import { buildAgentSessionShareUrl } from '@/utils/sessionShareUrl.js';

describe('buildAgentSessionShareUrl', () => {
  it('puts agent id and session id on the current page URL', () => {
    const href = buildAgentSessionShareUrl({
      sessionId: 'sess-1',
      agentId: 'agent-1',
      href: 'https://app.example/library/agent-1',
    });
    const url = new URL(href);
    expect(url.origin + url.pathname).toBe('https://app.example/library/agent-1');
    expect(url.searchParams.get('sessionId')).toBe('sess-1');
    expect(url.searchParams.get('agentId')).toBe('agent-1');
  });

  it('drops a leftover My sessions filter from the share link', () => {
    const href = buildAgentSessionShareUrl({
      sessionId: 'sess-1',
      agentId: 'agent-1',
      href: 'https://app.example/sessions?createdByMe=true&view=sessions',
    });
    expect(new URL(href).searchParams.get('createdByMe')).toBeNull();
  });
});

describe('AgentSessionDetailHeader', () => {
  it('keeps title and session id on one line and shows icon-only Share', () => {
    render(<AgentSessionDetailHeader title="Help me find more details" sessionId="sess-1" onClose={() => undefined} />);

    const heading = screen.getByRole('heading', { name: 'Help me find more details' });
    expect(heading.parentElement).toHaveClass('items-center');
    expect(heading.parentElement).not.toHaveClass('flex-wrap');
    expect(heading.parentElement).toHaveTextContent('sess-1');
    const share = screen.getByRole('button', { name: 'Share' });
    expect(share).toBeInTheDocument();
    expect(share).not.toHaveTextContent('Share');
    expect(screen.queryByRole('button', { name: 'Copy session link' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Artifacts' })).not.toBeInTheDocument();
  });

  it('disables Share when canShare is false', () => {
    render(
      <AgentSessionDetailHeader
        title="Help me find more details"
        sessionId="sess-1"
        onClose={() => undefined}
        canShare={false}
      />,
    );
    expect(screen.getByRole('button', { name: 'Share' })).toBeDisabled();
  });

  it('shows Artifacts with count before Share when supported and opens via onOpenArtifacts', () => {
    const onOpenArtifacts = vi.fn();
    render(
      <AgentSessionDetailHeader
        title="Help me find more details"
        sessionId="sess-1"
        onClose={() => undefined}
        artifactsSupported
        artifactCount={3}
        onOpenArtifacts={onOpenArtifacts}
      />,
    );
    const artifacts = screen.getByRole('button', { name: 'Artifacts (3)' });
    const share = screen.getByRole('button', { name: 'Share' });
    expect(artifacts).toHaveTextContent('3');
    expect(artifacts.compareDocumentPosition(share) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(artifacts);
    expect(onOpenArtifacts).toHaveBeenCalledOnce();
  });

  it('hides Artifacts when the caller marks them unsupported', () => {
    render(
      <AgentSessionDetailHeader
        title="Help me find more details"
        sessionId="sess-1"
        onClose={() => undefined}
        artifactsSupported={false}
        artifactCount={0}
        onOpenArtifacts={() => undefined}
      />,
    );
    expect(screen.queryByRole('button', { name: /Artifacts/ })).not.toBeInTheDocument();
  });

  it('shows Artifacts without a count badge when the list failed and count is unknown', () => {
    render(
      <AgentSessionDetailHeader
        title="Help me find more details"
        sessionId="sess-1"
        onClose={() => undefined}
        artifactsSupported
        artifactCount={0}
        onOpenArtifacts={() => undefined}
      />,
    );
    expect(screen.getByRole('button', { name: 'Artifacts' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Artifacts' })).not.toHaveTextContent('0');
  });

  it('shows Reload before Artifacts and Share and calls onReload', () => {
    const onReload = vi.fn();
    const onOpenArtifacts = vi.fn();
    render(
      <AgentSessionDetailHeader
        title="Help me find more details"
        sessionId="sess-1"
        onClose={() => undefined}
        artifactsSupported
        artifactCount={2}
        onOpenArtifacts={onOpenArtifacts}
        onReload={onReload}
      />,
    );
    const reload = screen.getByRole('button', { name: 'Reload session' });
    const artifacts = screen.getByRole('button', { name: 'Artifacts (2)' });
    const share = screen.getByRole('button', { name: 'Share' });
    expect(reload.compareDocumentPosition(artifacts) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(artifacts.compareDocumentPosition(share) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(reload);
    expect(onReload).toHaveBeenCalledOnce();
  });

  it('shows Resume Chat as a new-tab link with an external icon', () => {
    render(
      <AgentSessionDetailHeader
        title="Help me find more details"
        sessionId="sess-1"
        onClose={() => undefined}
        resumeHref="https://app.example/sessions/sess-1"
        resumeLabel="Resume Chat"
      />,
    );
    const resume = screen.getByRole('link', { name: /Resume Chat/i });
    expect(resume).toHaveAttribute('href', 'https://app.example/sessions/sess-1');
    expect(resume).toHaveAttribute('target', '_blank');
    expect(resume).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('falls back to an in-shell Resume button when only onResume is provided', () => {
    const onResume = vi.fn();
    render(
      <AgentSessionDetailHeader
        title="Help me find more details"
        sessionId="sess-1"
        onClose={() => undefined}
        onResume={onResume}
        resumeLabel="Resume Chat"
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Resume Chat' }));
    expect(onResume).toHaveBeenCalledOnce();
  });

  it('prefers the new-tab link when both resumeHref and onResume are set', () => {
    const onResume = vi.fn();
    render(
      <AgentSessionDetailHeader
        title="Help me find more details"
        sessionId="sess-1"
        onClose={() => undefined}
        resumeHref="https://app.example/sessions/sess-1"
        onResume={onResume}
        resumeLabel="Resume Chat"
      />,
    );
    expect(screen.getByRole('link', { name: /Resume Chat/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Resume Chat' })).not.toBeInTheDocument();
  });

  it('disables Resume Chat when the session is read-only', () => {
    render(
      <AgentSessionDetailHeader
        title="Help me find more details"
        sessionId="sess-1"
        onClose={() => undefined}
        resumeHref="https://app.example/sessions/sess-1"
        resumeLabel="Resume Chat"
        canResume={false}
      />,
    );
    expect(screen.getByRole('button', { name: 'Resume Chat' })).toBeDisabled();
    expect(screen.queryByRole('link', { name: /Resume Chat/i })).not.toBeInTheDocument();
  });

  it('renders session metadata tags directly in the header when metadata is provided', () => {
    const { container } = render(
      <AgentSessionDetailHeader
        title="Help me find more details"
        sessionId="sess-1"
        onClose={() => undefined}
        metadata={{ agentName: 'ask-ai-devtest', tenantName: 'truefoundry' }}
      />,
    );

    const metadataContainer = container.querySelector('[data-slot="session-metadata-tags"]');
    expect(metadataContainer).toBeInTheDocument();
    expect(screen.getByText('agentName')).toBeInTheDocument();
    expect(screen.getByText('ask-ai-devtest')).toBeInTheDocument();
    expect(screen.getByText('tenantName')).toBeInTheDocument();
    expect(screen.getByText('truefoundry')).toBeInTheDocument();
  });

  it('does not render session metadata section when metadata is empty or undefined', () => {
    const { container, rerender } = render(
      <AgentSessionDetailHeader
        title="Help me find more details"
        sessionId="sess-1"
        onClose={() => undefined}
        metadata={{}}
      />,
    );
    expect(container.querySelector('[data-slot="session-metadata-tags"]')).not.toBeInTheDocument();

    rerender(
      <AgentSessionDetailHeader title="Help me find more details" sessionId="sess-1" onClose={() => undefined} />,
    );
    expect(container.querySelector('[data-slot="session-metadata-tags"]')).not.toBeInTheDocument();
  });

  it('shows a draft badge after the session id', () => {
    render(
      <AgentSessionDetailHeader
        title="Help me find more details"
        sessionId="sess-1"
        onClose={() => undefined}
        agentBinding="draft"
        metadata={{ 'tfg.source': 'ui' }}
      />,
    );
    const heading = screen.getByRole('heading', { name: 'Help me find more details' });
    const badge = screen.getByText('draft');
    expect(heading.parentElement?.parentElement).toContainElement(badge);
    expect(heading.parentElement?.parentElement).toHaveClass('overflow-hidden');
    expect(heading.parentElement?.parentElement).not.toHaveClass('flex-wrap');
    expect(badge).toHaveClass('text-text-secondary');
    expect(heading.parentElement).toHaveTextContent('sess-1');
    expect(badge.compareDocumentPosition(screen.getByText('sess-1')) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
    expect(screen.getByText('tfg.source').closest('[data-slot="session-metadata-tags"]')).not.toContainElement(badge);
  });

  it('shows a saved badge when the session used a saved agent', () => {
    render(
      <AgentSessionDetailHeader
        title="Help me find more details"
        sessionId="sess-1"
        onClose={() => undefined}
        agentBinding="saved"
      />,
    );
    const badge = screen.getByText('saved');
    expect(
      screen.getByRole('heading', { name: 'Help me find more details' }).parentElement?.parentElement,
    ).toContainElement(badge);
    expect(
      screen.getByRole('heading', { name: 'Help me find more details' }).parentElement?.parentElement,
    ).not.toHaveClass('flex-wrap');
    expect(screen.queryByText('draft')).not.toBeInTheDocument();
    expect(document.querySelector('[data-slot="session-metadata-tags"]')).not.toBeInTheDocument();
  });

  it('hides create-agent intent keys from session metadata tags', () => {
    const { container } = render(
      <AgentSessionDetailHeader
        title="Help me find more details"
        sessionId="sess-1"
        onClose={() => undefined}
        metadata={{
          is_create_agent: 'true',
          'tfg.is_create_agent': 'true',
          env: 'production',
        }}
      />,
    );

    expect(container.querySelector('[data-slot="session-metadata-tags"]')).toBeInTheDocument();
    expect(screen.queryByText('is_create_agent')).not.toBeInTheDocument();
    expect(screen.queryByText('tfg.is_create_agent')).not.toBeInTheDocument();
    expect(screen.getByText('env')).toBeInTheDocument();
    expect(screen.getByText('production')).toBeInTheDocument();
  });
});
