import { describe, expect, it, vi } from 'vitest';

import {
  createChannelServer,
  slackWebhookUrl,
} from '@/plugins/trueforge-agent-server-adapter/channels/channelServer.js';
import type { TrueForge } from '@truefoundry/trueforge-sdk';

const redacted = 'xox-***REDACTED***-abc';

function wireChannel(
  overrides: {
    id?: string;
    agentName?: string;
    status?: 'active' | 'paused';
    continuesConversation?: boolean;
    selfSubscribe?: boolean;
  } = {},
) {
  return {
    id: overrides.id ?? 'ch-1',
    agentName: overrides.agentName ?? 'alpha',
    status: overrides.status ?? 'active',
    createdAt: new Date('2024-01-01T00:00:00.000Z'),
    updatedAt: new Date('2024-01-02T00:00:00.000Z'),
    createdBySubject: {
      subjectId: 'user-1',
      subjectType: 'user',
      subjectDisplayName: 'alice@example.com',
    },
    manifest: {
      type: 'slack' as const,
      appId: 'A0123PROD01',
      teamId: 'T07ABC12345',
      signingSecret: redacted,
      botToken: redacted,
      continuesConversation: overrides.continuesConversation ?? true,
      selfSubscribe: overrides.selfSubscribe ?? false,
    },
  };
}

function mockClient(
  overrides: {
    agents?: Array<{ id: string; name: string }>;
    list?: ReturnType<typeof vi.fn>;
    get?: ReturnType<typeof vi.fn>;
    create?: ReturnType<typeof vi.fn>;
    update?: ReturnType<typeof vi.fn>;
    delete?: ReturnType<typeof vi.fn>;
  } = {},
): TrueForge {
  const agents = overrides.agents ?? [
    { id: 'a1', name: 'alpha' },
    { id: 'a2', name: 'beta' },
  ];
  return {
    agents: {
      list: vi.fn(async () => ({
        data: agents,
        response: { pagination: { limit: 50 } },
        hasNextPage: () => false,
        getNextPage: async () => undefined,
      })),
    },
    channels: {
      list:
        overrides.list ??
        vi.fn(async () => ({
          data: [wireChannel()],
          response: { pagination: { limit: 25 } },
          hasNextPage: () => false,
          getNextPage: async () => undefined,
        })),
      get: overrides.get ?? vi.fn(async () => ({ data: wireChannel({ status: 'paused' }) })),
      create: overrides.create ?? vi.fn(async () => ({ data: wireChannel() })),
      update: overrides.update ?? vi.fn(async () => ({ data: wireChannel({ status: 'paused' }) })),
      delete: overrides.delete ?? vi.fn(async () => ({})),
    },
  } as unknown as TrueForge;
}

describe('createChannelServer', () => {
  it('maps agentIds to agentNames and reads status from the channel', async () => {
    const list = vi.fn(async () => ({
      data: [wireChannel({ status: 'paused', continuesConversation: false, selfSubscribe: true })],
      response: { pagination: { limit: 10, nextPageToken: 'tok', previousPageToken: 'prev' } },
      hasNextPage: () => true,
      getNextPage: async () => undefined,
    }));
    const server = createChannelServer({ client: mockClient({ list }), baseUrl: 'https://forge.example' });

    const page = await server.listChannels({ agentIds: ['a1', 'a2'], limit: 10, pageToken: 'prev' });

    expect(list).toHaveBeenCalledWith({
      limit: 10,
      pageToken: 'prev',
      agentNames: 'alpha,beta',
    });
    expect(page.data).toHaveLength(1);
    expect(page.data[0]).toMatchObject({
      id: 'ch-1',
      agentId: 'a1',
      agentName: 'alpha',
      status: 'paused',
      createdAt: '2024-01-01T00:00:00.000Z',
      updatedAt: '2024-01-02T00:00:00.000Z',
      manifest: {
        type: 'slack',
        appId: 'A0123PROD01',
        teamId: 'T07ABC12345',
        signingSecret: redacted,
        botToken: redacted,
        continuesConversation: false,
        selfSubscribe: true,
      },
    });
    expect(page.data[0]?.manifest).not.toHaveProperty('status');
    expect(page.nextPageToken).toBe('tok');
    expect(page.previousPageToken).toBe('prev');
    expect(server.slackWebhookUrl).toBe('https://forge.example/api/v1/webhooks/slack');
  });

  it('returns an empty list without calling the API when agentIds is empty', async () => {
    const list = vi.fn();
    const client = mockClient({ list });
    const server = createChannelServer({ client });

    await expect(server.listChannels({ agentIds: [] })).resolves.toEqual({ data: [] });
    expect(list).not.toHaveBeenCalled();
    expect(client.agents.list).not.toHaveBeenCalled();
  });

  it('sends status beside the manifest for create and pause', async () => {
    const create = vi.fn(async () => ({ data: wireChannel() }));
    const update = vi.fn(async () => ({ data: wireChannel({ status: 'paused' }) }));
    const server = createChannelServer({ client: mockClient({ create, update }) });
    const manifest = {
      type: 'slack' as const,
      appId: 'A0123PROD01',
      teamId: 'T07ABC12345',
      signingSecret: 'signing',
      botToken: 'xoxb-token',
      continuesConversation: true,
      selfSubscribe: true,
    };

    await server.createChannel({ agentId: 'a1', manifest, status: 'active' });
    expect(create).toHaveBeenCalledWith({
      agentName: 'alpha',
      status: 'active',
      manifest,
    });

    await server.updateChannel({
      id: 'ch-1',
      status: 'paused',
      manifest: { ...manifest, signingSecret: redacted, botToken: redacted },
    });
    expect(update).toHaveBeenCalledWith('ch-1', {
      status: 'paused',
      manifest: {
        ...manifest,
        signingSecret: redacted,
        botToken: redacted,
      },
    });
  });

  it('caps list limit at 25', async () => {
    const list = vi.fn(async () => ({
      data: [],
      response: { pagination: { limit: 25 } },
      hasNextPage: () => false,
      getNextPage: async () => undefined,
    }));
    const server = createChannelServer({ client: mockClient({ list }) });
    await server.listChannels({ agentIds: ['a1'], limit: 100 });
    expect(list).toHaveBeenCalledWith({ limit: 25, agentNames: 'alpha' });
  });
});

describe('slackWebhookUrl', () => {
  it('joins the resolved base URL with the Slack webhook path', () => {
    expect(slackWebhookUrl('https://forge.example/')).toBe('https://forge.example/api/v1/webhooks/slack');
  });
});
