/**
 * Harness `AgentChatServer` adapter for @truefoundry/trueforge-ui.
 *
 * Runtime contract: opaque mounts (`object`), flat `ListResult` (`data` +
 * page tokens), and `null` normalized to absent. Harness keys MCP mounts by
 * name and returns `null` for optional fields — the maps below bridge both.
 *
 * Skills are name (+ optional preload) refs on the wire (`Skill`).
 *
 * Session create takes `{ name }` or `{ spec }`; reads carry the
 * `reference`/`inline` discriminator, with reference rows already naming their
 * agent. The UI filters with registry `agentId`.
 */
import type { TrueForge, TrueForgeApi } from '@truefoundry/trueforge-sdk';
import { readSessionIsCreateAgent } from '../../atoms/lib/sessionCreateAgent.js';
import type {
  AgentChatServer,
  CreateSessionRequest,
  ListResult,
  Model,
  Session,
  SessionAttachment,
  Turn,
  TurnInboundEventItem,
  TurnInputItem,
  UserMessage,
  UserMessageContent,
} from '../../server/types.js';
import { createTrueForgeClient, type CreateTrueForgeClientOptions } from './client.js';
import { toUiEventItem, toUiInboundEvent, toUiStreamingEvent, toUiTurnState } from './toUiTurnState.js';
import type { HarnessAgentSpec, HarnessMcpServerMount, HarnessSkillMount } from './types.js';

export type { HarnessAgentSpec, HarnessMcpServerMount, HarnessSkillMount } from './types.js';
export type CreateHarnessChatServerOptions = CreateTrueForgeClientOptions & {
  /** Injected client — skips creating one from options. */
  client?: TrueForge;
};

/** UI session with create-agent intent for New Agent builder chrome. */
export type HarnessUiSession = Session<HarnessAgentSpec> & { isCreateAgent: boolean };

export type HarnessCreateSessionRequest = CreateSessionRequest<HarnessAgentSpec>;

function toUiMcpServer(server: TrueForgeApi.McpServer): HarnessMcpServerMount {
  return server;
}

function toUiSkill(skill: TrueForgeApi.Skill): HarnessSkillMount {
  // Wire Skill is name-only. Catalog reconcile restores picker id + display name.
  return { name: skill.name, preload: skill.preload === true };
}

function toHarnessSkill(skill: HarnessSkillMount): TrueForgeApi.Skill {
  // Picker `id` is AvailableSkill.name (attach key); `name` is display — see builder getSkills.
  return { name: skill.id ?? skill.name, preload: skill.preload === true };
}

/** Drop UI draft `id` before admission; Harness MCP mounts are name-keyed. */
export function toHarnessAgentSpec(spec: HarnessAgentSpec): TrueForgeApi.AgentSpec {
  const { skills, mcpServers, ...rest } = spec;
  return {
    ...rest,
    ...(mcpServers === undefined
      ? {}
      : {
          mcpServers: mcpServers.map(server => {
            // Draft picker may round-trip mounts as `{ id, name, ... }`; strip UI-only `id`.
            if ('id' in server) {
              const { id, ...mount } = server;
              void id;
              return mount;
            }
            return server;
          }),
        }),
    ...(skills === undefined ? {} : { skills: skills.map(toHarnessSkill) }),
  };
}

// The API type also lists the legacy model, which responses never carry.
function toUiModel(model: TrueForgeApi.ModelDefinition): Model {
  return 'type' in model ? model : { ...model, type: 'fixed' };
}

export function toUiAgentSpec(spec: TrueForgeApi.AgentSpec): HarnessAgentSpec {
  const { mcpServers, skills, model, ...rest } = spec;
  return {
    ...rest,
    model: toUiModel(model),
    ...(mcpServers && mcpServers.length > 0 ? { mcpServers: mcpServers.map(toUiMcpServer) } : {}),
    ...(skills ? { skills: skills.map(toUiSkill) } : {}),
  };
}

function toUiSession(session: TrueForgeApi.Session): HarnessUiSession {
  return {
    id: session.id,
    isMutable: session.agent.type === 'inline',
    isCreateAgent: readSessionIsCreateAgent(session.metadata),
    createdBy: { id: session.createdBySubject.subjectId, displayName: session.createdBySubject.subjectDisplayName },
    createdAt: session.createdAt,
    updatedAt: session.updatedAt,
    lastTurnDetails: session.lastTurnDetails ?? null,
    metrics: {
      totalTurns: session.metrics.totalTurns,
      totalDurationMs: session.metrics.totalDurationMs,
      ...(session.metrics.totalCostInUsd == null ? {} : { totalCostInUsd: session.metrics.totalCostInUsd }),
    },
    ...(session.title === null ? {} : { title: session.title }),
    // `name` is a create-time snapshot, so references whose agent predates it stay
    // unlabelled; `isMutable` alone keeps them out of the composer.
    ...(session.agent.type === 'reference' && session.agent.name !== null ? { agentName: session.agent.name } : {}),
    ...(session.agent.type === 'inline' ? { agentSpec: toUiAgentSpec(session.agent.spec) } : {}),
    ...(session.metadata != null && Object.keys(session.metadata).length > 0 ? { metadata: session.metadata } : {}),
  };
}

