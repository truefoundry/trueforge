// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { ChannelsPage } from '@/atoms/channels/ChannelsPage.js';
import { createMockChannelServer } from '@/plugins/trueforge-agent-server-adapter/channels/mockChannelServer.js';
import { ServerProvider } from '@/server/ServerContext.js';
import { createMockAgentUIServer } from '../../server/mockServer.js';

function renderPage({ agentId = 'agent-1' }: { agentId?: string } = {}) {
  const channels = createMockChannelServer();
  const server = createMockAgentUIServer({ channels });
  render(
    <ServerProvider server={server}>
      <ChannelsPage agentId={agentId} />
    </ServerProvider>,
  );
  return { channels };
}

describe('ChannelsPage', () => {
  it('lists mock channels for the agent', async () => {
    renderPage();

    expect(await screen.findByText('slack-prod')).toBeInTheDocument();
    expect(screen.getByText('slack-staging')).toBeInTheDocument();
    expect(screen.getByText('A0123PROD01')).toBeInTheDocument();
    expect(screen.getByText('Active')).toBeInTheDocument();
    expect(screen.getByText('Paused')).toBeInTheDocument();
  });

  it('filters by name search', async () => {
    renderPage();

    expect(await screen.findByText('slack-prod')).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText('Search channels by name'), { target: { value: 'staging' } });

    await waitFor(() => {
      expect(screen.queryByText('slack-prod')).not.toBeInTheDocument();
    });
    expect(screen.getByText('slack-staging')).toBeInTheDocument();
  });

  it('filters by status', async () => {
    renderPage();

    expect(await screen.findByText('slack-prod')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Filter by status' }));
    fireEvent.click(await screen.findByRole('option', { name: 'Paused' }));

    await waitFor(() => {
      expect(screen.queryByText('slack-prod')).not.toBeInTheDocument();
    });
    expect(screen.getByText('slack-staging')).toBeInTheDocument();
  });
});
