// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import { ChannelFormDrawer } from '@/atoms/channels/ChannelFormDrawer.js';
import { ToasterProvider } from '@/containers/ToasterContainer.js';
import { ServerProvider } from '@/server/ServerContext.js';
import type { Channel, ChannelServer } from '@/server/types.js';
import { createMockAgentUIServer, createMockChannelServer } from '../../server/mockServer.js';

const redacted = 'xox-***REDACTED***-abc';

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.show = function show() {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute('open');
    this.dispatchEvent(new Event('close'));
  };
});

const existing: Channel = {
  id: 'ch-live',
  agentId: 'agent-1',
  agentName: 'alpha',
  status: 'active',
  manifest: {
    type: 'slack',
    appId: 'A0123PROD01',
    teamId: 'T07ABC12345',
    signingSecret: redacted,
    botToken: redacted,
    continuesConversation: true,
    selfSubscribe: false,
  },
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-10T12:00:00.000Z',
};

function httpError(message: string): Error {
  return Object.assign(new Error(message), { body: { error: { message } } });
}

function renderDrawer({
  mode,
  channel,
  createChannel,
  updateChannel,
}: {
  mode: 'create' | 'edit';
  channel?: Channel;
  createChannel?: ChannelServer['createChannel'];
  updateChannel?: ChannelServer['updateChannel'];
}) {
  const server = createMockAgentUIServer({
    channels: createMockChannelServer({
      createChannel:
        createChannel ??
        (async req => ({
          ...existing,
          manifest: req.manifest,
          status: req.status ?? 'active',
        })),
      updateChannel:
        updateChannel ??
        (async req => ({
          ...existing,
          manifest: req.manifest,
          status: req.status,
        })),
      slackWebhookUrl: 'https://forge.example/api/v1/webhooks/slack',
    }),
  });
  render(
    <ServerProvider server={server}>
      <ToasterProvider>
        <ChannelFormDrawer
          open
          mode={mode}
          agentId="agent-1"
          agentName="alpha"
          onOpenChange={() => undefined}
          {...(channel == null ? {} : { channel })}
        />
      </ToasterProvider>
    </ServerProvider>,
  );
}