function createSessionMetadata(request: HarnessCreateSessionRequest): Record<string, string> | undefined {
  if (request.metadata === undefined) return undefined;
  return request.metadata;
}

/** Spread drops the interface identity, which is what makes the SDK's index-signature part type accept it. */
function toUiContent(content: TrueForgeApi.UserMessageContent): UserMessageContent {
  return typeof content === 'string' ? content : content.map(part => ({ ...part }));
}

type HarnessTurnInput = NonNullable<TrueForgeApi.Turn['input']>;
type HarnessCreateTurnInput = NonNullable<TrueForgeApi.CreateTurnSessionsStreamRequest['input']>;

function toUiInput(input: HarnessTurnInput): TurnInputItem[] {
  return input.map(item => (item.type === 'user.message' ? { ...item, content: toUiContent(item.content) } : item));
}

function toUiTurn(turn: TrueForgeApi.Turn): Turn {
  const { previousTurnId, input, state, ...rest } = turn;
  return {
    ...rest,
    state: toUiTurnState(state),
    ...(previousTurnId === null ? {} : { previousTurnId }),
    ...(input === undefined ? {} : { input: toUiInput(input) }),
  };
}

export interface HarnessPageSource<T> {
  data: T[];
  response: { pagination: TrueForgeApi.TokenPagination };
}

export function toListResult<TSource, TResult>(
  page: HarnessPageSource<TSource>,
  map: (item: TSource) => TResult | undefined,
): ListResult<TResult> {
  const data: TResult[] = [];
  for (const item of page.data) {
    const mapped = map(item);
    if (mapped !== undefined) data.push(mapped);
  }
  const next = page.response.pagination.nextPageToken;
  const previous = page.response.pagination.previousPageToken;
  return {
    data,
    ...(next === undefined ? {} : { nextPageToken: next }),
    ...(previous === undefined ? {} : { previousPageToken: previous }),
  };
}

/** Integer SSE ids belong to older sequence streams. A missing id is not a cursor. */
function sequenceNumberFromSseId(id: string | undefined): number | undefined {
  if (id === undefined) return undefined;
  const parsed = Number(id);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : undefined;
}

function toHarnessContent(content: UserMessageContent): TrueForgeApi.CreateTurnSessionsStreamRequestInputItemContent {
  if (typeof content === 'string') return content;
  return content.map(part => {
    if (part.type === 'text') return part;
    // When a turn is edited or rerun, artifacts and stored files still carry their display details.
    // The server looks those up itself, so only the id is sent.
    if (part.type === 'artifact') return { type: 'artifact', artifactId: part.artifactId };
    if (part.dataType === 'attachment_ref') {
      return { type: 'file', dataType: 'attachment_ref', attachmentId: part.attachmentId };
    }
    const { name, data } = part;
    if (typeof name !== 'string' || typeof data !== 'string') {
      throw new Error('File attachment must carry a string `name` and a data-URI `data`');
    }
    return { type: 'file', name, data };
  });
}

function toHarnessInput(input: UserMessage[]): HarnessCreateTurnInput {
  return input.map(item => ({ ...item, content: toHarnessContent(item.content) }));
}

function toHarnessInboundEvents(events: TurnInboundEventItem[]): TrueForgeApi.TurnUserEventMessage[] {
  return events.map(event => ({ ...event }));
}

/** When a thread shows more images than the API accepts per call, the ids are sent in groups of this size. */
const LIST_ATTACHMENTS_MAX_IDS = 50;

