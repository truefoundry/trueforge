/**
 * Temporary ChannelServer until the SDK exposes `client.channels` (BE #1712).
 * Returns a couple of Slack rows scoped to the requested agent so the listing UI can ship.
 */
import type {
  Channel,
  ChannelServer,
  CreateChannelRequest,
  ListChannelsParams,
  ListResult,
  UpdateChannelRequest,
} from '../../../server/types.js';

const REDACTED = '••••••••';

function mockChannelsForAgent(agentId: string): Channel[] {
  return [
    {
      id: `mock-ch-slack-active-${agentId}`,
      name: 'slack-prod',
      agentId,
      manifest: {
        type: 'slack',
        appId: 'A0123PROD01',
        signingSecret: REDACTED,
        botToken: REDACTED,
        status: 'active',
      },
      createdBySubject: {
        subjectId: 'user-alex',
        subjectType: 'user',
        subjectDisplayName: 'Alex Chen',
      },
      createdAt: '2026-12-01T10:00:00.000Z',
      updatedAt: '2026-12-10T12:00:00.000Z',
    },
    {
      id: `mock-ch-slack-paused-${agentId}`,
      name: 'slack-staging',
      agentId,
      manifest: {
        type: 'slack',
        appId: 'A0123STAGE1',
        signingSecret: REDACTED,
        botToken: REDACTED,
        status: 'paused',
      },
      createdBySubject: {
        subjectId: 'user-sam',
        subjectType: 'user',
        subjectDisplayName: 'Sam Rivera',
      },
      createdAt: '2026-11-15T08:30:00.000Z',
      updatedAt: '2026-12-05T16:45:00.000Z',
    },
  ];
}

async function notImplemented(operation: string): Promise<never> {
  throw new Error(`Mock ChannelServer does not support ${operation} yet.`);
}

export function createMockChannelServer(overrides: Partial<ChannelServer> = {}): ChannelServer {
  return {
    async listChannels(req?: ListChannelsParams): Promise<ListResult<Channel>> {
      const agentId = req?.agentId;
      const data =
        agentId == null || agentId === '' ? mockChannelsForAgent('mock-agent') : mockChannelsForAgent(agentId);
      return { data };
    },
    async getChannel({ id }): Promise<Channel> {
      const match = /^mock-ch-slack-(?:active|paused)-(.+)$/.exec(id);
      if (match?.[1] != null) {
        const channel = mockChannelsForAgent(match[1]).find(row => row.id === id);
        if (channel != null) return channel;
      }
      return notImplemented(`getChannel(${id})`);
    },
    createChannel(_req: CreateChannelRequest): Promise<Channel> {
      return notImplemented('createChannel');
    },
    updateChannel(_req: UpdateChannelRequest): Promise<Channel> {
      return notImplemented('updateChannel');
    },
    deleteChannel(_req: { id: string }): Promise<void> {
      return notImplemented('deleteChannel');
    },
    ...overrides,
  };
}
