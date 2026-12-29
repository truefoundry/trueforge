// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { ChannelsPage } from '@/atoms/channels/ChannelsPage.js';
import { ToasterProvider } from '@/containers/ToasterContainer.js';
import { ServerProvider } from '@/server/ServerContext.js';
import type { Channel, ListPermissionsResponse } from '@/server/types.js';
import { replaceChannelShareSearch } from '@/utils/channelShareUrl.js';
import { createMockAgentUIServer, createMockChannelServer } from '../../server/mockServer.js';

const live: Channel = {
  id: 'ch-live',
  agentId: 'agent-1',
  agentName: 'alpha',
  status: 'active',
  manifest: {
    type: 'slack',
    appId: 'A0123PROD01',
    teamId: 'T07ABC12345',
    signingSecret: '***REDACTED***',
    botToken: '***REDACTED***',
    continuesConversation: true,
  },
  createdBySubject: {
    subjectId: 'user-alex',
    subjectType: 'user',
    subjectDisplayName: 'Alex Chen',
  },
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-10T12:00:00.000Z',
};

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute('open');
    this.dispatchEvent(new Event('close'));
  };
});

afterEach(() => {
  window.history.replaceState(null, '', '/');
});

function renderPage({
  agentId = 'agent-1',
  channels = [live],
  listError,
  listChannels,
  updateChannel,
  deleteChannel,
  permissions,
  listPermissions,
}: {
  agentId?: string;
  channels?: Channel[];
  listError?: Error;
  listChannels?: () => Promise<{ data: Channel[] }>;
  updateChannel?: (req: { id: string; manifest: Channel['manifest']; status: Channel['status'] }) => Promise<Channel>;
  deleteChannel?: (req: { id: string }) => Promise<void>;
  permissions?: ListPermissionsResponse['data']['permissions'];
  listPermissions?: () => Promise<ListPermissionsResponse>;
} = {}) {
  const channelServer = createMockChannelServer({
    listChannels: listChannels
      ? listChannels
      : async () => {
          if (listError != null) throw listError;
          return { data: channels };
        },
    updateChannel: updateChannel ?? (async req => ({ ...live, ...req, status: req.status })),
    deleteChannel: deleteChannel ?? (async () => undefined),
    slackWebhookUrl: 'https://forge.example/api/v1/webhooks/slack',
  });
  const server = createMockAgentUIServer({
    channels: channelServer,
    ...(permissions == null
      ? {}
      : {
          permissions: {
            listPermissions: async ({ resourceType }) => ({
              data: { type: resourceType, permissions },
            }),
          },
        }),
    ...(listPermissions == null ? {} : { permissions: { listPermissions } }),
  });
  render(
    <ServerProvider server={server}>
      <ToasterProvider>
        <ChannelsPage agentId={agentId} agentName="alpha" />
      </ToasterProvider>
    </ServerProvider>,
  );
  return { channelServer };
}