describe('ChannelFormDrawer', () => {
  it('keeps the Slack Request URL above Keep replying in threads and visible when that toggle is off', () => {
    renderDrawer({ mode: 'create' });

    expect(screen.queryByText('Connect a Slack app to this agent.')).not.toBeInTheDocument();
    const webhook = screen.getByLabelText('Slack Request URL');
    const keepReplying = screen.getByRole('switch', { name: 'Keep replying in threads' });
    expect(webhook.compareDocumentPosition(keepReplying) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    fireEvent.click(keepReplying);
    expect(screen.getByLabelText('Slack Request URL')).toBeInTheDocument();
  });

  it('places Workspace ID after Bot token and shows field help on the info icons', () => {
    renderDrawer({ mode: 'create' });

    const botToken = screen.getByLabelText('Bot token');
    const workspaceId = screen.getByLabelText('Workspace ID');
    expect(botToken.compareDocumentPosition(workspaceId) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    expect(
      screen.queryByText('After the bot is mentioned in a thread, keep replying there without another mention.'),
    ).not.toBeInTheDocument();

    fireEvent.mouseEnter(screen.getByRole('button', { name: 'About Signing secret' }));
    expect(screen.getByRole('tooltip')).toHaveTextContent(
      'Find this in the Slack app under Basic Information → App Credentials → Signing Secret.',
    );
    fireEvent.mouseLeave(screen.getByRole('button', { name: 'About Signing secret' }));

    fireEvent.mouseEnter(screen.getByRole('button', { name: 'About Bot token' }));
    expect(screen.getByRole('tooltip')).toHaveTextContent(
      'Find this in the Slack app under OAuth & Permissions. The Bot User OAuth Token starts with xoxb-.',
    );
    fireEvent.mouseLeave(screen.getByRole('button', { name: 'About Bot token' }));

    fireEvent.mouseEnter(screen.getByRole('button', { name: 'About Keep replying in threads' }));
    expect(screen.getByRole('tooltip')).toHaveTextContent(
      'After the bot is mentioned in a thread, keep replying there without another mention.',
    );
    fireEvent.mouseLeave(screen.getByRole('button', { name: 'About Keep replying in threads' }));

    fireEvent.mouseEnter(screen.getByRole('button', { name: 'About Listen to threads the agent starts' }));
    expect(screen.getByRole('tooltip')).toHaveTextContent(
      'After the agent posts in Slack, users can reply in the thread, and the agent can read the thread and keep answering with context.',
    );
  });

  it('offers Slack, Teams and Other and copies the manifest on create', async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    renderDrawer({ mode: 'create' });

    expect(screen.getByRole('radio', { name: 'Slack' })).toBeChecked();
    expect(screen.getByRole('radio', { name: /Teams/ })).toBeDisabled();
    expect(screen.getByRole('radio', { name: /Other/ })).toBeDisabled();
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    fireEvent.click(screen.getByRole('button', { name: 'Open Slack' }));
    expect(open).toHaveBeenCalledWith('https://api.slack.com/apps', '_blank', 'noopener,noreferrer');

    fireEvent.click(screen.getByRole('button', { name: 'Copy manifest' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(expect.stringContaining('display_information:')));
  });

  it('creates a channel from the form', async () => {
    const createChannel = vi.fn(async req => ({
      ...existing,
      manifest: req.manifest,
      status: req.status ?? 'active',
    }));
    renderDrawer({ mode: 'create', createChannel });

    fireEvent.change(screen.getByLabelText('Workspace ID'), { target: { value: 'T07ABC12345' } });
    fireEvent.change(screen.getByLabelText('App ID'), { target: { value: 'A0123PROD01' } });
    fireEvent.change(screen.getByLabelText('Signing secret'), { target: { value: 'signing' } });
    fireEvent.change(screen.getByLabelText('Bot token'), { target: { value: 'xoxb-token' } });
    expect(
      screen.queryByText(
        'Replies in those threads can reach the agent without an @mention, including replies from anyone who can see the Slack channel. Each reply continues the session that started the thread, so that session’s history is available to the agent and all users in the channel. Turning this off later does not detach threads that were already started.',
      ),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('switch', { name: 'Listen to threads the agent starts' }));
    expect(
      screen.getByText(
        'Replies in those threads can reach the agent without an @mention, including replies from anyone who can see the Slack channel. Each reply continues the session that started the thread, so that session’s history is available to the agent and all users in the channel. Turning this off later does not detach threads that were already started.',
      ),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(createChannel).toHaveBeenCalledWith({
        agentId: 'agent-1',
        status: 'active',
        manifest: {
          type: 'slack',
          appId: 'A0123PROD01',
          teamId: 'T07ABC12345',
          signingSecret: 'signing',
          botToken: 'xoxb-token',
          continuesConversation: true,
          selfSubscribe: true,
        },
      });
    });
    expect(screen.getByDisplayValue('https://forge.example/api/v1/webhooks/slack')).toBeInTheDocument();
  });

  it('sends the stored redacted secrets when edit fields stay blank', async () => {
    const updateChannel = vi.fn(async req => ({ ...existing, ...req }));
    renderDrawer({ mode: 'edit', channel: existing, updateChannel });

    expect(screen.getByLabelText('Signing secret')).toHaveValue('');
    expect(screen.getAllByPlaceholderText('Leave blank to keep the current secret')).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(updateChannel).toHaveBeenCalledWith({
        id: existing.id,
        status: 'active',
        manifest: {
          type: 'slack',
          appId: existing.manifest.appId,
          teamId: existing.manifest.teamId,
          signingSecret: redacted,
          botToken: redacted,
          continuesConversation: true,
          selfSubscribe: false,
        },
      });
    });
  });

  it('keeps selfSubscribe when saving an edit', async () => {
    const subscribed: Channel = {
      ...existing,
      manifest: { ...existing.manifest, selfSubscribe: true },
    };
    const updateChannel = vi.fn(async req => ({ ...subscribed, ...req }));
    renderDrawer({ mode: 'edit', channel: subscribed, updateChannel });

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(updateChannel).toHaveBeenCalledWith(
        expect.objectContaining({
          manifest: expect.objectContaining({ selfSubscribe: true }),
        }),
      );
    });
  });

  it('rotates a secret when the edit field is filled', async () => {
    const updateChannel = vi.fn(async req => ({ ...existing, ...req }));
    renderDrawer({ mode: 'edit', channel: existing, updateChannel });

    fireEvent.change(screen.getByLabelText('Bot token'), { target: { value: 'xoxb-rotated' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(updateChannel).toHaveBeenCalledWith(
        expect.objectContaining({
          manifest: expect.objectContaining({
            signingSecret: redacted,
            botToken: 'xoxb-rotated',
          }),
        }),
      );
    });
  });

  it.each([
    ['Slack rejected the credentials', '400'],
    ['This agent already has a Slack channel', '409'],
    ['Slack is unavailable', '502'],
  ])('keeps the form and toasts a %s error', async message => {
    const createChannel = vi.fn(async () => {
      throw httpError(message);
    });
    renderDrawer({ mode: 'create', createChannel });

    fireEvent.change(screen.getByLabelText('Workspace ID'), { target: { value: 'T07ABC12345' } });
    fireEvent.change(screen.getByLabelText('App ID'), { target: { value: 'A0123PROD01' } });
    fireEvent.change(screen.getByLabelText('Signing secret'), { target: { value: 'signing' } });
    fireEvent.change(screen.getByLabelText('Bot token'), { target: { value: 'xoxb-token' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    expect(screen.getByLabelText('App ID')).toHaveValue('A0123PROD01');
  });
});