export function createHarnessChatServer(
  options: CreateHarnessChatServerOptions = {},
): AgentChatServer<HarnessAgentSpec, HarnessUiSession, HarnessCreateSessionRequest> {
  const client = options.client ?? createTrueForgeClient(options);
  return {
    async listAttachments({ sessionId, attachmentIds }) {
      const attachments: SessionAttachment[] = [];
      for (let start = 0; start < attachmentIds.length; start += LIST_ATTACHMENTS_MAX_IDS) {
        const response = await client.sessions.listAttachments(sessionId, {
          attachmentIds: attachmentIds.slice(start, start + LIST_ATTACHMENTS_MAX_IDS).join(','),
        });
        attachments.push(...response.data);
      }
      return attachments;
    },

    // The sandbox is resolved server-side from the turn, so `sandboxId` is accepted for parity
    // with hosts that address sandboxes directly and deliberately not forwarded.
    async downloadSandboxFile({ sessionId, turnId, path }) {
      const response = await client.sessions.downloadSandboxFile(sessionId, turnId, { path });
      return response.blob();
    },

    async createSession(request) {
      const metadata = createSessionMetadata(request);
      if (request.agentName !== undefined && request.agentName.length > 0) {
        const created = await client.sessions.create({
          agent: { name: request.agentName },
          ...(metadata === undefined ? {} : { metadata }),
        });
        return toUiSession(created.data);
      }
      if (request.agentSpec !== undefined) {
        const created = await client.sessions.create({
          agent: { spec: toHarnessAgentSpec(request.agentSpec) },
          ...(metadata === undefined ? {} : { metadata }),
        });
        return toUiSession(created.data);
      }
      throw new Error('createSession requires agentName or agentSpec');
    },

    async listSessions(request = {}) {
      const page = await client.sessions.list({
        ...(request.limit === undefined ? {} : { limit: request.limit }),
        ...(request.order === undefined ? {} : { order: request.order }),
        ...(request.pageToken === undefined ? {} : { pageToken: request.pageToken }),
        ...(request.agentId === undefined || request.agentId.length === 0 ? {} : { agentId: request.agentId }),
        ...(request.createdByMe === undefined ? {} : { createdByMe: request.createdByMe }),
        ...(request.metadata === undefined ? {} : { metadata: request.metadata }),
      });
      return toListResult(page, toUiSession);
    },

    async getSession({ sessionId }) {
      const response = await client.sessions.get(sessionId);
      return toUiSession(response.data);
    },

    async deleteSession({ sessionId }) {
      await client.sessions.delete(sessionId);
    },

    async renameSession({ sessionId, title }) {
      await client.sessions.update(sessionId, { title });
    },

    async updateSession({ sessionId, agentSpec, title }) {
      // Named (reference) sessions reject agent updates server-side.
      const body: TrueForgeApi.UpdateSessionRequest = {
        ...(agentSpec === undefined ? {} : { agent: { spec: toHarnessAgentSpec(agentSpec) } }),
        ...(title === undefined ? {} : { title }),
      };
      const response = await client.sessions.update(sessionId, body);
      return toUiSession(response.data);
    },

    async *createTurn({
      sessionId,
      input,
      previousTurnId,
      headers,
    }: {
      sessionId: string;
      input: UserMessage[];
      previousTurnId?: string;
      headers?: Record<string, string>;
    }) {
      const stream = await client.sessions.createTurnStream(
        sessionId,
        {
          input: toHarnessInput(input),
          ...(previousTurnId === undefined ? {} : { previousTurnId }),
        },
        headers === undefined ? undefined : { headers },
      );
      for await (const item of stream.withMetadata()) {
        const event = toUiStreamingEvent(item.data);
        if (event === undefined) {
          continue;
        }
        const sequenceNumber = sequenceNumberFromSseId(item.id);
        yield sequenceNumber === undefined ? { event } : { sequenceNumber, event };
      }
    },

    async sendTurnEvents({ sessionId, turnId, events }) {
      const response = await client.sessions.createTurnEvents(sessionId, turnId, {
        events: toHarnessInboundEvents(events),
      });
      return response.data.map(toUiInboundEvent);
    },

    /** Resume a live turn from an event id, or a legacy sequence on an older stream. */
    async *subscribeToTurn({
      sessionId,
      turnId,
      afterSequenceNumber,
      fromEventId,
      afterEventId,
      abortSignal,
    }: {
      sessionId: string;
      turnId: string;
      afterSequenceNumber?: number;
      fromEventId?: string;
      afterEventId?: string;
      abortSignal?: AbortSignal;
    }) {
      try {
        const stream = await client.sessions.subscribeToTurn(
          sessionId,
          turnId,
          {
            ...(afterSequenceNumber === undefined ? {} : { afterSequenceNumber }),
            ...(fromEventId === undefined ? {} : { fromEventId }),
            ...(afterEventId === undefined ? {} : { afterEventId }),
          },
          abortSignal === undefined ? undefined : { abortSignal },
        );
        for await (const item of stream.withMetadata()) {
          const event = toUiStreamingEvent(item.data);
          if (event === undefined) {
            continue;
          }
          const sequenceNumber = sequenceNumberFromSseId(item.id);
          yield sequenceNumber === undefined ? { event } : { sequenceNumber, event };
        }
      } catch (error) {
        // When the caller detaches, the SDK may wrap the abort in its own error type,
        // so we rethrow an AbortError that stream consumers already treat as a clean stop.
        if (abortSignal?.aborted) {
          const abortError = new Error('Turn subscription aborted', { cause: error });
          abortError.name = 'AbortError';
          throw abortError;
        }
        throw error;
      }
    },

    async cancelSession({ sessionId }) {
      await client.sessions.cancel(sessionId);
    },

    async listTurns({ sessionId, limit, pageToken }) {
      const page = await client.sessions.listTurns(sessionId, {
        ...(limit === undefined ? {} : { limit }),
        ...(pageToken === undefined ? {} : { pageToken }),
      });
      return toListResult(page, toUiTurn);
    },

    async getTurn({ sessionId, turnId }) {
      const response = await client.sessions.getTurn(sessionId, turnId);
      return toUiTurn(response.data);
    },

    async listEvents({ sessionId, pageToken, lastTurnId }) {
      const page = await client.sessions.listEvents(sessionId, {
        ...(pageToken === undefined ? {} : { pageToken }),
        ...(lastTurnId === undefined ? {} : { lastTurnId }),
      });
      return toListResult(page, toUiEventItem);
    },
  };
}
