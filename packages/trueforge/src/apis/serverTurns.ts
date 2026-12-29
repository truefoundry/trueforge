import type { ISessionStore, TurnStreamingEvent } from '@truefoundry/trueforge-core/agent-session';
import type { RedisClient } from '@truefoundry/trueforge-core/request-reply';
import type { Context } from 'hono';
import type { Logger } from 'winston';
import type { ResolveTurnSkillsStoreInput } from '../app';
import type { AgentRecord, IAgentStore } from '../db/agentStore';
import { EmptyCapabilitiesStore } from '../db/capabilitiesStore';
import type { IChannelStore } from '../db/channelStore';
import type { IConfigurationStore } from '../db/configurationStore';
import type { IFileStore } from '../db/fileStore';
import type { IMcpServerWithAuthStore } from '../db/mcpServerStore';
import type { IModelProviderStore } from '../db/modelProviderStore';
import type { ISandboxEnvironmentStore } from '../db/sandboxEnvironmentStore';
import type { ISandboxProviderStore } from '../db/sandboxProviderStore';
import type { ISkillStore } from '../db/skillStore';
import type { IWebSearchProviderStore } from '../db/webSearchProviderStore';
import type { ResolveObjectStore } from '../resolvers';
import type { ActiveTurnRegistry } from '../runtime/activeTurns';
import type { EventSubscriptionRegistry } from '../runtime/event-subscription';
import type { ResolveModelRouting } from '../runtime/modelRouting';
import type { BeginTurnExecutionDeps } from './turns';

/** Runtime + Context store resolvers needed to start a turn the server begins on its own (schedules, channels). */
export interface ServerTurnExecutionDeps<TTransaction> {
  activeTurns: ActiveTurnRegistry<TTransaction>;
  /** Persistence agent store (the run's agent binding is not caller-scoped). */
  agentStore: IAgentStore<TTransaction>;
  resolveModelRouting: ResolveModelRouting;
  eventSubscriptions: EventSubscriptionRegistry<TurnStreamingEvent>;
  /** These turns can continue a session that already has files. */
  fileStore: Pick<IFileStore, 'createFiles' | 'getFiles'>;
  resolveObjectStore?: ResolveObjectStore | undefined;
  logger: Logger;
  /** Needed to resolve MCP servers from the agent spec. */
  resolveMcpServerStore: (input: { c: Context; runAsAgent?: AgentRecord }) => IMcpServerWithAuthStore<TTransaction>;
  /** Needed to resolve models from the agent spec. */
  resolveModelProviderStore: (input: { c: Context; runAsAgent?: AgentRecord }) => IModelProviderStore<TTransaction>;
  /** Needed to resolve skills from the agent spec. */
  resolveTurnSkillsStore: (input: ResolveTurnSkillsStoreInput) => Pick<ISkillStore, 'resolveTurnSkills'>;
  sandboxEnvironmentStore: ISandboxEnvironmentStore<TTransaction>;
  sandboxProviderStore: ISandboxProviderStore<TTransaction>;
  /** Previous-turn cancel, and rebuilding a missing event stream. */
  sessionStore: Pick<ISessionStore<TTransaction>, 'getTurn' | 'listTurnEvents'>;
  webSearchProviderStore: IWebSearchProviderStore<TTransaction>;
  configurationStore: IConfigurationStore;
  channelStore: IChannelStore<TTransaction>;
  /** Cancels a previous turn running on another replica. Unset in standalone. */
  redis?: RedisClient | undefined;
}

/**
 * Execution deps for a server-begun turn running as a saved agent: no caller tools and no memory.
 * Caller must set `request_context` on `c` first; model and MCP stores are bound to it here.
 */
export function serverTurnExecutionDeps<TTransaction>({
  c,
  agent,
  deps,
}: {
  c: Context;
  agent: AgentRecord;
  deps: ServerTurnExecutionDeps<TTransaction>;
}): BeginTurnExecutionDeps<TTransaction> {
  return {
    activeTurns: deps.activeTurns,
    resolveModelRouting: deps.resolveModelRouting,
    eventSubscriptions: deps.eventSubscriptions,
    fileStore: deps.fileStore,
    resolveObjectStore: deps.resolveObjectStore,
    agentStore: deps.agentStore,
    modelProviderStore: deps.resolveModelProviderStore({ c, runAsAgent: agent }),
    mcpServerStore: deps.resolveMcpServerStore({ c, runAsAgent: agent }),
    sandboxProviderStore: deps.sandboxProviderStore,
    sandboxEnvironmentStore: deps.sandboxEnvironmentStore,
    webSearchProviderStore: deps.webSearchProviderStore,
    configurationStore: deps.configurationStore,
    skillStore: deps.resolveTurnSkillsStore({}),
    capabilitiesStore: new EmptyCapabilitiesStore(),
    memory: undefined,
    channelStore: deps.channelStore,
    logger: deps.logger,
    sessionStore: deps.sessionStore,
    redis: deps.redis,
  };
}
