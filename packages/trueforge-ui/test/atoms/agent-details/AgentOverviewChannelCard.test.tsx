// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import AgentOverview from '@/atoms/agent-details/AgentOverview.js';
import { ServerProvider } from '@/server/ServerContext.js';
import type { AgentDetail, Channel } from '@/server/types.js';
import { SlotsProvider } from '@/theme/SlotsProvider.js';
import { createMockAgentUIServer, createMockCapabilities, createMockChannelServer } from '../../server/mockServer.js';

const detail: AgentDetail = {
  agentId: 'agent-1',
  name: 'release-notes-writer',
  agentSpec: {
    model: { type: 'fixed', name: 'openai/gpt-5.1' },
    instructions: 'Write release notes.',
  },
};

const live: Channel = {
  id: 'ch-live',
  agentId: 'agent-1',
  status: 'active',
  manifest: {
    type: 'slack',
    appId: 'A0123PROD01',
    teamId: 'T07ABC12345',
    signingSecret: '***REDACTED***',
    botToken: '***REDACTED***',
    continuesConversation: true,
  },
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-10T12:00:00.000Z',
};

function renderOverview(channels?: Channel[]) {
  const server = createMockAgentUIServer(
    channels === undefined
      ? {}
      : {
          channels: createMockChannelServer({
            listChannels: async () => ({ data: channels }),
          }),
        },
  );
  render(
    <SlotsProvider>
      <ServerProvider server={server}>
        <AgentOverview detail={detail} />
      </ServerProvider>
    </SlotsProvider>,
  );
}

describe('AgentOverview chat channel card', () => {
  it('shows the connected Slack app after skills', async () => {
    renderOverview([live]);

    expect(await screen.findByText('Chat Channel')).toBeInTheDocument();
    expect(screen.queryByText('A0123PROD01')).not.toBeInTheDocument();
    expect(screen.getByText('Live')).toBeInTheDocument();
  });

  it('shows every returned channel for the agent', async () => {
    renderOverview([
      live,
      {
        ...live,
        id: 'ch-paused',
        status: 'paused',
        manifest: { ...live.manifest, appId: 'A0456PROD02' },
      },
    ]);

    expect(await screen.findByRole('heading', { name: 'Chat Channel (2)' })).toBeInTheDocument();
    expect(screen.getByText('Live')).toBeInTheDocument();
    expect(screen.getByText('Paused')).toBeInTheDocument();
  });

  it('hides the card when no channel is returned', async () => {
    renderOverview([]);

    expect(await screen.findByText('Attached Skills')).toBeInTheDocument();
    expect(screen.queryByText('Chat Channel')).not.toBeInTheDocument();
  });

  it('hides the card and skips the channel request when the channels flag is off', async () => {
    const listChannels = vi.fn(async () => ({ data: [live] }));
    const server = createMockAgentUIServer({ channels: createMockChannelServer({ listChannels }) });
    render(
      <SlotsProvider>
        <ServerProvider server={server} capabilities={createMockCapabilities({ channels: { enabled: false } })}>
          <AgentOverview detail={detail} />
        </ServerProvider>
      </SlotsProvider>,
    );

    expect(await screen.findByText('Attached Skills')).toBeInTheDocument();
    expect(screen.queryByText('Chat Channel')).not.toBeInTheDocument();
    expect(listChannels).not.toHaveBeenCalled();
  });
});
