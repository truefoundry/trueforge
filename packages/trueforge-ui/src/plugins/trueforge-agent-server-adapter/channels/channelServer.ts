/**
 * Harness ChannelServer adapter — maps flat runtime DTOs to SDK wire (manifest + agentName).
 */
import type { TrueForge, TrueForgeApi } from '@truefoundry/trueforge-sdk';
import {
  SLACK_CHANNEL_TYPE,
  type Channel,
  type ChannelManifest,
  type ChannelServer,
  type CreateChannelRequest,
  type ListChannelsParams,
  type ListResult,
  type UpdateChannelRequest,
} from '../../../server/types.js';
import { loadAgentIndex, resolveAgentName, type AgentIndex } from '../agentsList.js';
import { toListResult } from '../chatServer.js';
import { resolveTrueForgeBaseUrl } from '../client.js';

/** Matches API PAGE_LIMIT for channels list. */
const CHANNELS_PAGE_LIMIT = 25;

const SLACK_WEBHOOK_PATH = '/api/v1/webhooks/slack';

export function slackWebhookUrl(baseUrl?: string): string {
  return `${resolveTrueForgeBaseUrl(baseUrl ?? '/').replace(/\/$/, '')}${SLACK_WEBHOOK_PATH}`;
}

function toIsoInstant(value: Date | string): string {
  if (value instanceof Date) return value.toISOString();
  return value;
}

function toUiManifest(manifest: TrueForgeApi.ChannelManifest): ChannelManifest {
  return {
    type: SLACK_CHANNEL_TYPE,
    appId: manifest.appId,
    teamId: manifest.teamId,
    signingSecret: manifest.signingSecret,
    botToken: manifest.botToken,
    continuesConversation: manifest.continuesConversation ?? true,
    selfSubscribe: manifest.selfSubscribe ?? false,
  };
}

function toUiChannel(wire: TrueForgeApi.Channel, index: AgentIndex): Channel {
  const agentId = index.nameToId.get(wire.agentName) ?? wire.agentName;
  return {
    id: wire.id,
    agentId,
    agentName: wire.agentName,
    status: wire.status,
    manifest: toUiManifest(wire.manifest),
    createdBySubject: wire.createdBySubject,
    createdAt: toIsoInstant(wire.createdAt),
    updatedAt: toIsoInstant(wire.updatedAt),
  };
}

function toWireManifest(manifest: ChannelManifest): TrueForgeApi.ChannelManifest {
  return {
    type: SLACK_CHANNEL_TYPE,
    appId: manifest.appId,
    teamId: manifest.teamId,
    signingSecret: manifest.signingSecret,
    botToken: manifest.botToken,
    continuesConversation: manifest.continuesConversation ?? true,
    selfSubscribe: manifest.selfSubscribe ?? false,
  };
}

export function createChannelServer(options: { client: TrueForge; baseUrl?: string }): ChannelServer {
  const { client, baseUrl } = options;

  return {
    slackWebhookUrl: slackWebhookUrl(baseUrl),

    async listChannels(req: ListChannelsParams): Promise<ListResult<Channel>> {
      const agentIds = req.agentIds.filter(id => id !== '');
      if (agentIds.length === 0) return { data: [] };
      const index = await loadAgentIndex(client);
      const agentNames = [...new Set(agentIds)].map(id => resolveAgentName({ agentId: id, index })).join(',');
      const limit = Math.min(Math.max(req.limit ?? CHANNELS_PAGE_LIMIT, 1), CHANNELS_PAGE_LIMIT);
      const page = await client.channels.list({
        limit,
        agentNames,
        ...(req.pageToken === undefined || req.pageToken === '' ? {} : { pageToken: req.pageToken }),
      });
      return toListResult(page, row => toUiChannel(row, index));
    },

    async getChannel({ id }): Promise<Channel> {
      const index = await loadAgentIndex(client);
      const { data } = await client.channels.get(id);
      return toUiChannel(data, index);
    },

    async createChannel(req: CreateChannelRequest): Promise<Channel> {
      const index = await loadAgentIndex(client);
      const agentName = resolveAgentName({ agentId: req.agentId, index });
      const { data } = await client.channels.create({
        agentName,
        status: req.status ?? 'active',
        manifest: toWireManifest(req.manifest),
      });
      return toUiChannel(data, index);
    },

    async updateChannel(req: UpdateChannelRequest): Promise<Channel> {
      const index = await loadAgentIndex(client);
      const { data } = await client.channels.update(req.id, {
        status: req.status,
        manifest: toWireManifest(req.manifest),
      });
      return toUiChannel(data, index);
    },

    async deleteChannel({ id }): Promise<void> {
      await client.channels.delete(id);
    },
  };
}
