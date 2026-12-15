/**
 * Turns the server starts on its own behalf (schedule runs, inbound triggers): no caller
 * headers, no caller-supplied tools, no memory.
 */
import type { ISessionStore, Sessions, TurnStreamingEvent } from '@truefoundry/trueforge-core/agent-session';
import type { Context } from 'hono';
import type { Logger } from 'winston';
import type { ResolveTurnSkillsStoreInput } from '../app';
import type { AgentRecord, IAgentStore } from '../db/agentStore';
import { EmptyCapabilitiesStore, type ResolveAgentCapabilities } from '../db/capabilitiesStore';
import type { IConfigurationStore } from '../db/configurationStore';
import type { IMcpServerWithAuthStore } from '../db/mcpServerStore';
import type { IModelProviderStore } from '../db/modelProviderStore';
import type { ISandboxEnvironmentStore } from '../db/sandboxEnvironmentStore';
import type { ISandboxProviderStore } from '../db/sandboxProviderStore';
import type { ISkillStore } from '../db/skillStore';
import type { IWebSearchProviderStore } from '../db/webSearchProviderStore';
import type { ActiveTurnRegistry } from '../runtime/activeTurns';
import type { EventSubscriptionRegistry } from '../runtime/event-subscription';
import type { ResolveModelRouting } from '../runtime/modelRouting';
import type { BeginTurnExecutionDeps } from './turns';

export interface ServerTurnExecutionDeps<TTransaction> {
  activeTurns: ActiveTurnRegistry<TTransaction>;
  /** Persistence agent store: the binding is not caller-scoped. */
  agentStore: IAgentStore<TTransaction>;
  resolveModelRouting: ResolveModelRouting;
  eventSubscriptions: EventSubscriptionRegistry<TurnStreamingEvent>;
  logger: Logger;
  /** Needed to resolve MCP servers from the agent spec. */
  resolveMcpServerStore: (input: { c: Context; runAsAgent?: AgentRecord }) => IMcpServerWithAuthStore<TTransaction>;
  /** Needed to resolve models from the agent spec. */
  resolveModelProviderStore: (input: { c: Context; runAsAgent?: AgentRecord }) => IModelProviderStore<TTransaction>;
  /** Needed to resolve skills from the agent spec. */
  resolveTurnSkillsStore: (input: ResolveTurnSkillsStoreInput) => Pick<ISkillStore, 'resolveTurnSkills'>;
  sandboxEnvironmentStore: ISandboxEnvironmentStore<TTransaction>;
  sandboxProviderStore: ISandboxProviderStore<TTransaction>;
  sessions: Sessions<TTransaction>;
  /** Previous-turn cancel, and rebuilding a missing event stream. */
  sessionStore: Pick<ISessionStore<TTransaction>, 'getTurn' | 'listTurnEvents'>;
  webSearchProviderStore: IWebSearchProviderStore<TTransaction>;
  configurationStore: IConfigurationStore;
  /** Tools a saved agent carries into every session, such as posting as its Slack bot. */
  resolveAgentCapabilities: ResolveAgentCapabilities | undefined;
}

/**
 * Execution deps for a server-started turn running as `agent`. Resolves every request-scoped
 * store from `c` now, so the turn can keep running after the request that started it ends.
 * Callers must set `request_context` on `c` first.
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
    agentStore: deps.agentStore,
    modelProviderStore: deps.resolveModelProviderStore({ c, runAsAgent: agent }),
    mcpServerStore: deps.resolveMcpServerStore({ c, runAsAgent: agent }),
    sandboxProviderStore: deps.sandboxProviderStore,
    sandboxEnvironmentStore: deps.sandboxEnvironmentStore,
    webSearchProviderStore: deps.webSearchProviderStore,
    configurationStore: deps.configurationStore,
    skillStore: deps.resolveTurnSkillsStore({}),
    // No caller to send `x-tfg-tools`.
    capabilitiesStore: new EmptyCapabilitiesStore(),
    resolveAgentCapabilities: deps.resolveAgentCapabilities,
    // Server-started sessions never read or write memory.
    memory: undefined,
    logger: deps.logger,
    sessionStore: deps.sessionStore,
  };
}