describe('ChannelsPage', () => {
  it('lists the agent Slack channel', async () => {
    renderPage();

    expect(await screen.findByText('Slack')).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Channel' })).toBeInTheDocument();
    expect(screen.getByText('Live')).toBeInTheDocument();
  });

  it('shows a loading skeleton before the list arrives', async () => {
    let release: ((value: { data: Channel[] }) => void) | undefined;
    const pending = new Promise<{ data: Channel[] }>(resolve => {
      release = resolve;
    });
    renderPage({ listChannels: () => pending });

    expect(screen.getByRole('status', { name: 'Loading channels' })).toBeInTheDocument();
    release?.({ data: [live] });
    expect(await screen.findByText('Slack')).toBeInTheDocument();
  });

  it('filters by app id search', async () => {
    renderPage();

    expect(await screen.findByText('Slack')).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText('Search chat channels'), { target: { value: 'missing' } });

    await waitFor(() => {
      expect(screen.queryByText('Slack')).not.toBeInTheDocument();
    });
    expect(screen.getByText('No Chat Channels Found')).toBeInTheDocument();
  });

  it('filters by status', async () => {
    renderPage();

    expect(await screen.findByText('Live')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Filter by status' }));
    fireEvent.click(await screen.findByRole('option', { name: 'Paused' }));

    await waitFor(() => {
      expect(screen.queryByText('Slack')).not.toBeInTheDocument();
    });
    expect(screen.getByText('No Chat Channels Found')).toBeInTheDocument();
  });

  it('shows the empty state when the agent has no channel', async () => {
    renderPage({ channels: [] });

    expect(await screen.findByText('No Chat Channels Found')).toBeInTheDocument();
    expect(screen.getByText('Connect Slack to let people talk to this agent.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'New Chat Channel' })).toBeEnabled();
  });

  it('shows a load error', async () => {
    renderPage({ listError: new Error('network down') });

    expect(await screen.findByText("Couldn't load chat channels")).toBeInTheDocument();
    expect(screen.getByText('network down')).toBeInTheDocument();
  });

  it('disables New Chat Channel once a Slack channel exists', async () => {
    renderPage();

    expect(await screen.findByText('Slack')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'New Chat Channel' })).toBeDisabled();
  });

  it('disables create and row actions without agent MANAGE', async () => {
    renderPage({
      channels: [],
      permissions: { 'agent-1': ['USE'] },
    });

    expect(await screen.findByText('No Chat Channels Found')).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'New Chat Channel' })).toBeDisabled();
    });
  });

  describe('create link', () => {
    function deferredPermissions() {
      let resolve: (value: ListPermissionsResponse) => void = () => undefined;
      const promise = new Promise<ListPermissionsResponse>(res => {
        resolve = res;
      });
      return {
        listPermissions: () => promise,
        grant: (granted: ListPermissionsResponse['data']['permissions'][string]) =>
          resolve({ data: { type: 'agent', permissions: { 'agent-1': granted } } }),
      };
    }

    it('keeps the create drawer open when the list loads before permissions', async () => {
      window.history.replaceState(null, '', '/?channelIsNew=true');
      const { listPermissions, grant } = deferredPermissions();
      renderPage({ channels: [], listPermissions });

      expect(await screen.findByText('No Chat Channels Found')).toBeInTheDocument();
      expect(screen.getByRole('dialog')).toBeInTheDocument();

      grant(['MANAGE']);
      await waitFor(() => {
        expect(screen.getByRole('button', { name: 'New Chat Channel' })).toBeEnabled();
      });
      expect(screen.getByRole('dialog')).toBeInTheDocument();
    });

    it('closes the create drawer once permissions load without MANAGE', async () => {
      window.history.replaceState(null, '', '/?channelIsNew=true');
      const { listPermissions, grant } = deferredPermissions();
      renderPage({ channels: [], listPermissions });

      expect(await screen.findByText('No Chat Channels Found')).toBeInTheDocument();
      expect(screen.getByRole('dialog')).toBeInTheDocument();

      grant(['USE']);
      await waitFor(() => {
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      });
    });

    it('opens the create drawer when the link fires while permissions load', async () => {
      const { listPermissions, grant } = deferredPermissions();
      renderPage({ channels: [], listPermissions });
      expect(await screen.findByText('No Chat Channels Found')).toBeInTheDocument();

      act(() => {
        replaceChannelShareSearch({ isNew: true });
      });
      grant(['MANAGE']);

      expect(await screen.findByRole('dialog')).toBeInTheDocument();
      expect(new URL(window.location.href).searchParams.get('channelIsNew')).toBeNull();
    });
  });

  describe('pause and resume', () => {
    async function openToggleDialog(action: 'Pause' | 'Resume') {
      fireEvent.click(await screen.findByRole('button', { name: 'Actions for A0123PROD01' }));
      fireEvent.click(await screen.findByRole('menuitem', { name: action }));
      return screen.findByRole('dialog', { name: `${action} chat channel?` });
    }

    it('pauses a live channel with the full manifest after confirmation', async () => {
      const updateChannel = vi.fn(async req => ({ ...live, status: req.status }));
      renderPage({ updateChannel });

      await openToggleDialog('Pause');
      expect(updateChannel).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole('button', { name: 'Pause channel' }));

      await waitFor(() => {
        expect(updateChannel).toHaveBeenCalledWith({
          id: live.id,
          manifest: live.manifest,
          status: 'paused',
        });
      });
    });

    it('resumes a paused channel after confirmation', async () => {
      const paused: Channel = { ...live, status: 'paused' };
      const updateChannel = vi.fn(async req => ({ ...paused, status: req.status }));
      renderPage({ channels: [paused], updateChannel });

      await openToggleDialog('Resume');
      fireEvent.click(screen.getByRole('button', { name: 'Resume channel' }));

      await waitFor(() => {
        expect(updateChannel).toHaveBeenCalledWith({
          id: paused.id,
          manifest: paused.manifest,
          status: 'active',
        });
      });
    });

    it('leaves the channel untouched when cancelled', async () => {
      const updateChannel = vi.fn(async req => ({ ...live, status: req.status }));
      renderPage({ updateChannel });

      await openToggleDialog('Pause');
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(updateChannel).not.toHaveBeenCalled();
    });

    it('locks the dialog while the update is in flight', async () => {
      let release: (value: Channel) => void = () => undefined;
      const pending = new Promise<Channel>(resolve => {
        release = resolve;
      });
      renderPage({ updateChannel: () => pending });

      const dialog = await openToggleDialog('Pause');
      fireEvent.click(screen.getByRole('button', { name: 'Pause channel' }));

      expect(screen.getByRole('button', { name: 'Pause channel' })).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
      fireEvent(dialog, new Event('cancel', { cancelable: true }));
      expect(screen.getByRole('dialog')).toBeInTheDocument();

      release({ ...live, status: 'paused' });
      await waitFor(() => {
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      });
    });

    it('shows a failed update in a toast and keeps the dialog retryable', async () => {
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      renderPage({
        updateChannel: async () => {
          throw new Error('update rejected');
        },
      });

      await openToggleDialog('Pause');
      fireEvent.click(screen.getByRole('button', { name: 'Pause channel' }));

      const toast = await screen.findByRole('alert');
      expect(toast).toHaveTextContent('Something went wrong');
      expect(toast).toHaveTextContent('update rejected');
      expect(screen.getByText(/The bot will stop receiving messages/)).not.toHaveTextContent('update rejected');
      expect(screen.getByRole('dialog')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Pause channel' })).toBeEnabled();

      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      await waitFor(() => {
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        expect(screen.getByRole('alert')).toHaveTextContent('update rejected');
      });
      consoleError.mockRestore();
    });
  });

  it('deletes a channel after confirmation', async () => {
    const deleteChannel = vi.fn(async () => undefined);
    renderPage({ deleteChannel });

    expect(await screen.findByText('Slack')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Actions for A0123PROD01' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Delete' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));

    await waitFor(() => {
      expect(deleteChannel).toHaveBeenCalledWith({ id: live.id });
    });
  });
});
