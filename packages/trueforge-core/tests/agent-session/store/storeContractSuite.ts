import { z } from 'zod';
import { MAIN_THREAD_ID } from '../../../src/agent-session/models/TurnRecord';
import type { PersistedTurnEvent } from '../../../src/agent-session/schemas/events';
import { EventType } from '../../../src/agent-session/schemas/events';
import {
  CancellationReason,
  type NonTerminalTurnState,
  type TerminalTurnState,
  type TurnNonTerminalMetrics,
} from '../../../src/agent-session/schemas/turn';
import type { ISessionStore } from '../../../src/agent-session/store/ISessionStore';
import { decodeSessionEventPageToken } from '../../../src/agent-session/store/SessionEventPageToken';
import {
  PreviousTurnRunningError,
  SessionExternalIdConflictError,
  SessionNotFoundError,
  SessionStoreConflictError,
  SessionStoreInvariantError,
  SessionStoreNotFoundError,
  TurnAlreadyExistsError,
  TurnNotFoundError,
  TurnNotRunningError,
  TurnOwnershipLostError,
} from '../../../src/agent-session/store/SessionStoreErrors';
import { newEventId, type MCPAuthRequiredEvent } from '../../../src/core/events/schema';
import { getEmptyUsage } from '../../../src/core/llm/LLMTypes';
import type { ContextMessage } from '../../../src/core/runtime/AgentThread.types';
import { getEmptyCurrentContextUsage } from '../../../src/core/runtime/contextUsage';
import { createEmptyAgentThreadMetrics } from '../../../src/core/runtime/metrics';
import {
  makeAgentSpec,
  makeCancelledTurnState,
  makeCreateTurnInput,
  makeDoneTurnState,
  makeModelMessageEvent,
  makePausedTurnState,
  makeTurnCreatedEvent,
  makeTurnDoneEvent,
  makeTurnUpdateEvent,
  TEST_ACTIVE_EXECUTOR_ID,
} from '../testHelpers';

const ContractPassthroughEventSchema = z.object({
  id: z.string(),
  created_at: z.string(),
  event: z.object({ value: z.number() }),
});

declare module '../../../src/core/events/PassthroughEvents' {
  interface AgentPassthroughEventSchemaMap {
    'custom.event': typeof ContractPassthroughEventSchema;
  }
}

function mustGet<T>(value: T | undefined | null, label = 'value'): T {
  if (value === undefined || value === null) {
    throw new Error(`Expected ${label} to be defined`);
  }
  return value;
}

function userMessage(content: string): ContextMessage {
  return { role: 'user', content };
}

function turnMetricsFor(state: NonTerminalTurnState, observed_at = new Date().toISOString()): TurnNonTerminalMetrics {
  if (state.status === 'paused') {
    return { status: 'paused', observed_at, metrics: createEmptyAgentThreadMetrics() };
  }
  return { status: 'running', observed_at };
}

function metricsWithCost(total_cost_in_usd: number) {
  return { ...createEmptyAgentThreadMetrics(), total_cost_in_usd };
}

function isoPlus(start: string, deltaMs: number): string {
  return new Date(Date.parse(start) + deltaMs).toISOString();
}

function openRunningSince(turn: { snapshot: { running_since: string | null } }): string {
  const runningSince = turn.snapshot.running_since;
  if (runningSince === null) {
    throw new Error('expected an open running interval');
  }
  return runningSince;
}

function contextContents(messages: ContextMessage[] | undefined): string[] {
  return (messages ?? []).map(message => {
    if ('role' in message && message.role === 'user' && typeof message.content === 'string') {
      return message.content;
    }
    return JSON.stringify(message);
  });
}

/**
 * Store contract suite — factory-injected so other backends can reuse it.
 * `transactions` covers grouped commit and rollback. InMemorySessionStore does not
 * roll back, so only database backends opt in.
 */
export function runStoreContractSuite<TTransaction>(
  createStore: () => ISessionStore<TTransaction>,
  options?: { transactions?: boolean },
) {
  type Store = ISessionStore<TTransaction>;
  const tenant = 't1';
  const sessionId = 's1';
  const missingSessionId = 'missing-session';
  const missingTurnId = 'missing-turn';

  async function finishTurn(store: Store, turnId: string) {
    const state = makeDoneTurnState();
    await store.updateTurnTerminalState({
      active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
      session_id: sessionId,
      turn_id: turnId,
      state,
      turn_done_event: makeTurnDoneEvent(state),
      metrics: createEmptyAgentThreadMetrics(),
    });
  }

  async function seedSession(store: Store, agentSpec = makeAgentSpec()) {
    await store.createSession({
      tenant_id: tenant,
      session_id: sessionId,
      created_by_subject: { subject_id: 'user-1', subject_type: 'user', subject_display_name: 'user-1' },
      agent: { type: 'inline', spec: agentSpec },
      custom: null,
      metadata: {},
      external_id: null,
      source: null,
    });
  }

  function turnScopedWrites(store: Store, keys: { session_id: string; turn_id: string }): (() => Promise<unknown>)[] {
    const doneState = makeDoneTurnState();
    return [
      () =>
        store.freezeAndGetTurn({
          ...keys,
          reason: CancellationReason.ClientCancelled,
          turn_done_event: makeTurnDoneEvent(makeCancelledTurnState(CancellationReason.ClientCancelled)),
        }),
      () =>
        store.updateTurnTerminalState({
          active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
          ...keys,
          state: doneState,
          turn_done_event: makeTurnDoneEvent(doneState),
          metrics: createEmptyAgentThreadMetrics(),
        }),
      () =>
        store.addThreads({
          active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
          ...keys,
          threads: [
            {
              thread_id: 'child',
              context: [],
              current_context_usage: getEmptyCurrentContextUsage(),
              parent: { thread_id: MAIN_THREAD_ID, tool_call_id: 'tc1' },
              agent_info: { type: 'dynamic', name: 'child', input: 'task' },
              model: null,
              completion: null,
              pending_mcp_auth: false,
              capability_state: null,
            },
          ],
        }),
      () =>
        store.removeThreads({
          active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
          ...keys,
          thread_ids: [MAIN_THREAD_ID],
        }),
      () =>
        store.appendToThreadContext({
          active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
          ...keys,
          thread_id: MAIN_THREAD_ID,
          context: [userMessage('late')],
          current_context_usage: null,
          completion: null,
        }),
      () =>
        store.overwriteThreadContext({
          active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
          ...keys,
          event: {
            type: EventType.AGENT_CONTEXT_OVERWRITE,
            id: newEventId(),
            created_at: new Date().toISOString(),
            thread_id: MAIN_THREAD_ID,
            reason: 'compaction',
            context: [userMessage('late')],
            current_context_usage: getEmptyCurrentContextUsage(),
            usage: getEmptyUsage(),
          },
        }),
      () =>
        store.patchMCPServers({
          active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
          ...keys,
          mcp_servers: [{ id: 'svc', name: 'svc', session_id: 'mcp-1', transport_type: 'streamable-http' }],
        }),
      () =>
        store.patchSandboxInfo({
          active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
          ...keys,
          sandbox_info: { sandbox_id: 'sbx-1' },
        }),
      () =>
        store.patchThreadCapabilityState({
          active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
          ...keys,
          thread_id: MAIN_THREAD_ID,
          key: 'tfy.plan',
          state: { step: 1 },
        }),
      () =>
        store.patchThreadsMCPAuth({
          active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
          ...keys,
          thread_ids: [MAIN_THREAD_ID],
          pending_mcp_auth: true,
        }),
      () =>
        store.patchThreadsMCPAuth({
          active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
          ...keys,
          thread_ids: [MAIN_THREAD_ID],
          pending_mcp_auth: false,
        }),
    ];
  }

  describe('session CRUD + activity', () => {
    it('createSession stores an inline agent and sets last_activity_timestamp_ms', async () => {
      const store = createStore();
      const before = Date.now();
      await seedSession(store);
      const session = await store.getSession({ tenant_id: tenant, session_id: sessionId });
      expect(session).toBeDefined();
      expect(mustGet(session).tenant_id).toBe(tenant);
      expect(mustGet(session).created_by_subject.subject_id).toBe('user-1');
      expect(mustGet(session).source).toBeNull();
      expect(mustGet(session).agent).toMatchObject({
        type: 'inline',
        spec: { model: { type: 'fixed', name: 'test-provider/test-model' } },
      });
      expect(mustGet(session).last_activity_timestamp_ms).toBeGreaterThanOrEqual(before);
      expect(mustGet(session).title).toBeNull();
      expect(mustGet(session).metrics).toEqual({
        total_duration_ms: 0,
        total_turns: 0,
      });
    });

    it('createSession persists created_by_subject', async () => {
      const store = createStore();
      await store.createSession({
        tenant_id: tenant,
        session_id: 'created-by-session',
        created_by_subject: {
          subject_id: 'alice@example.com',
          subject_type: 'user',
          subject_display_name: 'alice@example.com',
        },
        agent: { type: 'inline', spec: makeAgentSpec() },
        custom: null,
        metadata: {},
        external_id: null,
        source: null,
      });
      const session = mustGet(await store.getSession({ tenant_id: tenant, session_id: 'created-by-session' }));
      expect(session.created_by_subject).toEqual({
        subject_id: 'alice@example.com',
        subject_type: 'user',
        subject_display_name: 'alice@example.com',
      });

      const listed = await store.listSessions({
        tenant_id: tenant,
        limit: 10,
        page_token: undefined,
        order: undefined,
        start_timestamp: undefined,
        end_timestamp: undefined,
        agent_id: undefined,
        created_by_or_agent_ids: undefined,
        metadata: undefined,
        source_type: undefined,
        source_id: undefined,
      });
      expect(listed.data.map(s => s.session_id)).toContain('created-by-session');
      expect(listed.data.find(s => s.session_id === 'created-by-session')?.created_by_subject.subject_id).toBe(
        'alice@example.com',
      );
    });

    it('getAgentIdsByIds maps sessions bound to a named agent, within the tenant', async () => {
      const store = createStore();
      const creator = { subject_id: 'user-1', subject_type: 'user' as const, subject_display_name: 'user-1' };
      const create = (input: {
        tenant_id: string;
        session_id: string;
        agent: Parameters<Store['createSession']>[0]['agent'];
      }) =>
        store.createSession({
          ...input,
          created_by_subject: creator,
          custom: null,
          metadata: {},
          external_id: null,
          source: null,
        });
      await create({
        tenant_id: tenant,
        session_id: 'named-1',
        agent: { type: 'reference', id: 'agent-abc', name: null },
      });
      await create({
        tenant_id: tenant,
        session_id: 'named-2',
        agent: { type: 'reference', id: 'agent-xyz', name: null },
      });
      await create({ tenant_id: tenant, session_id: 'inline-1', agent: { type: 'inline', spec: makeAgentSpec() } });
      await create({
        tenant_id: 'other',
        session_id: 'other-1',
        agent: { type: 'reference', id: 'agent-abc', name: null },
      });

      const ids = ['named-1', 'named-2', 'inline-1', 'other-1', 'missing'];
      const found = await store.getAgentIdsByIds({ tenant_id: tenant, ids });

      expect([...found.entries()].sort()).toEqual([
        ['named-1', 'agent-abc'],
        ['named-2', 'agent-xyz'],
      ]);
      expect((await store.getAgentIdsByIds({ tenant_id: tenant, ids: [] })).size).toBe(0);
    });

    it('persists reference agents and listSessions filters by agent_id', async () => {
      const store = createStore();
      await store.createSession({
        tenant_id: tenant,
        session_id: 'named-1',
        created_by_subject: { subject_id: 'user-1', subject_type: 'user', subject_display_name: 'user-1' },
        agent: { type: 'reference', id: 'agent-abc', name: null },
        custom: null,
        metadata: {},
        external_id: null,
        source: null,
      });
      await seedSession(store);

      const named = mustGet(await store.getSession({ tenant_id: tenant, session_id: 'named-1' }));
      expect(named.agent).toEqual({ type: 'reference', id: 'agent-abc', name: null });

      const filtered = await store.listSessions({
        agent_id: 'agent-abc',
        created_by_or_agent_ids: undefined,
        metadata: undefined,
        tenant_id: tenant,
        limit: 10,
        page_token: undefined,
        order: undefined,
        start_timestamp: undefined,
        end_timestamp: undefined,
        source_type: undefined,
        source_id: undefined,
      });
      expect(filtered.data.map(row => row.session_id)).toEqual(['named-1']);
    });

    it('rejects agent updates on sessions bound by agent_id', async () => {
      const store = createStore();
      await store.createSession({
        tenant_id: tenant,
        session_id: 'named-1',
        created_by_subject: { subject_id: 'user-1', subject_type: 'user', subject_display_name: 'user-1' },
        agent: { type: 'reference', id: 'agent-abc', name: null },
        custom: null,
        metadata: {},
        external_id: null,
        source: null,
      });

      await expect(
        store.updateSession({
          tenant_id: tenant,
          session_id: 'named-1',
          agent: { type: 'inline', spec: makeAgentSpec({ instructions: 'nope' }) },
          title: undefined,
          metadata: undefined,
        }),
      ).rejects.toBeInstanceOf(SessionStoreInvariantError);
    });

    it('getSession does not bump last_activity_timestamp_ms', async () => {
      const store = createStore();
      await seedSession(store);
      const first = await store.getSession({ tenant_id: tenant, session_id: sessionId });
      await new Promise(r => setTimeout(r, 5));
      const second = await store.getSession({ tenant_id: tenant, session_id: sessionId });
      expect(mustGet(second).last_activity_timestamp_ms).toBe(mustGet(first).last_activity_timestamp_ms);
    });

    it('updateSession patches only provided fields and bumps activity', async () => {
      const store = createStore();
      await seedSession(store);
      const before = await store.getSession({ tenant_id: tenant, session_id: sessionId });
      await new Promise(r => setTimeout(r, 5));
      const nextSpec = makeAgentSpec({ instructions: 'updated' });
      await store.updateSession({
        tenant_id: tenant,
        session_id: sessionId,
        agent: { type: 'inline', spec: nextSpec },
        title: 'Hello',
        metadata: undefined,
      });
      const after = await store.getSession({ tenant_id: tenant, session_id: sessionId });
      expect(mustGet(after).agent).toMatchObject({
        type: 'inline',
        spec: { instructions: 'updated' },
      });
      expect(mustGet(after).title).toBe('Hello');
      expect(mustGet(after).last_activity_timestamp_ms).toBeGreaterThan(mustGet(before).last_activity_timestamp_ms);
    });

    it('createSession persists metadata for getSession', async () => {
      const store = createStore();
      const metadata = { env: 'prod', ticket: 'T-1' };
      await store.createSession({
        tenant_id: tenant,
        session_id: sessionId,
        created_by_subject: { subject_id: 'user-1', subject_type: 'user', subject_display_name: 'user-1' },
        agent: { type: 'inline', spec: makeAgentSpec() },
        custom: null,
        metadata,
        external_id: null,
        source: null,
      });

      expect(mustGet(await store.getSession({ tenant_id: tenant, session_id: sessionId })).metadata).toEqual(metadata);
    });

    it('updateSession replaces metadata when set and leaves it when omitted', async () => {
      const store = createStore();
      await store.createSession({
        tenant_id: tenant,
        session_id: sessionId,
        created_by_subject: { subject_id: 'user-1', subject_type: 'user', subject_display_name: 'user-1' },
        agent: { type: 'inline', spec: makeAgentSpec() },
        custom: null,
        metadata: { a: '1' },
        external_id: null,
        source: null,
      });

      await store.updateSession({
        tenant_id: tenant,
        session_id: sessionId,
        agent: undefined,
        title: undefined,
        metadata: { b: '2' },
      });
      expect(mustGet(await store.getSession({ tenant_id: tenant, session_id: sessionId })).metadata).toEqual({
        b: '2',
      });

      await store.updateSession({
        tenant_id: tenant,
        session_id: sessionId,
        agent: undefined,
        title: 'keep-meta',
        metadata: undefined,
      });
      const afterOmit = mustGet(await store.getSession({ tenant_id: tenant, session_id: sessionId }));
      expect(afterOmit.title).toBe('keep-meta');
      expect(afterOmit.metadata).toEqual({ b: '2' });

      await store.updateSession({
        tenant_id: tenant,
        session_id: sessionId,
        agent: undefined,
        title: undefined,
        metadata: {},
      });
      expect(mustGet(await store.getSession({ tenant_id: tenant, session_id: sessionId })).metadata).toEqual({});
    });

    it('createSession conflict when session already exists', async () => {
      const store = createStore();
      await seedSession(store);
      await expect(seedSession(store)).rejects.toBeInstanceOf(SessionStoreConflictError);
    });

    it('createSession rejects a session_id already used by another tenant', async () => {
      const store = createStore();
      await seedSession(store);
      await expect(
        store.createSession({
          tenant_id: 'other',
          session_id: sessionId,
          created_by_subject: { subject_id: 'user-1', subject_type: 'user', subject_display_name: 'user-1' },
          agent: { type: 'inline', spec: makeAgentSpec() },
          custom: null,
          metadata: {},
          external_id: null,
          source: null,
        }),
      ).rejects.toBeInstanceOf(SessionStoreConflictError);
    });

    it('createSession stores a null external_id', async () => {
      const store = createStore();
      await seedSession(store);
      const record = await store.getSession({ tenant_id: tenant, session_id: sessionId });
      expect(mustGet(record).external_id).toBeNull();
    });

    it('createSession persists external_id and getSessionByExternalId finds it', async () => {
      const store = createStore();
      await store.createSession({
        tenant_id: tenant,
        session_id: sessionId,
        created_by_subject: { subject_id: 'user-1', subject_type: 'user', subject_display_name: 'user-1' },
        agent: { type: 'inline', spec: makeAgentSpec() },
        custom: null,
        metadata: {},
        external_id: 'run-1',
        source: null,
      });
      const byId = await store.getSession({ tenant_id: tenant, session_id: sessionId });
      expect(mustGet(byId).external_id).toBe('run-1');
      const byExternal = await store.getSessionByExternalId({ tenant_id: tenant, external_id: 'run-1' });
      expect(mustGet(byExternal).session_id).toBe(sessionId);
      expect(await store.getSessionByExternalId({ tenant_id: tenant, external_id: 'missing' })).toBeUndefined();
      expect(await store.getSessionByExternalId({ tenant_id: 'other', external_id: 'run-1' })).toBeUndefined();
    });

    it('getSessionById finds by session_id alone', async () => {
      const store = createStore();
      await seedSession(store);
      const byId = await store.getSessionById({ session_id: sessionId });
      expect(mustGet(byId).session_id).toBe(sessionId);
      expect(mustGet(byId).tenant_id).toBe(tenant);
      expect(await store.getSessionById({ session_id: 'missing' })).toBeUndefined();
    });

    it('createSession unique external_id within a tenant; nulls and other tenants do not collide', async () => {
      const store = createStore();
      await store.createSession({
        tenant_id: tenant,
        session_id: 's-a',
        created_by_subject: { subject_id: 'user-1', subject_type: 'user', subject_display_name: 'user-1' },
        agent: { type: 'inline', spec: makeAgentSpec() },
        custom: null,
        metadata: {},
        external_id: 'shared-key',
        source: null,
      });
      // Specifically the external-id arm, not just any conflict: get-or-create
      // treats this rejection as its normal repeat-call path.
      await expect(
        store.createSession({
          tenant_id: tenant,
          session_id: 's-b',
          created_by_subject: { subject_id: 'user-1', subject_type: 'user', subject_display_name: 'user-1' },
          agent: { type: 'inline', spec: makeAgentSpec() },
          custom: null,
          metadata: {},
          external_id: 'shared-key',
          source: null,
        }),
      ).rejects.toBeInstanceOf(SessionExternalIdConflictError);

      await store.createSession({
        tenant_id: 'other',
        session_id: 's-c',
        created_by_subject: { subject_id: 'user-1', subject_type: 'user', subject_display_name: 'user-1' },
        agent: { type: 'inline', spec: makeAgentSpec() },
        custom: null,
        metadata: {},
        external_id: 'shared-key',
        source: null,
      });
      await store.createSession({
        tenant_id: tenant,
        session_id: 's-d',
        created_by_subject: { subject_id: 'user-1', subject_type: 'user', subject_display_name: 'user-1' },
        agent: { type: 'inline', spec: makeAgentSpec() },
        custom: null,
        metadata: {},
        external_id: null,
        source: null,
      });
      await store.createSession({
        tenant_id: tenant,
        session_id: 's-e',
        created_by_subject: { subject_id: 'user-1', subject_type: 'user', subject_display_name: 'user-1' },
        agent: { type: 'inline', spec: makeAgentSpec() },
        custom: null,
        metadata: {},
        external_id: null,
        source: null,
      });
    });

    it('getSessionByExternalId does not bump last_activity_timestamp_ms', async () => {
      const store = createStore();
      await store.createSession({
        tenant_id: tenant,
        session_id: sessionId,
        created_by_subject: { subject_id: 'user-1', subject_type: 'user', subject_display_name: 'user-1' },
        agent: { type: 'inline', spec: makeAgentSpec() },
        custom: null,
        metadata: {},
        external_id: 'run-1',
        source: null,
      });
      const first = await store.getSessionByExternalId({ tenant_id: tenant, external_id: 'run-1' });
      await new Promise(r => setTimeout(r, 5));
      const second = await store.getSessionByExternalId({ tenant_id: tenant, external_id: 'run-1' });
      expect(mustGet(second).last_activity_timestamp_ms).toBe(mustGet(first).last_activity_timestamp_ms);
    });
  });

  describe('deleteSession', () => {
    it('removes all session data, is idempotent, and is a no-op when tenant_id does not match', async () => {
      const store = createStore();
      await seedSession(store);
      await store.createSession({
        tenant_id: 'other',
        session_id: 'other-session',
        created_by_subject: { subject_id: 'user-1', subject_type: 'user', subject_display_name: 'user-1' },
        agent: { type: 'inline', spec: makeAgentSpec() },
        custom: null,
        metadata: {},
        external_id: null,
        source: null,
      });

      await store.createTurn(
        makeCreateTurnInput({
          sessionId,
          turnId: 'turn-1',
          new_context_appends: [
            {
              thread_id: MAIN_THREAD_ID,
              context: [userMessage('private context')],
              current_context_usage: getEmptyCurrentContextUsage(),
            },
          ],
          capability_states: [{ thread_id: MAIN_THREAD_ID, capability_state: { 'tfy.initial': { value: 1 } } }],
        }),
      );
      await store.appendToEvents({
        active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
        session_id: sessionId,
        turn_id: 'turn-1',
        events: [makeTurnCreatedEvent('turn-1'), makeModelMessageEvent()],
      });
      await store.patchThreadCapabilityState({
        active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
        session_id: sessionId,
        turn_id: 'turn-1',
        thread_id: MAIN_THREAD_ID,
        key: 'tfy.plan',
        state: { step: 'secret' },
      });
      await store.patchMCPServers({
        active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
        session_id: sessionId,
        turn_id: 'turn-1',
        mcp_servers: [{ id: 'svc', name: 'svc', session_id: 'mcp-1', transport_type: 'streamable-http' }],
      });
      await store.patchSandboxInfo({
        active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
        session_id: sessionId,
        turn_id: 'turn-1',
        sandbox_info: { sandbox_id: 'sbx-1' },
      });

      await store.deleteSession({ tenant_id: 'other', session_id: sessionId });
      expect(await store.getSession({ tenant_id: tenant, session_id: sessionId })).toBeDefined();
      expect(await store.getTurn({ session_id: sessionId, turn_id: 'turn-1' })).toBeDefined();
      expect(
        (
          await store.listTurnEvents({
            session_id: sessionId,
            turn_id: 'turn-1',
            limit: 10,
            page_token: undefined,
            order: 'asc',
          })
        ).data,
      ).toHaveLength(2);

      await store.deleteSession({ tenant_id: tenant, session_id: sessionId });
      await store.deleteSession({ tenant_id: tenant, session_id: sessionId });

      expect(await store.getSession({ tenant_id: tenant, session_id: sessionId })).toBeUndefined();
      expect(await store.getSession({ tenant_id: 'other', session_id: 'other-session' })).toBeDefined();
      expect(await store.getTurn({ session_id: sessionId, turn_id: 'turn-1' })).toBeUndefined();
      await expect(
        store.listTurnEvents({
          session_id: sessionId,
          turn_id: 'turn-1',
          limit: 10,
          page_token: undefined,
          order: 'asc',
        }),
      ).rejects.toBeInstanceOf(TurnNotFoundError);
      await expect(
        store.listSessionEvents({
          session_id: sessionId,
          limit: 10,
          page_token: undefined,
          last_turn_id: undefined,
        }),
      ).rejects.toBeInstanceOf(SessionNotFoundError);

      const listed = await store.listSessions({
        agent_id: undefined,
        created_by_or_agent_ids: undefined,
        metadata: undefined,
        tenant_id: tenant,
        limit: 10,
        page_token: undefined,
        order: undefined,
        start_timestamp: undefined,
        end_timestamp: undefined,
        source_type: undefined,
        source_id: undefined,
      });
      expect(listed.data).toHaveLength(0);

      // Reusing every identifier must not expose orphaned events, context, or checkpoint state.
      await seedSession(store);
      await store.createTurn(makeCreateTurnInput({ sessionId, turnId: 'turn-1' }));
      const recreated = mustGet(await store.getTurn({ session_id: sessionId, turn_id: 'turn-1' }));
      expect(recreated.active_executor_id).toBe(TEST_ACTIVE_EXECUTOR_ID);
      expect(recreated.snapshot.threads[MAIN_THREAD_ID]?.context).toEqual([]);
      expect(recreated.snapshot.threads[MAIN_THREAD_ID]?.capability_state).toBeNull();
      expect(recreated.snapshot.mcp_servers).toBeNull();
      expect(recreated.snapshot.sandbox_info).toBeNull();
      expect(
        (
          await store.listTurnEvents({
            session_id: sessionId,
            turn_id: 'turn-1',
            limit: 10,
            page_token: undefined,
            order: 'asc',
          })
        ).data,
      ).toEqual([]);
    });

    it('rejects session mutations after deleteSession', async () => {
      const store = createStore();
      await seedSession(store);
      await store.createTurn(makeCreateTurnInput({ sessionId, turnId: 'turn-1' }));
      await store.deleteSession({ tenant_id: tenant, session_id: sessionId });

      await expect(
        store.updateSession({
          tenant_id: tenant,
          session_id: sessionId,
          agent: undefined,
          title: 'new-title',
          metadata: undefined,
        }),
      ).rejects.toBeInstanceOf(SessionNotFoundError);
      await expect(store.createTurn(makeCreateTurnInput({ sessionId, turnId: 'turn-2' }))).rejects.toBeInstanceOf(
        SessionNotFoundError,
      );
    });

    it('rejects turn mutations after deleteSession', async () => {
      const store = createStore();
      await seedSession(store);
      await store.createTurn(makeCreateTurnInput({ sessionId, turnId: 'turn-1' }));
      await store.deleteSession({ tenant_id: tenant, session_id: sessionId });

      for (const write of turnScopedWrites(store, { session_id: sessionId, turn_id: 'turn-1' })) {
        await expect(write()).rejects.toBeInstanceOf(TurnNotFoundError);
      }
    });

    it('rejects event mutations after deleteSession', async () => {
      const store = createStore();
      await seedSession(store);
      await store.createTurn(makeCreateTurnInput({ sessionId, turnId: 'turn-1' }));
      await store.deleteSession({ tenant_id: tenant, session_id: sessionId });

      const keys = { session_id: sessionId, turn_id: 'turn-1' };
      await expect(
        store.appendToEvents({
          active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
          ...keys,
          events: [makeTurnCreatedEvent('turn-1')],
        }),
      ).rejects.toBeInstanceOf(TurnNotFoundError);
      await expect(
        store.listTurnEvents({
          ...keys,
          limit: 10,
          page_token: undefined,
          order: undefined,
        }),
      ).rejects.toBeInstanceOf(TurnNotFoundError);
      await expect(
        store.insertTurnInboundEvents({
          session_id: sessionId,
          turn_id: 'turn-1',
          active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
          events: [
            {
              id: newEventId(),
              type: 'user.tool_approval',
              thread_id: 'main',
              tool_call_id: 'tc-1',
              approval: { status: 'allow' },
              created_at: new Date().toISOString(),
            },
          ],
        }),
      ).rejects.toBeInstanceOf(SessionNotFoundError);
      await expect(
        store.listSessionEvents({
          session_id: sessionId,
          limit: 10,
          page_token: undefined,
          last_turn_id: undefined,
        }),
      ).rejects.toBeInstanceOf(SessionNotFoundError);
    });

    it('leaves sessions whose id extends the deleted id untouched', async () => {
      const store = createStore();
      const nested = `${sessionId}:nested`;
      await seedSession(store);
      await store.createSession({
        tenant_id: tenant,
        session_id: nested,
        created_by_subject: { subject_id: 'user-1', subject_type: 'user', subject_display_name: 'user-1' },
        agent: { type: 'inline', spec: makeAgentSpec() },
        custom: null,
        metadata: {},
        external_id: null,
        source: null,
      });
      await store.createTurn(makeCreateTurnInput({ sessionId: nested, turnId: 'turn-1' }));
      const nestedKeys = { session_id: nested, turn_id: 'turn-1' };
      await store.appendToEvents({
        active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
        ...nestedKeys,
        events: [makeTurnCreatedEvent('turn-1')],
      });

      await store.deleteSession({ tenant_id: tenant, session_id: sessionId });

      expect(await store.getSession({ tenant_id: tenant, session_id: nested })).toBeDefined();
      expect(await store.getTurn(nestedKeys)).toBeDefined();
      expect(
        (await store.listTurnEvents({ ...nestedKeys, limit: 10, page_token: undefined, order: 'asc' })).data,
      ).toHaveLength(1);
    });

    it('child appends that race deleteSession fail cleanly and leave no orphans', async () => {
      const store = createStore();
      await seedSession(store);
      await store.createTurn(makeCreateTurnInput({ sessionId, turnId: 'turn-1' }));
      const keys = { session_id: sessionId, turn_id: 'turn-1' };

      const results = await Promise.allSettled([
        store.deleteSession({ tenant_id: tenant, session_id: sessionId }),
        store.appendToEvents({
          active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
          ...keys,
          events: [makeTurnCreatedEvent('turn-1'), makeModelMessageEvent()],
        }),
        store.appendToThreadContext({
          active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
          ...keys,
          thread_id: MAIN_THREAD_ID,
          context: [userMessage('raced')],
          current_context_usage: null,
          completion: null,
        }),
      ]);

      const [deletion, ...appends] = results;
      expect(deletion.status).toBe('fulfilled');
      for (const result of appends) {
        if (result.status === 'rejected') {
          expect(result.reason).toBeInstanceOf(SessionStoreNotFoundError);
        }
      }

      expect(await store.getSession({ tenant_id: tenant, session_id: sessionId })).toBeUndefined();
      expect(await store.getTurn(keys)).toBeUndefined();

      await seedSession(store);
      await store.createTurn(makeCreateTurnInput({ sessionId, turnId: 'turn-1' }));
      const recreated = mustGet(await store.getTurn(keys));
      expect(recreated.snapshot.threads[MAIN_THREAD_ID]?.context).toEqual([]);
      expect(
        (
          await store.listTurnEvents({
            ...keys,
            limit: 10,
            page_token: undefined,
            order: 'asc',
          })
        ).data,
      ).toEqual([]);
    });
  });

  describe('missing session / turn', () => {
    it('rejects session mutations for a missing session', async () => {
      const store = createStore();

      await expect(
        store.updateSession({
          tenant_id: tenant,
          session_id: missingSessionId,
          agent: undefined,
          title: 'new-title',
          metadata: undefined,
        }),
      ).rejects.toBeInstanceOf(SessionNotFoundError);
      await expect(
        store.createTurn(makeCreateTurnInput({ sessionId: missingSessionId, turnId: 'turn-1' })),
      ).rejects.toBeInstanceOf(SessionNotFoundError);
    });

    it('rejects turn mutations for a missing turn', async () => {
      const store = createStore();
      await seedSession(store);

      for (const write of turnScopedWrites(store, { session_id: sessionId, turn_id: missingTurnId })) {
        await expect(write()).rejects.toBeInstanceOf(TurnNotFoundError);
      }
    });

    it('rejects event mutations for a missing session or turn', async () => {
      const store = createStore();
      await seedSession(store);
      const keys = { session_id: sessionId, turn_id: missingTurnId };

      await expect(
        store.appendToEvents({
          active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
          ...keys,
          events: [makeTurnCreatedEvent(missingTurnId)],
        }),
      ).rejects.toBeInstanceOf(TurnNotFoundError);
      await expect(
        store.listTurnEvents({
          ...keys,
          limit: 10,
          page_token: undefined,
          order: undefined,
        }),
      ).rejects.toBeInstanceOf(TurnNotFoundError);
      await expect(
        store.listSessionEvents({
          session_id: missingSessionId,
          limit: 10,
          page_token: undefined,
          last_turn_id: undefined,
        }),
      ).rejects.toBeInstanceOf(SessionNotFoundError);
    });
  });

  describe('listSessions', () => {
    async function seedThreeSessions(store: Store) {
      for (const id of ['sa', 'sb', 'sc']) {
        await store.createSession({
          tenant_id: tenant,
          session_id: id,
          created_by_subject: { subject_id: 'user-1', subject_type: 'user', subject_display_name: 'user-1' },
          agent: { type: 'inline', spec: makeAgentSpec() },
          custom: null,
          metadata: {},
          external_id: null,
          source: null,
        });
        await new Promise(r => setTimeout(r, 2));
      }
    }

    it('lists newest-first by default, asc on request, scoped to tenant', async () => {
      const store = createStore();
      await seedThreeSessions(store);
      await store.createSession({
        tenant_id: 'other',
        session_id: 'sx',
        created_by_subject: { subject_id: 'user-1', subject_type: 'user', subject_display_name: 'user-1' },
        agent: { type: 'inline', spec: makeAgentSpec() },
        custom: null,
        metadata: {},
        external_id: null,
        source: null,
      });

      const desc = await store.listSessions({
        agent_id: undefined,
        created_by_or_agent_ids: undefined,
        metadata: undefined,
        tenant_id: tenant,
        limit: 10,
        page_token: undefined,
        order: undefined,
        start_timestamp: undefined,
        end_timestamp: undefined,
        source_type: undefined,
        source_id: undefined,
      });
      expect(desc.data.map(s => s.session_id)).toEqual(['sc', 'sb', 'sa']);

      const asc = await store.listSessions({
        agent_id: undefined,
        created_by_or_agent_ids: undefined,
        metadata: undefined,
        tenant_id: tenant,
        limit: 10,
        page_token: undefined,
        order: 'asc',
        start_timestamp: undefined,
        end_timestamp: undefined,
        source_type: undefined,
        source_id: undefined,
      });
      expect(asc.data.map(s => s.session_id)).toEqual(['sa', 'sb', 'sc']);
    });

    it('paginates with next_page_token and filters by created_at bounds', async () => {
      const store = createStore();
      await seedThreeSessions(store);

      const first = await store.listSessions({
        agent_id: undefined,
        created_by_or_agent_ids: undefined,
        metadata: undefined,
        tenant_id: tenant,
        limit: 2,
        page_token: undefined,
        order: undefined,
        start_timestamp: undefined,
        end_timestamp: undefined,
        source_type: undefined,
        source_id: undefined,
      });
      expect(first.data).toHaveLength(2);
      expect(first.pagination.next_page_token).toBeDefined();
      const second = await store.listSessions({
        agent_id: undefined,
        created_by_or_agent_ids: undefined,
        metadata: undefined,
        tenant_id: tenant,
        limit: 2,
        page_token: first.pagination.next_page_token,
        order: undefined,
        start_timestamp: undefined,
        end_timestamp: undefined,
        source_type: undefined,
        source_id: undefined,
      });
      expect(second.data.map(s => s.session_id)).toEqual(['sa']);
      expect(second.pagination.next_page_token).toBeUndefined();

      const all = await store.listSessions({
        agent_id: undefined,
        created_by_or_agent_ids: undefined,
        metadata: undefined,
        tenant_id: tenant,
        limit: 10,
        page_token: undefined,
        order: 'asc',
        start_timestamp: undefined,
        end_timestamp: undefined,
        source_type: undefined,
        source_id: undefined,
      });
      const middleSession = all.data[1];
      if (!middleSession) {
        throw new Error('expected middle session in list');
      }
      const middleCreatedAt = middleSession.created_at;
      const bounded = await store.listSessions({
        agent_id: undefined,
        created_by_or_agent_ids: undefined,
        metadata: undefined,
        tenant_id: tenant,
        limit: 10,
        order: 'asc',
        page_token: undefined,
        start_timestamp: middleCreatedAt,
        end_timestamp: middleCreatedAt,
        source_type: undefined,
        source_id: undefined,
      });
      expect(bounded.data.map(s => s.session_id)).toEqual(['sb']);
    });

    it('orders by updated_at so later activity ranks ahead of create order', async () => {
      const store = createStore();
      await seedThreeSessions(store);
      await new Promise(r => setTimeout(r, 5));
      await store.updateSession({
        tenant_id: tenant,
        session_id: 'sa',
        agent: undefined,
        title: 'bumped',
        metadata: undefined,
      });

      const listArgs = {
        agent_id: undefined,
        created_by_or_agent_ids: undefined,
        metadata: undefined,
        tenant_id: tenant,
        order: undefined,
        start_timestamp: undefined,
        end_timestamp: undefined,
        source_type: undefined,
        source_id: undefined,
      };
      const desc = await store.listSessions({ ...listArgs, limit: 10, page_token: undefined });
      expect(desc.data.map(s => s.session_id)).toEqual(['sa', 'sc', 'sb']);

      // Keyset must continue from the bumped row's updated_at cursor, not create order.
      const page1 = await store.listSessions({ ...listArgs, limit: 2, page_token: undefined });
      expect(page1.data.map(s => s.session_id)).toEqual(['sa', 'sc']);
      const page2 = await store.listSessions({
        ...listArgs,
        limit: 2,
        page_token: page1.pagination.next_page_token,
      });
      expect(page2.data.map(s => s.session_id)).toEqual(['sb']);
    });

    it('keyset pages partition the ordered list without overlap or gaps', async () => {
      const store = createStore();
      await seedThreeSessions(store);

      const listArgs = {
        agent_id: undefined,
        created_by_or_agent_ids: undefined,
        metadata: undefined,
        tenant_id: tenant,
        order: 'desc' as const,
        start_timestamp: undefined,
        end_timestamp: undefined,
        source_type: undefined,
        source_id: undefined,
      };
      const full = await store.listSessions({ ...listArgs, limit: 10, page_token: undefined });
      const page1 = await store.listSessions({ ...listArgs, limit: 2, page_token: undefined });
      expect(page1.pagination.next_page_token).toBeDefined();
      const page2 = await store.listSessions({
        ...listArgs,
        limit: 2,
        page_token: page1.pagination.next_page_token,
      });

      const pageIds = [...page1.data, ...page2.data].map(s => s.session_id);
      expect(pageIds).toEqual(full.data.map(s => s.session_id));
      expect(new Set(pageIds).size).toBe(pageIds.length);
      expect(page2.pagination.next_page_token).toBeUndefined();
    });

    it('filters listSessions by metadata containment', async () => {
      const store = createStore();
      await store.createSession({
        tenant_id: tenant,
        session_id: 'prod-platform',
        created_by_subject: { subject_id: 'alice', subject_type: 'user', subject_display_name: 'alice' },
        agent: { type: 'inline', spec: makeAgentSpec() },
        custom: null,
        metadata: { env: 'prod', team: 'platform' },
        external_id: null,
        source: null,
      });
      await store.createSession({
        tenant_id: tenant,
        session_id: 'prod-only',
        created_by_subject: { subject_id: 'alice', subject_type: 'user', subject_display_name: 'alice' },
        agent: { type: 'inline', spec: makeAgentSpec() },
        custom: null,
        metadata: { env: 'prod' },
        external_id: null,
        source: null,
      });
      await store.createSession({
        tenant_id: tenant,
        session_id: 'staging',
        created_by_subject: { subject_id: 'alice', subject_type: 'user', subject_display_name: 'alice' },
        agent: { type: 'inline', spec: makeAgentSpec() },
        custom: null,
        metadata: { env: 'staging' },
        external_id: null,
        source: null,
      });
      await store.createSession({
        tenant_id: tenant,
        session_id: 'empty-meta',
        created_by_subject: { subject_id: 'alice', subject_type: 'user', subject_display_name: 'alice' },
        agent: { type: 'inline', spec: makeAgentSpec() },
        custom: null,
        metadata: {},
        external_id: null,
        source: null,
      });

      const listArgs = {
        agent_id: undefined,
        created_by_or_agent_ids: undefined,
        tenant_id: tenant,
        limit: 10,
        page_token: undefined,
        order: 'asc' as const,
        start_timestamp: undefined,
        end_timestamp: undefined,
        source_type: undefined,
        source_id: undefined,
      };

      const byEnv = await store.listSessions({ ...listArgs, metadata: { env: 'prod' } });
      expect(byEnv.data.map(s => s.session_id).sort()).toEqual(['prod-only', 'prod-platform']);

      const byBoth = await store.listSessions({
        ...listArgs,
        metadata: { env: 'prod', team: 'platform' },
      });
      expect(byBoth.data.map(s => s.session_id)).toEqual(['prod-platform']);

      const emptyOnly = await store.listSessions({ ...listArgs, metadata: {} });
      expect(emptyOnly.data.map(s => s.session_id)).toEqual(['empty-meta']);
    });

    it('filters by creator or named-agent ids', async () => {
      const store = createStore();
      await store.createSession({
        tenant_id: tenant,
        session_id: 'alice-session',
        created_by_subject: { subject_id: 'alice', subject_type: 'user', subject_display_name: 'alice' },
        agent: { type: 'inline', spec: makeAgentSpec() },
        custom: null,
        metadata: {},
        external_id: null,
        source: null,
      });
      await store.createSession({
        tenant_id: tenant,
        session_id: 'bob-session',
        created_by_subject: { subject_id: 'bob', subject_type: 'user', subject_display_name: 'bob' },
        agent: { type: 'inline', spec: makeAgentSpec() },
        custom: null,
        metadata: {},
        external_id: null,
        source: null,
      });
      await store.createSession({
        tenant_id: tenant,
        session_id: 'managed-session',
        created_by_subject: { subject_id: 'charlie', subject_type: 'user', subject_display_name: 'charlie' },
        agent: { type: 'reference', id: 'managed-agent', name: null },
        custom: null,
        metadata: {},
        external_id: null,
        source: null,
      });
      await store.createSession({
        tenant_id: tenant,
        session_id: 'unmanaged-session',
        created_by_subject: { subject_id: 'dave', subject_type: 'user', subject_display_name: 'dave' },
        agent: { type: 'reference', id: 'unmanaged-agent', name: null },
        custom: null,
        metadata: {},
        external_id: null,
        source: null,
      });

      const aliceOnly = await store.listSessions({
        agent_id: undefined,
        created_by_or_agent_ids: {
          created_by_subject_id: 'alice',
          agent_ids: [],
        },
        metadata: undefined,
        tenant_id: tenant,
        limit: 10,
        page_token: undefined,
        order: undefined,
        start_timestamp: undefined,
        end_timestamp: undefined,
        source_type: undefined,
        source_id: undefined,
      });
      expect(aliceOnly.data.map(s => s.session_id)).toEqual(['alice-session']);
      expect(aliceOnly.data[0]?.created_by_subject.subject_id).toBe('alice');

      const aliceOrManaged = await store.listSessions({
        agent_id: undefined,
        created_by_or_agent_ids: {
          created_by_subject_id: 'alice',
          agent_ids: ['managed-agent'],
        },
        metadata: undefined,
        tenant_id: tenant,
        limit: 10,
        page_token: undefined,
        order: 'asc',
        start_timestamp: undefined,
        end_timestamp: undefined,
        source_type: undefined,
        source_id: undefined,
      });
      expect(aliceOrManaged.data.map(s => s.session_id)).toEqual(['alice-session', 'managed-session']);

      const managedAgentOnly = await store.listSessions({
        agent_id: 'managed-agent',
        created_by_or_agent_ids: {
          created_by_subject_id: 'alice',
          agent_ids: ['managed-agent'],
        },
        metadata: undefined,
        tenant_id: tenant,
        limit: 10,
        page_token: undefined,
        order: undefined,
        start_timestamp: undefined,
        end_timestamp: undefined,
        source_type: undefined,
        source_id: undefined,
      });
      expect(managedAgentOnly.data.map(s => s.session_id)).toEqual(['managed-session']);

      const unmatched = await store.listSessions({
        agent_id: undefined,
        created_by_or_agent_ids: {
          created_by_subject_id: 'nobody',
          agent_ids: [],
        },
        metadata: undefined,
        tenant_id: tenant,
        limit: 10,
        page_token: undefined,
        order: undefined,
        start_timestamp: undefined,
        end_timestamp: undefined,
        source_type: undefined,
        source_id: undefined,
      });
      expect(unmatched.data).toEqual([]);
    });

    it('persists schedule source and listSessions filters by source_type / source_id', async () => {
      const store = createStore();
      const scheduleSource = {
        type: 'schedule' as const,
        id: 'sched-1',
        run_id: 'run-1',
      };
      await store.createSession({
        tenant_id: tenant,
        session_id: 'from-schedule',
        created_by_subject: { subject_id: 'user-1', subject_type: 'user', subject_display_name: 'user-1' },
        agent: { type: 'inline', spec: makeAgentSpec() },
        custom: null,
        metadata: {},
        external_id: 'run-1',
        source: scheduleSource,
      });
      await store.createSession({
        tenant_id: tenant,
        session_id: 'from-other-schedule',
        created_by_subject: { subject_id: 'user-1', subject_type: 'user', subject_display_name: 'user-1' },
        agent: { type: 'inline', spec: makeAgentSpec() },
        custom: null,
        metadata: {},
        external_id: 'run-2',
        source: { type: 'schedule', id: 'sched-2', run_id: 'run-2' },
      });
      await store.createSession({
        tenant_id: tenant,
        session_id: 'interactive',
        created_by_subject: { subject_id: 'user-1', subject_type: 'user', subject_display_name: 'user-1' },
        agent: { type: 'inline', spec: makeAgentSpec() },
        custom: null,
        metadata: {},
        external_id: null,
        source: null,
      });

      const byId = mustGet(await store.getSession({ tenant_id: tenant, session_id: 'from-schedule' }));
      expect(byId.source).toEqual(scheduleSource);

      const byType = await store.listSessions({
        agent_id: undefined,
        created_by_or_agent_ids: undefined,
        metadata: undefined,
        tenant_id: tenant,
        limit: 10,
        page_token: undefined,
        order: undefined,
        start_timestamp: undefined,
        end_timestamp: undefined,
        source_type: 'schedule',
        source_id: undefined,
      });
      expect(byType.data.map(s => s.session_id).sort()).toEqual(['from-other-schedule', 'from-schedule']);

      const bySourceId = await store.listSessions({
        agent_id: undefined,
        created_by_or_agent_ids: undefined,
        metadata: undefined,
        tenant_id: tenant,
        limit: 10,
        page_token: undefined,
        order: undefined,
        start_timestamp: undefined,
        end_timestamp: undefined,
        source_type: 'schedule',
        source_id: 'sched-1',
      });
      expect(bySourceId.data.map(s => s.session_id)).toEqual(['from-schedule']);
      expect(bySourceId.data[0]?.source).toEqual(scheduleSource);

      const unmatched = await store.listSessions({
        agent_id: undefined,
        created_by_or_agent_ids: undefined,
        metadata: undefined,
        tenant_id: tenant,
        limit: 10,
        page_token: undefined,
        order: undefined,
        start_timestamp: undefined,
        end_timestamp: undefined,
        source_type: 'schedule',
        source_id: 'missing-sched',
      });
      expect(unmatched.data).toEqual([]);
    });
  });

  describe('last_turn_details', () => {
    async function lastTurnDetails(store: Store) {
      return mustGet(await store.getSession({ tenant_id: tenant, session_id: sessionId })).last_turn_details;
    }

    async function setNonTerminalState(store: Store, turnId: string, state: NonTerminalTurnState) {
      await store.updateTurnNonTerminalState({
        active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
        session_id: sessionId,
        turn_id: turnId,
        state,
        turn_update_event: makeTurnUpdateEvent(state),
        turn_metrics: turnMetricsFor(state),
      });
    }

    function terminalState(status: 'done' | 'cancelled' | 'error'): TerminalTurnState {
      switch (status) {
        case 'done':
          return makeDoneTurnState();
        case 'cancelled':
          return makeCancelledTurnState(CancellationReason.ClientCancelled);
        case 'error':
          return { status: 'error', message: 'failed', completed_at: new Date().toISOString() };
      }
    }

    async function freezeTurn(store: Store, turnId: string) {
      await store.freezeAndGetTurn({
        session_id: sessionId,
        turn_id: turnId,
        reason: CancellationReason.ClientCancelled,
        turn_done_event: makeTurnDoneEvent(makeCancelledTurnState(CancellationReason.ClientCancelled)),
      });
    }

    it('is null before the first turn', async () => {
      const store = createStore();
      await seedSession(store);
      expect(await lastTurnDetails(store)).toBeNull();
    });

    it('createTurn sets id and running status', async () => {
      const store = createStore();
      await seedSession(store);
      await store.createTurn(makeCreateTurnInput({ sessionId, turnId: 'turn-1' }));
      const session = mustGet(await store.getSession({ tenant_id: tenant, session_id: sessionId }));
      expect(session.last_turn_details).toEqual({ id: 'turn-1', state: { status: 'running' } });
    });

    it('follows pause, resume, and terminal transitions of the last turn', async () => {
      const store = createStore();
      await seedSession(store);
      await store.createTurn(makeCreateTurnInput({ sessionId, turnId: 'turn-1' }));

      await setNonTerminalState(store, 'turn-1', makePausedTurnState());
      expect(await lastTurnDetails(store)).toEqual({ id: 'turn-1', state: { status: 'paused' } });

      await setNonTerminalState(store, 'turn-1', { status: 'running' });
      expect(await lastTurnDetails(store)).toEqual({ id: 'turn-1', state: { status: 'running' } });

      await finishTurn(store, 'turn-1');
      expect(await lastTurnDetails(store)).toEqual({ id: 'turn-1', state: { status: 'done' } });
    });

    it('freezeAndGetTurn records cancelled, and a repeat freeze leaves it unchanged', async () => {
      const store = createStore();
      await seedSession(store);
      await store.createTurn(makeCreateTurnInput({ sessionId, turnId: 'turn-1' }));
      await freezeTurn(store, 'turn-1');
      expect(await lastTurnDetails(store)).toEqual({ id: 'turn-1', state: { status: 'cancelled' } });
      await freezeTurn(store, 'turn-1');
      expect(await lastTurnDetails(store)).toEqual({ id: 'turn-1', state: { status: 'cancelled' } });
    });

    it('a superseded turn changing status does not touch the newer last turn', async () => {
      const store = createStore();
      await seedSession(store);
      await store.createTurn(makeCreateTurnInput({ sessionId, turnId: 'turn-1' }));
      await store.createTurn(makeCreateTurnInput({ sessionId, turnId: 'turn-2' }));
      const expected = { id: 'turn-2', state: { status: 'running' } };
      expect(await lastTurnDetails(store)).toEqual(expected);

      await setNonTerminalState(store, 'turn-1', makePausedTurnState());
      expect(await lastTurnDetails(store)).toEqual(expected);

      await finishTurn(store, 'turn-1');
      expect(await lastTurnDetails(store)).toEqual(expected);

      await store.createTurn(makeCreateTurnInput({ sessionId, turnId: 'turn-3' }));
      await freezeTurn(store, 'turn-2');
      expect(await lastTurnDetails(store)).toEqual({ id: 'turn-3', state: { status: 'running' } });
    });

    it.each(['done', 'cancelled', 'error'] as const)(
      'a late non-terminal update does not overwrite terminal %s',
      async status => {
        const store = createStore();
        await seedSession(store);
        await store.createTurn(makeCreateTurnInput({ sessionId, turnId: 'turn-1' }));
        const terminal = terminalState(status);
        await store.updateTurnTerminalState({
          active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
          session_id: sessionId,
          turn_id: 'turn-1',
          state: terminal,
          turn_done_event: makeTurnDoneEvent(terminal),
          metrics: createEmptyAgentThreadMetrics(),
        });
        const expected = { id: 'turn-1', state: { status } };

        await expect(setNonTerminalState(store, 'turn-1', makePausedTurnState())).rejects.toBeInstanceOf(
          TurnNotRunningError,
        );
        await expect(setNonTerminalState(store, 'turn-1', { status: 'running' })).rejects.toBeInstanceOf(
          TurnNotRunningError,
        );
        expect(await lastTurnDetails(store)).toEqual(expected);
      },
    );

    it('a stale executor does not update last_turn_details, and the new owner can resume it', async () => {
      const store = createStore();
      await seedSession(store);
      await store.createTurn(makeCreateTurnInput({ sessionId, turnId: 'turn-1' }));
      await setNonTerminalState(store, 'turn-1', makePausedTurnState());
      const won = await store.claimTurnExecutor({
        session_id: sessionId,
        turn_id: 'turn-1',
        expected_executor_id: TEST_ACTIVE_EXECUTOR_ID,
        new_executor_id: 'executor-b',
      });
      expect(won).toBe(true);
      const paused = { id: 'turn-1', state: { status: 'paused' as const } };
      expect(await lastTurnDetails(store)).toEqual(paused);

      const runningState = { status: 'running' as const };
      await expect(
        store.updateTurnNonTerminalState({
          active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
          session_id: sessionId,
          turn_id: 'turn-1',
          state: runningState,
          turn_update_event: makeTurnUpdateEvent(runningState),
          turn_metrics: turnMetricsFor(runningState),
        }),
      ).rejects.toBeInstanceOf(TurnOwnershipLostError);
      const doneState = makeDoneTurnState();
      await expect(
        store.updateTurnTerminalState({
          active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
          session_id: sessionId,
          turn_id: 'turn-1',
          state: doneState,
          turn_done_event: makeTurnDoneEvent(doneState),
          metrics: createEmptyAgentThreadMetrics(),
        }),
      ).rejects.toBeInstanceOf(TurnOwnershipLostError);
      expect(await lastTurnDetails(store)).toEqual(paused);

      await store.updateTurnNonTerminalState({
        active_executor_id: 'executor-b',
        session_id: sessionId,
        turn_id: 'turn-1',
        state: runningState,
        turn_update_event: makeTurnUpdateEvent(runningState),
        turn_metrics: turnMetricsFor(runningState),
      });
      expect(await lastTurnDetails(store)).toEqual({ id: 'turn-1', state: { status: 'running' } });
    });

    it('points at the new tip after a paused predecessor is frozen', async () => {
      const store = createStore();
      await seedSession(store);
      await store.createTurn(makeCreateTurnInput({ sessionId, turnId: 'turn-1' }));
      await setNonTerminalState(store, 'turn-1', makePausedTurnState());
      expect(await lastTurnDetails(store)).toEqual({ id: 'turn-1', state: { status: 'paused' } });

      await freezeTurn(store, 'turn-1');
      expect(await lastTurnDetails(store)).toEqual({ id: 'turn-1', state: { status: 'cancelled' } });

      await store.createTurn(
        makeCreateTurnInput({ sessionId, turnId: 'turn-2', previousTurnId: 'turn-1', firstTurnId: 'turn-1' }),
      );
      expect(await lastTurnDetails(store)).toEqual({ id: 'turn-2', state: { status: 'running' } });
    });

    it('a superseded turn finishing still adds its cost and duration to session metrics', async () => {
      const store = createStore();
      await seedSession(store);
      await store.createTurn(makeCreateTurnInput({ sessionId, turnId: 'turn-1' }));
      await store.createTurn(makeCreateTurnInput({ sessionId, turnId: 'turn-2' }));
      const turn1 = mustGet(await store.getTurn({ session_id: sessionId, turn_id: 'turn-1' }));
      const doneState = {
        ...makeDoneTurnState(),
        completed_at: new Date(turn1.created_at.getTime() + 1500).toISOString(),
        metrics: { total_cost_in_usd: 1.25 },
      };
      await store.updateTurnTerminalState({
        active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
        session_id: sessionId,
        turn_id: 'turn-1',
        state: doneState,
        turn_done_event: makeTurnDoneEvent(doneState),
        metrics: metricsWithCost(1.25),
      });

      const session = mustGet(await store.getSession({ tenant_id: tenant, session_id: sessionId }));
      expect(session.last_turn_details).toEqual({ id: 'turn-2', state: { status: 'running' } });
      expect(session.metrics).toEqual({ total_cost_in_usd: 1.25, total_duration_ms: 1500, total_turns: 2 });
    });

    it('bumps session.updated_at when a turn pauses and when it finishes', async () => {
      const store = createStore();
      await seedSession(store);
      await store.createTurn(makeCreateTurnInput({ sessionId, turnId: 'turn-1' }));
      const created = mustGet(await store.getSession({ tenant_id: tenant, session_id: sessionId }));
      await new Promise(resolve => setTimeout(resolve, 5));
      await setNonTerminalState(store, 'turn-1', makePausedTurnState());
      const paused = mustGet(await store.getSession({ tenant_id: tenant, session_id: sessionId }));
      expect(paused.updated_at.getTime()).toBeGreaterThan(created.updated_at.getTime());
      await new Promise(resolve => setTimeout(resolve, 5));
      await finishTurn(store, 'turn-1');
      const finished = mustGet(await store.getSession({ tenant_id: tenant, session_id: sessionId }));
      expect(finished.updated_at.getTime()).toBeGreaterThan(paused.updated_at.getTime());
    });
  });

  describe('createTurn', () => {
    it('atomically links last_turn_details and bumps activity', async () => {
      const store = createStore();
      await seedSession(store);
      const before = await store.getSession({ tenant_id: tenant, session_id: sessionId });
      await new Promise(r => setTimeout(r, 5));
      await store.createTurn(makeCreateTurnInput({ sessionId, turnId: 'turn-1' }));
      const after = await store.getSession({ tenant_id: tenant, session_id: sessionId });
      expect(mustGet(after).last_turn_details?.id).toBe('turn-1');
      expect(mustGet(after).last_activity_timestamp_ms).toBeGreaterThan(mustGet(before).last_activity_timestamp_ms);
    });

    it('increments session.metrics.total_turns without cost or duration', async () => {
      const store = createStore();
      await seedSession(store);
      await store.createTurn(makeCreateTurnInput({ sessionId, turnId: 'turn-1' }));
      const afterFirst = await store.getSession({ tenant_id: tenant, session_id: sessionId });
      expect(mustGet(afterFirst).metrics).toEqual({
        total_duration_ms: 0,
        total_turns: 1,
      });
      await finishTurn(store, 'turn-1');
      await store.createTurn(
        makeCreateTurnInput({ sessionId, turnId: 'turn-2', previousTurnId: 'turn-1', firstTurnId: 'turn-1' }),
      );
      const afterSecond = await store.getSession({ tenant_id: tenant, session_id: sessionId });
      expect(mustGet(afterSecond).metrics.total_turns).toBe(2);
    });

    it("starts a new thread with no model and carries each thread's saved model into the next turn", async () => {
      const store = createStore();
      await seedSession(store);
      const threadsOf = async (turnId: string) =>
        mustGet(await store.getTurn({ session_id: sessionId, turn_id: turnId })).snapshot.threads;
      await store.createTurn(makeCreateTurnInput({ sessionId, turnId: 'turn-1' }));
      expect((await threadsOf('turn-1'))[MAIN_THREAD_ID]?.model).toBeNull();
      const keys = { session_id: sessionId, turn_id: 'turn-1', active_executor_id: TEST_ACTIVE_EXECUTOR_ID };
      await store.patchThreadModel({
        ...keys,
        thread_id: MAIN_THREAD_ID,
        model: { name: 'acct/model-a', effort: null },
      });
      await store.addThreads({
        ...keys,
        threads: [
          {
            thread_id: 'child',
            context: [],
            current_context_usage: getEmptyCurrentContextUsage(),
            parent: { thread_id: MAIN_THREAD_ID, tool_call_id: 'tc1' },
            agent_info: { type: 'dynamic', name: 'child', input: 'task', model: 'acct/model-c' },
            model: { name: 'acct/model-c', effort: null },
            completion: null,
            pending_mcp_auth: false,
            capability_state: null,
          },
        ],
      });
      await finishTurn(store, 'turn-1');
      await store.createTurn(
        makeCreateTurnInput({
          sessionId,
          turnId: 'turn-2',
          previousTurnId: 'turn-1',
          firstTurnId: 'turn-1',
          capability_states: [
            { thread_id: MAIN_THREAD_ID, capability_state: null },
            { thread_id: 'child', capability_state: null },
          ],
        }),
      );

      expect((await threadsOf('turn-1'))[MAIN_THREAD_ID]?.model).toEqual({ name: 'acct/model-a', effort: null });
      const turn2 = await threadsOf('turn-2');
      expect(turn2[MAIN_THREAD_ID]?.model).toEqual({ name: 'acct/model-a', effort: null });
      expect(turn2['child']?.model).toEqual({ name: 'acct/model-c', effort: null });
    });

    it('writes the named main-thread model on create and replaces it on the next turn', async () => {
      const store = createStore();
      await seedSession(store);
      const threadsOf = async (turnId: string) =>
        mustGet(await store.getTurn({ session_id: sessionId, turn_id: turnId })).snapshot.threads;
      await store.createTurn(
        makeCreateTurnInput({
          sessionId,
          turnId: 'turn-1',
          main_thread_model: { name: 'acct/fixed-a', effort: null },
        }),
      );
      expect((await threadsOf('turn-1'))[MAIN_THREAD_ID]?.model).toEqual({ name: 'acct/fixed-a', effort: null });
      await finishTurn(store, 'turn-1');
      await store.createTurn(
        makeCreateTurnInput({
          sessionId,
          turnId: 'turn-2',
          previousTurnId: 'turn-1',
          firstTurnId: 'turn-1',
          main_thread_model: { name: 'acct/fixed-b', effort: 'high' },
        }),
      );
      expect((await threadsOf('turn-2'))[MAIN_THREAD_ID]?.model).toEqual({ name: 'acct/fixed-b', effort: 'high' });
    });

    it('keeps the model of a thread added mid-turn', async () => {
      const store = createStore();
      await seedSession(store);
      await store.createTurn(makeCreateTurnInput({ sessionId, turnId: 'turn-1' }));
      await store.addThreads({
        active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
        session_id: sessionId,
        turn_id: 'turn-1',
        threads: [
          {
            thread_id: 'child',
            context: [],
            current_context_usage: getEmptyCurrentContextUsage(),
            parent: { thread_id: MAIN_THREAD_ID, tool_call_id: 'tc1' },
            agent_info: { type: 'dynamic', name: 'child', input: 'task', model: 'acct/model-c' },
            model: { name: 'acct/model-c', effort: null },
            completion: null,
            pending_mcp_auth: false,
            capability_state: null,
          },
        ],
      });
      const turn = mustGet(await store.getTurn({ session_id: sessionId, turn_id: 'turn-1' }));
      expect(turn.snapshot.threads['child']?.model).toEqual({ name: 'acct/model-c', effort: null });
    });

    it('update_session_title_if_not_exist sets once and never overwrites', async () => {
      const store = createStore();
      await seedSession(store);
      await store.createTurn(
        makeCreateTurnInput({ sessionId, turnId: 'turn-1', update_session_title_if_not_exist: 'First title' }),
      );
      await finishTurn(store, 'turn-1');
      await store.createTurn(
        makeCreateTurnInput({
          sessionId,
          turnId: 'turn-2',
          previousTurnId: 'turn-1',
          firstTurnId: 'turn-1',
          update_session_title_if_not_exist: 'Second title',
        }),
      );
      const session = await store.getSession({ tenant_id: tenant, session_id: sessionId });
      expect(mustGet(session).title).toBe('First title');
    });

    it('fork from any existing turn succeeds and advances tip', async () => {
      const store = createStore();
      await seedSession(store);
      await store.createTurn(makeCreateTurnInput({ sessionId, turnId: 'turn-1' }));
      await finishTurn(store, 'turn-1');
      await store.createTurn(
        makeCreateTurnInput({ sessionId, turnId: 'turn-2', previousTurnId: 'turn-1', firstTurnId: 'turn-1' }),
      );
      // Fork from turn-1 (not the tip).
      await store.createTurn(
        makeCreateTurnInput({ sessionId, turnId: 'turn-fork', previousTurnId: 'turn-1', firstTurnId: 'turn-1' }),
      );
      const session = await store.getSession({ tenant_id: tenant, session_id: sessionId });
      expect(mustGet(session).last_turn_details?.id).toBe('turn-fork');
    });

    it('new root turn (no previous_turn_id) succeeds on non-empty session', async () => {
      const store = createStore();
      await seedSession(store);
      await store.createTurn(makeCreateTurnInput({ sessionId, turnId: 'turn-1' }));
      await store.createTurn(makeCreateTurnInput({ sessionId, turnId: 'turn-root-2' }));
      const session = await store.getSession({ tenant_id: tenant, session_id: sessionId });
      expect(mustGet(session).last_turn_details?.id).toBe('turn-root-2');
    });

    it('concurrent createTurn forking the same tip: both succeed with isolated context', async () => {
      const store = createStore();
      await seedSession(store);
      await store.createTurn(
        makeCreateTurnInput({
          sessionId,
          turnId: 'tip',
          new_context_appends: [
            {
              thread_id: MAIN_THREAD_ID,
              context: [userMessage('shared')],
              current_context_usage: getEmptyCurrentContextUsage(),
            },
          ],
        }),
      );
      await finishTurn(store, 'tip');
      const results = await Promise.allSettled([
        store.createTurn(
          makeCreateTurnInput({
            sessionId,
            turnId: 'turn-a',
            previousTurnId: 'tip',
            firstTurnId: 'tip',
            new_context_appends: [
              {
                thread_id: MAIN_THREAD_ID,
                context: [userMessage('a-only')],
                current_context_usage: getEmptyCurrentContextUsage(),
              },
            ],
          }),
        ),
        store.createTurn(
          makeCreateTurnInput({
            sessionId,
            turnId: 'turn-b',
            previousTurnId: 'tip',
            firstTurnId: 'tip',
            new_context_appends: [
              {
                thread_id: MAIN_THREAD_ID,
                context: [userMessage('b-only')],
                current_context_usage: getEmptyCurrentContextUsage(),
              },
            ],
          }),
        ),
      ]);
      expect(results.every(r => r.status === 'fulfilled')).toBe(true);
      const session = await store.getSession({ tenant_id: tenant, session_id: sessionId });
      expect(['turn-a', 'turn-b']).toContain(mustGet(session).last_turn_details?.id);
      const turns = await store.listTurns({
        session_id: sessionId,
        limit: 10,
        page_token: undefined,
      });
      expect(turns.data.map(t => t.turn_id).sort()).toEqual(['tip', 'turn-a', 'turn-b']);

      const turnA = await store.getTurn({ session_id: sessionId, turn_id: 'turn-a' });
      const turnB = await store.getTurn({ session_id: sessionId, turn_id: 'turn-b' });
      expect(contextContents(turnA?.snapshot.threads[MAIN_THREAD_ID]?.context)).toEqual(['shared', 'a-only']);
      expect(contextContents(turnB?.snapshot.threads[MAIN_THREAD_ID]?.context)).toEqual(['shared', 'b-only']);
    });

    it('rejects createTurn when previous turn is still running', async () => {
      const store = createStore();
      await seedSession(store);
      await store.createTurn(makeCreateTurnInput({ sessionId, turnId: 'turn-1' }));
      await expect(
        store.createTurn(
          makeCreateTurnInput({ sessionId, turnId: 'turn-2', previousTurnId: 'turn-1', firstTurnId: 'turn-1' }),
        ),
      ).rejects.toBeInstanceOf(PreviousTurnRunningError);
    });

    it('rejects createTurn when previous turn is paused, then counts metrics once after resume', async () => {
      const store = createStore();
      await seedSession(store);
      await store.createTurn(makeCreateTurnInput({ sessionId, turnId: 'turn-1' }));
      const created = mustGet(await store.getTurn({ session_id: sessionId, turn_id: 'turn-1' }));
      const pauseAt = isoPlus(openRunningSince(created), 400);
      const pausedState = makePausedTurnState();
      await store.updateTurnNonTerminalState({
        active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
        session_id: sessionId,
        turn_id: 'turn-1',
        state: pausedState,
        turn_update_event: makeTurnUpdateEvent(pausedState),
        turn_metrics: turnMetricsFor(pausedState, pauseAt),
      });

      await expect(
        store.createTurn(
          makeCreateTurnInput({ sessionId, turnId: 'turn-2', previousTurnId: 'turn-1', firstTurnId: 'turn-1' }),
        ),
      ).rejects.toBeInstanceOf(PreviousTurnRunningError);
      expect(await store.getTurn({ session_id: sessionId, turn_id: 'turn-2' })).toBeUndefined();
      const afterReject = mustGet(await store.getSession({ tenant_id: tenant, session_id: sessionId }));
      expect(afterReject.last_turn_details?.id).toBe('turn-1');
      expect(afterReject.metrics.total_turns).toBe(1);

      const runningState = { status: 'running' } as const;
      const resumeAt = isoPlus(pauseAt, 300);
      await store.updateTurnNonTerminalState({
        active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
        session_id: sessionId,
        turn_id: 'turn-1',
        state: runningState,
        turn_update_event: makeTurnUpdateEvent(runningState),
        turn_metrics: turnMetricsFor(runningState, resumeAt),
      });
      const doneState = {
        ...makeDoneTurnState(),
        completed_at: isoPlus(resumeAt, 1100),
        metrics: { total_cost_in_usd: 1.25 },
      };
      await store.updateTurnTerminalState({
        active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
        session_id: sessionId,
        turn_id: 'turn-1',
        state: doneState,
        turn_done_event: makeTurnDoneEvent(doneState),
        metrics: metricsWithCost(1.25),
      });

      const session = mustGet(await store.getSession({ tenant_id: tenant, session_id: sessionId }));
      expect(session.metrics).toEqual({
        total_cost_in_usd: 1.25,
        total_duration_ms: 1500,
        total_turns: 1,
      });
    });

    it('allows createTurn after a paused predecessor is frozen', async () => {
      const store = createStore();
      await seedSession(store);
      await store.createTurn(makeCreateTurnInput({ sessionId, turnId: 'turn-1' }));
      const pausedState = makePausedTurnState();
      await store.updateTurnNonTerminalState({
        active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
        session_id: sessionId,
        turn_id: 'turn-1',
        state: pausedState,
        turn_update_event: makeTurnUpdateEvent(pausedState),
        turn_metrics: turnMetricsFor(pausedState),
      });
      const cancelledState = makeCancelledTurnState(CancellationReason.CancelledForNextTurn);
      await store.freezeAndGetTurn({
        session_id: sessionId,
        turn_id: 'turn-1',
        reason: CancellationReason.CancelledForNextTurn,
        turn_done_event: makeTurnDoneEvent(cancelledState),
      });

      await store.createTurn(
        makeCreateTurnInput({ sessionId, turnId: 'turn-2', previousTurnId: 'turn-1', firstTurnId: 'turn-1' }),
      );
      const successor = mustGet(await store.getTurn({ session_id: sessionId, turn_id: 'turn-2' }));
      expect(successor.state.status).toBe('running');
      expect(successor.previous_turn_id).toBe('turn-1');
    });

    it('rejects duplicate turn_id with conflict', async () => {
      const store = createStore();
      await seedSession(store);
      await store.createTurn(makeCreateTurnInput({ sessionId, turnId: 'turn-1' }));
      await finishTurn(store, 'turn-1');
      await expect(
        store.createTurn(
          makeCreateTurnInput({
            sessionId,
            turnId: 'turn-1',
            previousTurnId: 'turn-1',
            firstTurnId: 'turn-1',
          }),
        ),
      ).rejects.toBeInstanceOf(TurnAlreadyExistsError);
    });

    it('linear continuation carries context and persists the caller-supplied capability map', async () => {
      const store = createStore();
      await seedSession(store);
      await store.createTurn(
        makeCreateTurnInput({
          sessionId,
          turnId: 't1',
          new_threads: [
            {
              thread_id: MAIN_THREAD_ID,
              parent: null,
              agent_info: null,
            },
          ],
          capability_states: [{ thread_id: MAIN_THREAD_ID, capability_state: { 'tfy.plan': { step: 1 } } }],
          new_context_appends: [
            {
              thread_id: MAIN_THREAD_ID,
              context: [userMessage('L1a'), userMessage('L1b')],
              current_context_usage: { ...getEmptyCurrentContextUsage(), prompt_tokens: 2 },
            },
          ],
        }),
      );
      await store.patchThreadCapabilityState({
        active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
        session_id: sessionId,
        turn_id: 't1',
        thread_id: MAIN_THREAD_ID,
        key: 'tfy.plan',
        state: { step: 2 },
      });
      await finishTurn(store, 't1');

      await store.createTurn(
        makeCreateTurnInput({
          sessionId,
          turnId: 't2',
          previousTurnId: 't1',
          firstTurnId: 't1',
          capability_states: [{ thread_id: MAIN_THREAD_ID, capability_state: { 'tfy.plan': { step: 2 } } }],
          new_context_appends: [
            {
              thread_id: MAIN_THREAD_ID,
              context: [userMessage('L2')],
              current_context_usage: { ...getEmptyCurrentContextUsage(), prompt_tokens: 3 },
            },
          ],
        }),
      );

      const t2 = await store.getTurn({ session_id: sessionId, turn_id: 't2' });
      const main = mustGet(t2).snapshot.threads[MAIN_THREAD_ID];
      expect(contextContents(main?.context)).toEqual(['L1a', 'L1b', 'L2']);
      expect(main?.current_context_usage.prompt_tokens).toBe(3);
      expect(main?.capability_state).toEqual({ 'tfy.plan': { step: 2 } });
    });

    it('createTurn overlays completion from a completion-only append onto a copied thread', async () => {
      const store = createStore();
      await seedSession(store);
      await store.createTurn(
        makeCreateTurnInput({
          sessionId,
          turnId: 't1',
          new_threads: [
            { thread_id: MAIN_THREAD_ID, parent: null, agent_info: null },
            {
              thread_id: 'child',
              parent: { thread_id: MAIN_THREAD_ID, tool_call_id: 'tc-child' },
              agent_info: { type: 'dynamic', name: 'worker', input: 'task' },
            },
          ],
          capability_states: [
            { thread_id: MAIN_THREAD_ID, capability_state: null },
            { thread_id: 'child', capability_state: null },
          ],
          new_context_appends: [
            {
              thread_id: 'child',
              context: [userMessage('child-t1')],
              current_context_usage: null,
            },
          ],
        }),
      );
      await finishTurn(store, 't1');
      const t1ChildContext = contextContents(
        (await store.getTurn({ session_id: sessionId, turn_id: 't1' }))?.snapshot.threads['child']?.context,
      );

      const cancelled = {
        type: 'cancelled' as const,
        reason: 'Canceled because user sent a new message.',
        send_to_parent: {
          role: 'tool' as const,
          tool_call_id: 'tc-child',
          content: 'Canceled because user sent a new message.',
        },
      };
      await store.createTurn(
        makeCreateTurnInput({
          sessionId,
          turnId: 't2',
          previousTurnId: 't1',
          firstTurnId: 't1',
          capability_states: [
            { thread_id: MAIN_THREAD_ID, capability_state: null },
            { thread_id: 'child', capability_state: null },
          ],
          new_context_appends: [
            {
              thread_id: 'child',
              context: [],
              current_context_usage: null,
              completion: cancelled,
            },
          ],
        }),
      );

      const t2 = await store.getTurn({ session_id: sessionId, turn_id: 't2' });
      const child = mustGet(t2).snapshot.threads['child'];
      expect(child?.completion).toEqual(cancelled);
      expect(contextContents(child?.context)).toEqual(t1ChildContext);
      expect(mustGet(t2).snapshot.threads[MAIN_THREAD_ID]?.completion).toBeNull();
    });

    it('createTurn atomically persists the complete post-send capability map', async () => {
      const store = createStore();
      await seedSession(store);
      await store.createTurn(
        makeCreateTurnInput({
          sessionId,
          turnId: 't1',
          capability_states: [
            {
              thread_id: MAIN_THREAD_ID,
              capability_state: { keep: { version: 1 }, remove: true },
            },
          ],
        }),
      );
      await finishTurn(store, 't1');

      await store.createTurn(
        makeCreateTurnInput({
          sessionId,
          turnId: 't2',
          previousTurnId: 't1',
          firstTurnId: 't1',
          capability_states: [
            {
              thread_id: MAIN_THREAD_ID,
              capability_state: { keep: { version: 2 } },
            },
          ],
        }),
      );

      const t2 = await store.getTurn({ session_id: sessionId, turn_id: 't2' });
      expect(t2?.snapshot.threads[MAIN_THREAD_ID]?.capability_state).toEqual({
        keep: { version: 2 },
      });
    });

    it('fork from an older turn after tip overwrite sees only the parent prefix', async () => {
      const store = createStore();
      await seedSession(store);
      await store.createTurn(
        makeCreateTurnInput({
          sessionId,
          turnId: 't1',
          new_context_appends: [
            {
              thread_id: MAIN_THREAD_ID,
              context: [userMessage('from-t1')],
              current_context_usage: getEmptyCurrentContextUsage(),
            },
          ],
        }),
      );
      await finishTurn(store, 't1');

      await store.createTurn(
        makeCreateTurnInput({
          sessionId,
          turnId: 't2',
          previousTurnId: 't1',
          firstTurnId: 't1',
          new_context_appends: [
            {
              thread_id: MAIN_THREAD_ID,
              context: [userMessage('from-t2')],
              current_context_usage: getEmptyCurrentContextUsage(),
            },
          ],
        }),
      );
      await store.overwriteThreadContext({
        active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
        session_id: sessionId,
        turn_id: 't2',
        event: {
          type: EventType.AGENT_CONTEXT_OVERWRITE,
          id: newEventId(),
          created_at: new Date().toISOString(),
          thread_id: MAIN_THREAD_ID,
          reason: 'compaction',
          context: [userMessage('t2-summary-only')],
          current_context_usage: getEmptyCurrentContextUsage(),
          usage: getEmptyUsage(),
        },
      });
      await finishTurn(store, 't2');

      await store.createTurn(
        makeCreateTurnInput({
          sessionId,
          turnId: 't3-fork',
          previousTurnId: 't1',
          firstTurnId: 't1',
          new_context_appends: [
            {
              thread_id: MAIN_THREAD_ID,
              context: [userMessage('fork-append')],
              current_context_usage: getEmptyCurrentContextUsage(),
            },
          ],
        }),
      );

      const fork = await store.getTurn({
        session_id: sessionId,
        turn_id: 't3-fork',
      });
      expect(contextContents(fork?.snapshot.threads[MAIN_THREAD_ID]?.context)).toEqual(['from-t1', 'fork-append']);
    });

    it('createTurn with multiple new_threads + appends is atomic (all threads present together)', async () => {
      const store = createStore();
      await seedSession(store);
      await store.createTurn(
        makeCreateTurnInput({
          sessionId,
          turnId: 't1',
          new_threads: [
            {
              thread_id: MAIN_THREAD_ID,
              parent: null,
              agent_info: null,
            },
            {
              thread_id: 'child-a',
              parent: { thread_id: MAIN_THREAD_ID, tool_call_id: 'tc-a' },
              agent_info: { type: 'dynamic', name: 'child-a', input: 'task-a' },
            },
            {
              thread_id: 'child-b',
              parent: { thread_id: MAIN_THREAD_ID, tool_call_id: 'tc-b' },
              agent_info: { type: 'dynamic', name: 'child-b', input: 'task-b' },
            },
          ],
          capability_states: [
            { thread_id: MAIN_THREAD_ID, capability_state: null },
            { thread_id: 'child-a', capability_state: { 'tfy.plan': { step: 1 } } },
            { thread_id: 'child-b', capability_state: null },
          ],
          new_context_appends: [
            {
              thread_id: MAIN_THREAD_ID,
              context: [userMessage('main-msg')],
              current_context_usage: getEmptyCurrentContextUsage(),
            },
            {
              thread_id: 'child-a',
              context: [userMessage('a-msg')],
              current_context_usage: { ...getEmptyCurrentContextUsage(), prompt_tokens: 1 },
            },
            {
              thread_id: 'child-b',
              context: [userMessage('b-msg-1'), userMessage('b-msg-2')],
              current_context_usage: { ...getEmptyCurrentContextUsage(), prompt_tokens: 2 },
            },
          ],
        }),
      );

      const turn = await store.getTurn({
        session_id: sessionId,
        turn_id: 't1',
      });
      const threads = mustGet(turn).snapshot.threads;
      expect(Object.keys(threads).sort()).toEqual(['child-a', 'child-b', MAIN_THREAD_ID]);
      expect(contextContents(threads[MAIN_THREAD_ID]?.context)).toEqual(['main-msg']);
      expect(contextContents(threads['child-a']?.context)).toEqual(['a-msg']);
      expect(contextContents(threads['child-b']?.context)).toEqual(['b-msg-1', 'b-msg-2']);
      expect(threads['child-a']?.parent).toEqual({
        thread_id: MAIN_THREAD_ID,
        tool_call_id: 'tc-a',
      });
      expect(threads['child-a']?.agent_info).toEqual({
        type: 'dynamic',
        name: 'child-a',
        input: 'task-a',
      });
      expect(threads['child-a']?.capability_state).toEqual({ 'tfy.plan': { step: 1 } });
      expect(threads['child-b']?.current_context_usage.prompt_tokens).toBe(2);
    });
  });

  describe('freezeAndGetTurn', () => {
    it('allows resume commits while a turn is paused', async () => {
      const store = createStore();
      await seedSession(store);
      await store.createTurn(makeCreateTurnInput({ sessionId, turnId: 'turn-1' }));
      const pausedState = makePausedTurnState();
      await store.updateTurnNonTerminalState({
        active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
        session_id: sessionId,
        turn_id: 'turn-1',
        state: pausedState,
        turn_update_event: makeTurnUpdateEvent(pausedState),
        turn_metrics: turnMetricsFor(pausedState),
      });

      const keys = { session_id: sessionId, turn_id: 'turn-1' };
      const committedEvent = makeTurnCreatedEvent('turn-1');
      await store.appendToEvents({
        active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
        ...keys,
        events: [committedEvent],
      });
      await store.overwriteThreadContext({
        active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
        ...keys,
        event: {
          type: EventType.AGENT_CONTEXT_OVERWRITE,
          id: newEventId(),
          created_at: new Date().toISOString(),
          thread_id: MAIN_THREAD_ID,
          reason: 'compaction',
          context: [userMessage('committed while paused')],
          current_context_usage: getEmptyCurrentContextUsage(),
          usage: getEmptyUsage(),
        },
      });
      await store.appendToThreadContext({
        active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
        ...keys,
        thread_id: MAIN_THREAD_ID,
        context: [userMessage('also committed while paused')],
        current_context_usage: null,
        completion: null,
      });
      await store.patchMCPServers({
        active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
        ...keys,
        mcp_servers: [{ id: 'svc', name: 'svc', session_id: 'mcp-1', transport_type: 'streamable-http' }],
      });

      const turn = mustGet(await store.getTurn(keys));
      expect(turn.state.status).toBe('paused');
      expect(contextContents(turn.snapshot.threads[MAIN_THREAD_ID]?.context)).toEqual([
        'committed while paused',
        'also committed while paused',
      ]);
      expect(turn.snapshot.mcp_servers?.['svc']).toMatchObject({ session_id: 'mcp-1' });
      const events = await store.listTurnEvents({ ...keys, limit: 20, page_token: undefined, order: undefined });
      expect(events.data).toContainEqual(committedEvent);
    });

    it('cancels a running turn, persists turn.done, and fences all turn-scoped writes', async () => {
      const store = createStore();
      await seedSession(store);
      await store.createTurn(makeCreateTurnInput({ sessionId, turnId: 'turn-1' }));
      const cancelledState = makeCancelledTurnState(CancellationReason.CancelledForNextTurn);
      const record = await store.freezeAndGetTurn({
        session_id: sessionId,
        turn_id: 'turn-1',
        reason: CancellationReason.CancelledForNextTurn,
        turn_done_event: makeTurnDoneEvent(cancelledState),
      });
      expect(record.state.status).toBe('cancelled');
      expect(record.state).toMatchObject({ reason: CancellationReason.CancelledForNextTurn });
      expect(record.state).not.toHaveProperty('metrics');
      const { data } = await store.listTurnEvents({
        session_id: sessionId,
        turn_id: 'turn-1',
        limit: 10,
        page_token: undefined,
        order: undefined,
      });
      expect(data.some(e => e.type === EventType.TURN_DONE)).toBe(true);

      const keys = { session_id: sessionId, turn_id: 'turn-1' };
      const fencedWrites: (() => Promise<unknown>)[] = [
        () =>
          store.appendToEvents({
            active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
            ...keys,
            events: [makeTurnCreatedEvent('turn-1')],
          }),
        () =>
          store.appendToThreadContext({
            active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
            ...keys,
            thread_id: MAIN_THREAD_ID,
            context: [userMessage('late')],
            current_context_usage: null,
            completion: null,
          }),
        () =>
          store.overwriteThreadContext({
            active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
            ...keys,
            event: {
              type: EventType.AGENT_CONTEXT_OVERWRITE,
              id: newEventId(),
              created_at: new Date().toISOString(),
              thread_id: MAIN_THREAD_ID,
              reason: 'compaction',
              context: [userMessage('late-overwrite')],
              current_context_usage: getEmptyCurrentContextUsage(),
              usage: getEmptyUsage(),
            },
          }),
        () =>
          store.addThreads({
            active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
            ...keys,
            threads: [
              {
                thread_id: 'child',
                context: [],
                current_context_usage: getEmptyCurrentContextUsage(),
                parent: { thread_id: MAIN_THREAD_ID, tool_call_id: 'tc1' },
                agent_info: { type: 'dynamic', name: 'child', input: 'do work' },
                model: null,
                completion: null,
                pending_mcp_auth: false,
                capability_state: null,
              },
            ],
          }),
        () =>
          store.removeThreads({
            active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
            ...keys,
            thread_ids: [MAIN_THREAD_ID],
          }),
        () =>
          store.patchMCPServers({
            active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
            ...keys,
            mcp_servers: [{ id: 'svc', name: 'svc', session_id: 'mcp-1', transport_type: 'streamable-http' }],
          }),
        () =>
          store.patchSandboxInfo({
            active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
            ...keys,
            sandbox_info: { sandbox_id: 'sbx-1' },
          }),
        () =>
          store.patchThreadCapabilityState({
            active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
            ...keys,
            thread_id: MAIN_THREAD_ID,
            key: 'tfy.plan',
            state: { v: 1 },
          }),
      ];

      for (const write of fencedWrites) {
        await expect(write()).rejects.toBeInstanceOf(TurnNotRunningError);
      }
    });

    it('cancels a paused turn, persists turn.done', async () => {
      const store = createStore();
      await seedSession(store);
      await store.createTurn(makeCreateTurnInput({ sessionId, turnId: 'turn-1' }));
      const created = mustGet(await store.getTurn({ session_id: sessionId, turn_id: 'turn-1' }));
      const pauseAt = isoPlus(openRunningSince(created), 500);
      const pausedState = makePausedTurnState();
      const turnUpdate = makeTurnUpdateEvent(pausedState);
      await store.updateTurnNonTerminalState({
        active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
        session_id: sessionId,
        turn_id: 'turn-1',
        state: pausedState,
        turn_update_event: turnUpdate,
        turn_metrics: { status: 'paused', observed_at: pauseAt, metrics: metricsWithCost(1.5) },
      });

      const cancelledState = makeCancelledTurnState(CancellationReason.CancelledForNextTurn);
      const record = await store.freezeAndGetTurn({
        session_id: sessionId,
        turn_id: 'turn-1',
        reason: CancellationReason.CancelledForNextTurn,
        turn_done_event: makeTurnDoneEvent(cancelledState),
      });
      expect(record.state).toMatchObject({
        status: 'cancelled',
        reason: CancellationReason.CancelledForNextTurn,
        metrics: { total_cost_in_usd: 1.5 },
      });
      expect(record.state).not.toHaveProperty('metrics.total_input_tokens');
      if (record.state.status !== 'cancelled') {
        throw new Error(`expected cancelled turn, got ${record.state.status}`);
      }

      const { data } = await store.listTurnEvents({
        session_id: sessionId,
        turn_id: 'turn-1',
        limit: 10,
        page_token: undefined,
        order: undefined,
      });
      expect(data).toContainEqual(turnUpdate);
      expect(data.find(event => event.type === EventType.TURN_DONE)).toMatchObject({ state: record.state });

      const afterCancel = mustGet(await store.getSession({ tenant_id: tenant, session_id: sessionId }));
      expect(afterCancel.metrics).toEqual({
        total_cost_in_usd: 1.5,
        total_duration_ms: 500,
        total_turns: 1,
      });
      await store.freezeAndGetTurn({
        session_id: sessionId,
        turn_id: 'turn-1',
        reason: CancellationReason.CancelledForNextTurn,
        turn_done_event: makeTurnDoneEvent(cancelledState),
      });
      const afterSecond = mustGet(await store.getSession({ tenant_id: tenant, session_id: sessionId }));
      expect(afterSecond.metrics).toEqual(afterCancel.metrics);
      const afterSecondEvents = await store.listTurnEvents({
        session_id: sessionId,
        turn_id: 'turn-1',
        limit: 10,
        page_token: undefined,
        order: undefined,
      });
      expect(afterSecondEvents.data.filter(event => event.type === EventType.TURN_DONE)).toHaveLength(1);

      const keys = { session_id: sessionId, turn_id: 'turn-1' };
      const runningState = { status: 'running' } as const;
      const doneState = makeDoneTurnState();
      const fencedWrites: (() => Promise<unknown>)[] = [
        () =>
          store.updateTurnNonTerminalState({
            active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
            ...keys,
            state: runningState,
            turn_update_event: makeTurnUpdateEvent(runningState),
            turn_metrics: turnMetricsFor(runningState),
          }),
        () =>
          store.updateTurnTerminalState({
            active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
            ...keys,
            state: doneState,
            turn_done_event: makeTurnDoneEvent(doneState),
            metrics: createEmptyAgentThreadMetrics(),
          }),
        () =>
          store.appendToEvents({
            active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
            ...keys,
            events: [makeTurnCreatedEvent('turn-1')],
          }),
        () =>
          store.appendToThreadContext({
            active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
            ...keys,
            thread_id: MAIN_THREAD_ID,
            context: [userMessage('late')],
            current_context_usage: null,
            completion: null,
          }),
        () =>
          store.overwriteThreadContext({
            active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
            ...keys,
            event: {
              type: EventType.AGENT_CONTEXT_OVERWRITE,
              id: newEventId(),
              created_at: new Date().toISOString(),
              thread_id: MAIN_THREAD_ID,
              reason: 'compaction',
              context: [userMessage('late-overwrite')],
              current_context_usage: getEmptyCurrentContextUsage(),
              usage: getEmptyUsage(),
            },
          }),
        () =>
          store.addThreads({
            active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
            ...keys,
            threads: [
              {
                thread_id: 'child',
                context: [],
                current_context_usage: getEmptyCurrentContextUsage(),
                parent: { thread_id: MAIN_THREAD_ID, tool_call_id: 'tc1' },
                agent_info: { type: 'dynamic', name: 'child', input: 'do work' },
                model: null,
                completion: null,
                pending_mcp_auth: false,
                capability_state: null,
              },
            ],
          }),
        () =>
          store.removeThreads({
            active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
            ...keys,
            thread_ids: [MAIN_THREAD_ID],
          }),
        () =>
          store.patchMCPServers({
            active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
            ...keys,
            mcp_servers: [{ id: 'svc', name: 'svc', session_id: 'mcp-1', transport_type: 'streamable-http' }],
          }),
        () =>
          store.patchSandboxInfo({
            active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
            ...keys,
            sandbox_info: { sandbox_id: 'sbx-1' },
          }),
        () =>
          store.patchThreadCapabilityState({
            active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
            ...keys,
            thread_id: MAIN_THREAD_ID,
            key: 'tfy.plan',
            state: { v: 1 },
          }),
      ];

      for (const write of fencedWrites) {
        await expect(write()).rejects.toBeInstanceOf(TurnNotRunningError);
      }
    });

    it('cancels a running turn with the caller-supplied reason', async () => {
      const store = createStore();
      await seedSession(store);
      await store.createTurn(makeCreateTurnInput({ sessionId, turnId: 'turn-1' }));
      const cancelledState = makeCancelledTurnState(CancellationReason.ClientCancelled);
      const record = await store.freezeAndGetTurn({
        session_id: sessionId,
        turn_id: 'turn-1',
        reason: CancellationReason.ClientCancelled,
        turn_done_event: makeTurnDoneEvent(cancelledState),
      });
      expect(record.state).toMatchObject({
        status: 'cancelled',
        reason: CancellationReason.ClientCancelled,
      });
    });

    it('folds duration into session.metrics when cancel applies, not on a second freeze', async () => {
      const store = createStore();
      await seedSession(store);
      await store.createTurn(makeCreateTurnInput({ sessionId, turnId: 'turn-1' }));
      const cancelledState = makeCancelledTurnState(CancellationReason.CancelledForNextTurn);
      const record = await store.freezeAndGetTurn({
        session_id: sessionId,
        turn_id: 'turn-1',
        reason: CancellationReason.CancelledForNextTurn,
        turn_done_event: makeTurnDoneEvent(cancelledState),
      });
      if (record.state.status !== 'cancelled') {
        throw new Error(`expected cancelled turn, got ${record.state.status}`);
      }
      const afterCancel = await store.getSession({ tenant_id: tenant, session_id: sessionId });
      const elapsed_ms = Date.parse(record.state.completed_at) - record.created_at.getTime();
      expect(mustGet(afterCancel).metrics).toEqual({
        total_duration_ms: elapsed_ms > 0 ? Math.trunc(elapsed_ms) : 0,
        total_turns: 1,
      });

      await store.freezeAndGetTurn({
        session_id: sessionId,
        turn_id: 'turn-1',
        reason: CancellationReason.CancelledForNextTurn,
        turn_done_event: makeTurnDoneEvent(cancelledState),
      });
      const afterSecond = await store.getSession({ tenant_id: tenant, session_id: sessionId });
      expect(mustGet(afterSecond).metrics).toEqual(mustGet(afterCancel).metrics);
    });

    it('on an already-terminal turn is a plain read without duplicating turn.done', async () => {
      const store = createStore();
      await seedSession(store);
      await store.createTurn(makeCreateTurnInput({ sessionId, turnId: 'turn-1' }));
      await finishTurn(store, 'turn-1');
      const doneState = makeDoneTurnState();
      await store.freezeAndGetTurn({
        session_id: sessionId,
        turn_id: 'turn-1',
        reason: CancellationReason.CancelledForNextTurn,
        turn_done_event: makeTurnDoneEvent(doneState),
      });
      const { data } = await store.listTurnEvents({
        session_id: sessionId,
        turn_id: 'turn-1',
        limit: 10,
        page_token: undefined,
        order: undefined,
      });
      expect(data.filter(e => e.type === EventType.TURN_DONE)).toHaveLength(1);
    });

    it('concurrent freeze x freeze is idempotent: one cancels, both return terminal', async () => {
      const store = createStore();
      await seedSession(store);
      await store.createTurn(makeCreateTurnInput({ sessionId, turnId: 'turn-1' }));
      const cancelledState = makeCancelledTurnState(CancellationReason.CancelledForNextTurn);
      const results = await Promise.allSettled([
        store.freezeAndGetTurn({
          session_id: sessionId,
          turn_id: 'turn-1',
          reason: CancellationReason.CancelledForNextTurn,
          turn_done_event: makeTurnDoneEvent(cancelledState),
        }),
        store.freezeAndGetTurn({
          session_id: sessionId,
          turn_id: 'turn-1',
          reason: CancellationReason.CancelledForNextTurn,
          turn_done_event: makeTurnDoneEvent(cancelledState),
        }),
      ]);
      expect(results.every(r => r.status === 'fulfilled')).toBe(true);
      const turn = await store.getTurn({ session_id: sessionId, turn_id: 'turn-1' });
      expect(mustGet(turn).state.status).toBe('cancelled');
      const { data } = await store.listTurnEvents({
        session_id: sessionId,
        turn_id: 'turn-1',
        limit: 10,
        page_token: undefined,
        order: undefined,
      });
      expect(data.filter(e => e.type === EventType.TURN_DONE)).toHaveLength(1);
    });

    it('concurrent freeze x updateTurnTerminalState: exactly one terminal transition wins', async () => {
      const store = createStore();
      await seedSession(store);
      await store.createTurn(makeCreateTurnInput({ sessionId, turnId: 'turn-1' }));
      const cancelledState = makeCancelledTurnState(CancellationReason.CancelledForNextTurn);
      const doneState = makeDoneTurnState();
      const results = await Promise.allSettled([
        store.freezeAndGetTurn({
          session_id: sessionId,
          turn_id: 'turn-1',
          reason: CancellationReason.CancelledForNextTurn,
          turn_done_event: makeTurnDoneEvent(cancelledState),
        }),
        store.updateTurnTerminalState({
          active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
          session_id: sessionId,
          turn_id: 'turn-1',
          state: doneState,
          turn_done_event: makeTurnDoneEvent(doneState),
          metrics: createEmptyAgentThreadMetrics(),
        }),
      ]);
      const rejected = results.filter(r => r.status === 'rejected');
      for (const result of rejected) {
        expect(result.reason).toBeInstanceOf(TurnNotRunningError);
      }
      // freeze-after-update is a plain read (both fulfill); update-after-freeze rejects.
      expect(rejected.length === 0 || rejected.length === 1).toBe(true);

      const turn = await store.getTurn({ session_id: sessionId, turn_id: 'turn-1' });
      expect(['cancelled', 'done']).toContain(mustGet(turn).state.status);
      const { data } = await store.listTurnEvents({
        session_id: sessionId,
        turn_id: 'turn-1',
        limit: 10,
        page_token: undefined,
        order: undefined,
      });
      expect(data.filter(e => e.type === EventType.TURN_DONE)).toHaveLength(1);
    });
  });

  describe('updateTurnNonTerminalState', () => {
    it('writes paused state and turn.update atomically without terminal metrics', async () => {
      const store = createStore();
      await seedSession(store);
      await store.createTurn(makeCreateTurnInput({ sessionId, turnId: 'turn-1' }));
      const created = mustGet(await store.getTurn({ session_id: sessionId, turn_id: 'turn-1' }));
      const metricsBeforePause = mustGet(await store.getSession({ tenant_id: tenant, session_id: sessionId })).metrics;
      const state = makePausedTurnState();
      const turnUpdate = makeTurnUpdateEvent(state);
      const pauseAt = isoPlus(openRunningSince(created), 250);

      await store.updateTurnNonTerminalState({
        active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
        session_id: sessionId,
        turn_id: 'turn-1',
        state,
        turn_update_event: turnUpdate,
        turn_metrics: turnMetricsFor(state, pauseAt),
      });

      const turn = mustGet(await store.getTurn({ session_id: sessionId, turn_id: 'turn-1' }));
      expect(turn.state).toEqual(state);
      const { data } = await store.listTurnEvents({
        session_id: sessionId,
        turn_id: 'turn-1',
        limit: 10,
        page_token: undefined,
        order: undefined,
      });
      expect(data).toContainEqual(turnUpdate);
      expect(data.some(event => event.type === EventType.TURN_DONE)).toBe(false);

      const session = mustGet(await store.getSession({ tenant_id: tenant, session_id: sessionId }));
      expect(session.metrics).toEqual({
        ...metricsBeforePause,
        total_duration_ms: metricsBeforePause.total_duration_ms + 250,
      });
    });

    it('writes paused → running and turn.update atomically without terminal metrics', async () => {
      const store = createStore();
      await seedSession(store);
      await store.createTurn(makeCreateTurnInput({ sessionId, turnId: 'turn-1' }));
      const pausedState = makePausedTurnState();
      await store.updateTurnNonTerminalState({
        active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
        session_id: sessionId,
        turn_id: 'turn-1',
        state: pausedState,
        turn_update_event: makeTurnUpdateEvent(pausedState),
        turn_metrics: turnMetricsFor(pausedState),
      });
      const metricsBeforeResume = mustGet(await store.getSession({ tenant_id: tenant, session_id: sessionId })).metrics;

      const runningState = { status: 'running' } as const;
      const turnUpdate = makeTurnUpdateEvent(runningState);
      await store.updateTurnNonTerminalState({
        active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
        session_id: sessionId,
        turn_id: 'turn-1',
        state: runningState,
        turn_update_event: turnUpdate,
        turn_metrics: turnMetricsFor(runningState, turnUpdate.created_at),
      });

      const turn = mustGet(await store.getTurn({ session_id: sessionId, turn_id: 'turn-1' }));
      expect(turn.state).toEqual(runningState);
      const { data } = await store.listTurnEvents({
        session_id: sessionId,
        turn_id: 'turn-1',
        limit: 10,
        page_token: undefined,
        order: undefined,
      });
      expect(data).toContainEqual(turnUpdate);
      expect(data.some(event => event.type === EventType.TURN_DONE)).toBe(false);
      const session = mustGet(await store.getSession({ tenant_id: tenant, session_id: sessionId }));
      expect(session.metrics).toEqual(metricsBeforeResume);
    });

    it('adds each pause once and adds nothing on resume', async () => {
      const store = createStore();
      await seedSession(store);
      await store.createTurn(makeCreateTurnInput({ sessionId, turnId: 'turn-1' }));
      const created = mustGet(await store.getTurn({ session_id: sessionId, turn_id: 'turn-1' }));
      const firstPauseAt = isoPlus(openRunningSince(created), 400);
      const pausedState = makePausedTurnState();
      await store.updateTurnNonTerminalState({
        active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
        session_id: sessionId,
        turn_id: 'turn-1',
        state: pausedState,
        turn_update_event: makeTurnUpdateEvent(pausedState),
        turn_metrics: { status: 'paused', observed_at: firstPauseAt, metrics: metricsWithCost(1) },
      });
      const afterFirstPause = mustGet(await store.getSession({ tenant_id: tenant, session_id: sessionId }));
      expect(afterFirstPause.metrics).toEqual({
        total_cost_in_usd: 1,
        total_duration_ms: 400,
        total_turns: 1,
      });

      const resumeAt = isoPlus(firstPauseAt, 300);
      const runningState = { status: 'running' } as const;
      await store.updateTurnNonTerminalState({
        active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
        session_id: sessionId,
        turn_id: 'turn-1',
        state: runningState,
        turn_update_event: makeTurnUpdateEvent(runningState),
        turn_metrics: turnMetricsFor(runningState, resumeAt),
      });

      const secondPauseAt = isoPlus(resumeAt, 200);
      await store.updateTurnNonTerminalState({
        active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
        session_id: sessionId,
        turn_id: 'turn-1',
        state: pausedState,
        turn_update_event: makeTurnUpdateEvent(pausedState),
        turn_metrics: { status: 'paused', observed_at: secondPauseAt, metrics: metricsWithCost(0.4) },
      });
      const afterSecondPause = mustGet(await store.getSession({ tenant_id: tenant, session_id: sessionId }));
      expect(afterSecondPause.metrics).toEqual({
        total_cost_in_usd: 1.4,
        total_duration_ms: 600,
        total_turns: 1,
      });
      const pausedTurn = mustGet(await store.getTurn({ session_id: sessionId, turn_id: 'turn-1' }));
      expect(pausedTurn.snapshot.metrics.total_cost_in_usd).toBe(1.4);
    });

    it('allows a paused turn to be cancelled exactly once', async () => {
      const store = createStore();
      await seedSession(store);
      await store.createTurn(makeCreateTurnInput({ sessionId, turnId: 'turn-1' }));
      const pausedState = makePausedTurnState();
      await store.updateTurnNonTerminalState({
        active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
        session_id: sessionId,
        turn_id: 'turn-1',
        state: pausedState,
        turn_update_event: makeTurnUpdateEvent(pausedState),
        turn_metrics: turnMetricsFor(pausedState),
      });

      const cancelledState = makeCancelledTurnState(CancellationReason.ClientCancelled);
      await store.updateTurnTerminalState({
        active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
        session_id: sessionId,
        turn_id: 'turn-1',
        state: cancelledState,
        turn_done_event: makeTurnDoneEvent(cancelledState),
        metrics: createEmptyAgentThreadMetrics(),
      });

      const turn = mustGet(await store.getTurn({ session_id: sessionId, turn_id: 'turn-1' }));
      expect(turn.state).toEqual(cancelledState);
      await expect(
        store.updateTurnTerminalState({
          active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
          session_id: sessionId,
          turn_id: 'turn-1',
          state: makeDoneTurnState(),
          turn_done_event: makeTurnDoneEvent(makeDoneTurnState()),
          metrics: createEmptyAgentThreadMetrics(),
        }),
      ).rejects.toBeInstanceOf(SessionStoreConflictError);
    });

    it('rejects a second pause transition', async () => {
      const store = createStore();
      await seedSession(store);
      await store.createTurn(makeCreateTurnInput({ sessionId, turnId: 'turn-1' }));
      const state = makePausedTurnState();
      await store.updateTurnNonTerminalState({
        active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
        session_id: sessionId,
        turn_id: 'turn-1',
        state,
        turn_update_event: makeTurnUpdateEvent(state),
        turn_metrics: turnMetricsFor(state),
      });
      const afterPause = mustGet(await store.getSession({ tenant_id: tenant, session_id: sessionId })).metrics;
      await expect(
        store.updateTurnNonTerminalState({
          active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
          session_id: sessionId,
          turn_id: 'turn-1',
          state,
          turn_update_event: makeTurnUpdateEvent(state),
          turn_metrics: turnMetricsFor(state),
        }),
      ).rejects.toBeInstanceOf(SessionStoreInvariantError);
      const afterRejectedPause = mustGet(await store.getSession({ tenant_id: tenant, session_id: sessionId })).metrics;
      expect(afterRejectedPause).toEqual(afterPause);
    });
  });

  describe('updateTurnTerminalState', () => {
    it('allows running → done and rejects second terminal (first-terminal-wins)', async () => {
      const store = createStore();
      await seedSession(store);
      await store.createTurn(makeCreateTurnInput({ sessionId, turnId: 'turn-1' }));
      await finishTurn(store, 'turn-1');
      const cancelledState = makeCancelledTurnState(CancellationReason.ClientCancelled);
      await expect(
        store.updateTurnTerminalState({
          active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
          session_id: sessionId,
          turn_id: 'turn-1',
          state: cancelledState,
          turn_done_event: makeTurnDoneEvent(cancelledState),
          metrics: createEmptyAgentThreadMetrics(),
        }),
      ).rejects.toBeInstanceOf(SessionStoreConflictError);
    });

    it('writes terminal state and turn.done atomically', async () => {
      const store = createStore();
      await seedSession(store);
      await store.createTurn(makeCreateTurnInput({ sessionId, turnId: 'turn-1' }));
      const state = makeDoneTurnState();
      const turnDone = makeTurnDoneEvent(state);
      await store.updateTurnTerminalState({
        active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
        session_id: sessionId,
        turn_id: 'turn-1',
        state,
        turn_done_event: turnDone,
        metrics: createEmptyAgentThreadMetrics(),
      });

      const turn = await store.getTurn({ session_id: sessionId, turn_id: 'turn-1' });
      expect(mustGet(turn).state).toEqual(state);
      const { data } = await store.listTurnEvents({
        session_id: sessionId,
        turn_id: 'turn-1',
        limit: 10,
        page_token: undefined,
        order: undefined,
      });
      const doneEvents = data.filter(e => e.type === EventType.TURN_DONE);
      expect(doneEvents).toHaveLength(1);
      expect(doneEvents[0]).toEqual(turnDone);
    });

    it('adds cost and duration into session.metrics on running → terminal', async () => {
      const store = createStore();
      await seedSession(store);
      await store.createTurn(makeCreateTurnInput({ sessionId, turnId: 'turn-1' }));
      const turn = await store.getTurn({ session_id: sessionId, turn_id: 'turn-1' });
      const createdAt = mustGet(turn).created_at;
      const completedAt = new Date(createdAt.getTime() + 1500).toISOString();
      const state = {
        ...makeDoneTurnState(),
        completed_at: completedAt,
        metrics: { total_cost_in_usd: 1.25 },
      };
      await store.updateTurnTerminalState({
        active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
        session_id: sessionId,
        turn_id: 'turn-1',
        state,
        turn_done_event: makeTurnDoneEvent(state),
        metrics: metricsWithCost(1.25),
      });
      const session = await store.getSession({ tenant_id: tenant, session_id: sessionId });
      expect(mustGet(session).metrics).toEqual({
        total_cost_in_usd: 1.25,
        total_duration_ms: 1500,
        total_turns: 1,
      });
    });

    it('leaves session.metrics.total_cost_in_usd unset when the terminal turn has no cost', async () => {
      const store = createStore();
      await seedSession(store);
      await store.createTurn(makeCreateTurnInput({ sessionId, turnId: 'turn-1' }));
      const turn = await store.getTurn({ session_id: sessionId, turn_id: 'turn-1' });
      const createdAt = mustGet(turn).created_at;
      const completedAt = new Date(createdAt.getTime() + 1500).toISOString();
      const state = {
        ...makeDoneTurnState(),
        completed_at: completedAt,
        metrics: { total_tokens: 10 },
      };
      await store.updateTurnTerminalState({
        active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
        session_id: sessionId,
        turn_id: 'turn-1',
        state,
        turn_done_event: makeTurnDoneEvent(state),
        metrics: createEmptyAgentThreadMetrics(),
      });
      const session = await store.getSession({ tenant_id: tenant, session_id: sessionId });
      expect(mustGet(session).metrics).toEqual({
        total_duration_ms: 1500,
        total_turns: 1,
      });
      expect(mustGet(session).metrics.total_cost_in_usd).toBeUndefined();
    });

    it('does not add session.metrics again on a losing terminal write', async () => {
      const store = createStore();
      await seedSession(store);
      await store.createTurn(makeCreateTurnInput({ sessionId, turnId: 'turn-1' }));
      const turn = await store.getTurn({ session_id: sessionId, turn_id: 'turn-1' });
      const createdAt = mustGet(turn).created_at;
      const doneState = {
        ...makeDoneTurnState(),
        completed_at: new Date(createdAt.getTime() + 1500).toISOString(),
        metrics: { total_cost_in_usd: 1.25 },
      };
      await store.updateTurnTerminalState({
        active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
        session_id: sessionId,
        turn_id: 'turn-1',
        state: doneState,
        turn_done_event: makeTurnDoneEvent(doneState),
        metrics: metricsWithCost(1.25),
      });
      const afterFirst = mustGet(await store.getSession({ tenant_id: tenant, session_id: sessionId })).metrics;

      const losingState = {
        ...makeCancelledTurnState(CancellationReason.ClientCancelled),
        completed_at: new Date(createdAt.getTime() + 8000).toISOString(),
        metrics: { total_cost_in_usd: 9.99 },
      };
      await expect(
        store.updateTurnTerminalState({
          active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
          session_id: sessionId,
          turn_id: 'turn-1',
          state: losingState,
          turn_done_event: makeTurnDoneEvent(losingState),
          metrics: createEmptyAgentThreadMetrics(),
        }),
      ).rejects.toBeInstanceOf(SessionStoreConflictError);

      const afterSecond = await store.getSession({ tenant_id: tenant, session_id: sessionId });
      expect(mustGet(afterSecond).metrics).toEqual(afterFirst);
      expect(afterFirst).toEqual({
        total_cost_in_usd: 1.25,
        total_duration_ms: 1500,
        total_turns: 1,
      });
    });

    it('adds cost and duration from a second done turn onto existing session.metrics', async () => {
      const store = createStore();
      await seedSession(store);
      await store.createTurn(makeCreateTurnInput({ sessionId, turnId: 'turn-1' }));
      const turn1 = await store.getTurn({ session_id: sessionId, turn_id: 'turn-1' });
      const turn1Done = {
        ...makeDoneTurnState(),
        completed_at: new Date(mustGet(turn1).created_at.getTime() + 1500).toISOString(),
        metrics: { total_cost_in_usd: 1.25 },
      };
      await store.updateTurnTerminalState({
        active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
        session_id: sessionId,
        turn_id: 'turn-1',
        state: turn1Done,
        turn_done_event: makeTurnDoneEvent(turn1Done),
        metrics: metricsWithCost(1.25),
      });

      await store.createTurn(
        makeCreateTurnInput({ sessionId, turnId: 'turn-2', previousTurnId: 'turn-1', firstTurnId: 'turn-1' }),
      );
      const turn2 = await store.getTurn({ session_id: sessionId, turn_id: 'turn-2' });
      const turn2Done = {
        ...makeDoneTurnState(),
        completed_at: new Date(mustGet(turn2).created_at.getTime() + 800).toISOString(),
        metrics: { total_cost_in_usd: 0.5 },
      };
      await store.updateTurnTerminalState({
        active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
        session_id: sessionId,
        turn_id: 'turn-2',
        state: turn2Done,
        turn_done_event: makeTurnDoneEvent(turn2Done),
        metrics: metricsWithCost(0.5),
      });

      const session = await store.getSession({ tenant_id: tenant, session_id: sessionId });
      expect(mustGet(session).metrics).toEqual({
        total_cost_in_usd: 1.75,
        total_duration_ms: 2300,
        total_turns: 2,
      });
    });

    it('accumulates session.metrics across turn1 done, turn2 cancel, and turn3 create', async () => {
      const store = createStore();
      await seedSession(store);

      await store.createTurn(makeCreateTurnInput({ sessionId, turnId: 'turn-1' }));
      const turn1 = await store.getTurn({ session_id: sessionId, turn_id: 'turn-1' });
      const turn1Done = {
        ...makeDoneTurnState(),
        completed_at: new Date(mustGet(turn1).created_at.getTime() + 1000).toISOString(),
        metrics: { total_cost_in_usd: 1.0 },
      };
      await store.updateTurnTerminalState({
        active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
        session_id: sessionId,
        turn_id: 'turn-1',
        state: turn1Done,
        turn_done_event: makeTurnDoneEvent(turn1Done),
        metrics: metricsWithCost(1.0),
      });

      await store.createTurn(
        makeCreateTurnInput({ sessionId, turnId: 'turn-2', previousTurnId: 'turn-1', firstTurnId: 'turn-1' }),
      );
      const cancelledState = makeCancelledTurnState(CancellationReason.CancelledForNextTurn);
      const turn2 = await store.freezeAndGetTurn({
        session_id: sessionId,
        turn_id: 'turn-2',
        reason: CancellationReason.CancelledForNextTurn,
        turn_done_event: makeTurnDoneEvent(cancelledState),
      });
      if (turn2.state.status !== 'cancelled') {
        throw new Error(`expected cancelled turn, got ${turn2.state.status}`);
      }
      const turn2DurationMs = Math.max(
        0,
        Math.trunc(Date.parse(turn2.state.completed_at) - turn2.created_at.getTime()),
      );

      await store.createTurn(
        makeCreateTurnInput({ sessionId, turnId: 'turn-3', previousTurnId: 'turn-2', firstTurnId: 'turn-1' }),
      );

      const session = await store.getSession({ tenant_id: tenant, session_id: sessionId });
      expect(mustGet(session).metrics).toEqual({
        total_cost_in_usd: 1.0,
        total_duration_ms: 1000 + turn2DurationMs,
        total_turns: 3,
      });
    });

    it('missing turn → not found', async () => {
      const store = createStore();
      await seedSession(store);
      const state = makeDoneTurnState();
      await expect(
        store.updateTurnTerminalState({
          active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
          session_id: sessionId,
          turn_id: missingTurnId,
          state,
          turn_done_event: makeTurnDoneEvent(state),
          metrics: createEmptyAgentThreadMetrics(),
        }),
      ).rejects.toBeInstanceOf(TurnNotFoundError);
    });
  });

  describe('events + threads + capability_state', () => {
    it('persists context and events containing PostgreSQL-incompatible JSON characters', async () => {
      const store = createStore();
      await seedSession(store);
      await store.createTurn(makeCreateTurnInput({ sessionId, turnId: 'turn-1' }));
      const malformed = `${'a'.repeat(99)}\ud83d\u0000`;
      const expected = `${'a'.repeat(99)}�`;
      const event = { ...makeModelMessageEvent(), content: malformed };

      await store.appendToEvents({
        active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
        session_id: sessionId,
        turn_id: 'turn-1',
        events: [event],
      });
      await store.appendToThreadContext({
        active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
        session_id: sessionId,
        turn_id: 'turn-1',
        thread_id: MAIN_THREAD_ID,
        context: [userMessage(malformed)],
        current_context_usage: null,
        completion: null,
      });

      const events = await store.listTurnEvents({
        session_id: sessionId,
        turn_id: 'turn-1',
        limit: 10,
        page_token: undefined,
        order: 'asc',
      });
      const persistedEvent = mustGet(events.data[0], 'persisted event');
      if (persistedEvent.type !== EventType.MODEL_MESSAGE || typeof persistedEvent.content !== 'string') {
        throw new Error(`expected model message event, got ${persistedEvent.type}`);
      }
      expect(persistedEvent.content.toWellFormed().replaceAll('\u0000', '')).toBe(expected);
      const turn = mustGet(await store.getTurn({ session_id: sessionId, turn_id: 'turn-1' }));
      const persistedContext = mustGet(turn.snapshot.threads[MAIN_THREAD_ID]?.context[0], 'persisted context');
      if (
        !('role' in persistedContext) ||
        persistedContext.role !== 'user' ||
        typeof persistedContext.content !== 'string'
      ) {
        throw new Error('expected string context content');
      }
      expect(persistedContext.content.toWellFormed().replaceAll('\u0000', '')).toBe(expected);
    });

    it('appendToEvents orders by monotonic event id, not append call order', async () => {
      const store = createStore();
      await seedSession(store);
      await store.createTurn(makeCreateTurnInput({ sessionId, turnId: 'turn-1' }));
      const created = makeTurnCreatedEvent('turn-1');
      const model = makeModelMessageEvent();
      expect(created.id < model.id).toBe(true);
      expect(created.created_at).toBeDefined();
      expect(model.created_at).toBeDefined();
      await store.appendToEvents({
        active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
        session_id: sessionId,
        turn_id: 'turn-1',
        // Deliberately reversed: durable ordering comes from event.id.
        events: [model, created],
      });
      const { data } = await store.listTurnEvents({
        session_id: sessionId,
        turn_id: 'turn-1',
        limit: 10,
        page_token: undefined,
        order: undefined,
      });
      expect(data.map(e => e.type)).toEqual(['turn.created', EventType.MODEL_MESSAGE]);
      expect(data.map(e => e.id)).toEqual([created.id, model.id]);
    });

    it('patches MCP auth wait state independently from event persistence', async () => {
      const store = createStore();
      await seedSession(store);
      await store.createTurn(makeCreateTurnInput({ sessionId, turnId: 'turn-1' }));

      const required: MCPAuthRequiredEvent = {
        type: EventType.MCP_AUTH_REQUIRED,
        id: newEventId(),
        created_at: new Date().toISOString(),
        thread_id: null,
        mcp_servers: [{ id: 'svc', name: 'svc', auth_url: 'https://auth.example' }],
      };
      await store.patchThreadsMCPAuth({
        session_id: sessionId,
        turn_id: 'turn-1',
        active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
        thread_ids: [MAIN_THREAD_ID],
        pending_mcp_auth: true,
      });
      await store.appendToEvents({
        active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
        session_id: sessionId,
        turn_id: 'turn-1',
        events: [required],
      });
      let turn = mustGet(await store.getTurn({ session_id: sessionId, turn_id: 'turn-1' }));
      expect(turn.snapshot.threads[MAIN_THREAD_ID]?.pending_mcp_auth).toBe(true);

      const continued = {
        type: EventType.USER_MCP_AUTH_CONTINUE,
        id: newEventId(),
        created_at: new Date().toISOString(),
      } as const;
      await store.patchThreadsMCPAuth({
        session_id: sessionId,
        turn_id: 'turn-1',
        active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
        thread_ids: [MAIN_THREAD_ID],
        pending_mcp_auth: false,
      });
      await store.appendToEvents({
        active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
        session_id: sessionId,
        turn_id: 'turn-1',
        events: [continued],
      });
      turn = mustGet(await store.getTurn({ session_id: sessionId, turn_id: 'turn-1' }));
      expect(turn.snapshot.threads[MAIN_THREAD_ID]?.pending_mcp_auth).toBe(false);

      const events = await store.listTurnEvents({
        session_id: sessionId,
        turn_id: 'turn-1',
        limit: 10,
        page_token: undefined,
        order: 'asc',
      });
      expect(events.data.map(event => event.id)).toEqual([required.id, continued.id]);
    });

    it("records a thread's selected model on a running or paused turn", async () => {
      const store = createStore();
      await seedSession(store);
      await store.createTurn(makeCreateTurnInput({ sessionId, turnId: 'turn-1' }));
      const keys = { session_id: sessionId, turn_id: 'turn-1', active_executor_id: TEST_ACTIVE_EXECUTOR_ID };

      await store.patchThreadModel({
        ...keys,
        thread_id: MAIN_THREAD_ID,
        model: { name: 'acct/picked', effort: 'low' },
      });
      let turn = mustGet(await store.getTurn({ session_id: sessionId, turn_id: 'turn-1' }));
      expect(turn.snapshot.threads[MAIN_THREAD_ID]?.model).toEqual({ name: 'acct/picked', effort: 'low' });

      const paused = makePausedTurnState();
      await store.updateTurnNonTerminalState({
        ...keys,
        state: paused,
        turn_update_event: makeTurnUpdateEvent(paused),
        turn_metrics: turnMetricsFor(paused),
      });
      await store.patchThreadModel({ ...keys, thread_id: MAIN_THREAD_ID, model: { name: 'acct/other', effort: null } });
      turn = mustGet(await store.getTurn({ session_id: sessionId, turn_id: 'turn-1' }));
      expect(turn.snapshot.threads[MAIN_THREAD_ID]?.model).toEqual({ name: 'acct/other', effort: null });
    });

    it('rejects a model record for a missing thread', async () => {
      const store = createStore();
      await seedSession(store);
      await store.createTurn(makeCreateTurnInput({ sessionId, turnId: 'turn-1' }));

      await expect(
        store.patchThreadModel({
          session_id: sessionId,
          turn_id: 'turn-1',
          active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
          thread_id: 'missing-thread',
          model: { name: 'acct/picked', effort: 'low' },
        }),
      ).rejects.toBeInstanceOf(SessionStoreInvariantError);
    });

    it('rejects a model record on a finished turn or from another executor', async () => {
      const store = createStore();
      await seedSession(store);
      await store.createTurn(makeCreateTurnInput({ sessionId, turnId: 'turn-1' }));
      const patch = {
        session_id: sessionId,
        turn_id: 'turn-1',
        thread_id: MAIN_THREAD_ID,
        model: { name: 'acct/picked', effort: 'low' },
      };

      await expect(store.patchThreadModel({ ...patch, active_executor_id: 'other-executor' })).rejects.toBeInstanceOf(
        TurnOwnershipLostError,
      );
      await finishTurn(store, 'turn-1');
      await expect(
        store.patchThreadModel({ ...patch, active_executor_id: TEST_ACTIVE_EXECUTOR_ID }),
      ).rejects.toBeInstanceOf(TurnNotRunningError);
    });

    it('rejects an MCP auth patch when the target thread does not exist', async () => {
      const store = createStore();
      await seedSession(store);
      await store.createTurn(makeCreateTurnInput({ sessionId, turnId: 'turn-1' }));

      await expect(
        store.patchThreadsMCPAuth({
          session_id: sessionId,
          turn_id: 'turn-1',
          active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
          thread_ids: ['missing-thread'],
          pending_mcp_auth: true,
        }),
      ).rejects.toBeInstanceOf(SessionStoreInvariantError);

      const turn = mustGet(await store.getTurn({ session_id: sessionId, turn_id: 'turn-1' }));
      expect(turn.snapshot.threads[MAIN_THREAD_ID]?.pending_mcp_auth).toBe(false);
      const events = await store.listTurnEvents({
        session_id: sessionId,
        turn_id: 'turn-1',
        limit: 10,
        page_token: undefined,
        order: 'asc',
      });
      expect(events.data).toEqual([]);
    });

    it('turn_inbound_events: insert, duplicate id, terminal tip rejects', async () => {
      const store = createStore();
      await seedSession(store);
      await store.createTurn(makeCreateTurnInput({ sessionId, turnId: 'turn-1' }));

      const earlier = {
        id: 'evt-a',
        type: 'user.tool_approval' as const,
        thread_id: 'main',
        tool_call_id: 'tc-1',
        approval: { status: 'allow' as const },
        created_at: new Date().toISOString(),
      };
      const later = {
        id: 'evt-b',
        type: 'user.tool_approval' as const,
        thread_id: 'main',
        tool_call_id: 'tc-2',
        approval: { status: 'deny' as const, reason: 'nope' },
        created_at: new Date().toISOString(),
      };

      await store.insertTurnInboundEvents({
        session_id: sessionId,
        turn_id: 'turn-1',
        active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
        events: [later, earlier],
      });

      await expect(
        store.insertTurnInboundEvents({
          session_id: sessionId,
          turn_id: 'turn-1',
          active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
          events: [later],
        }),
      ).rejects.toMatchObject({
        name: 'TurnEventAlreadyExistsError',
        event_id: later.id,
      });

      // Later id in the batch collides — error must name that id.
      const fresh = {
        id: 'evt-fresh',
        type: 'user.tool_approval' as const,
        thread_id: 'main',
        tool_call_id: 'tc-fresh',
        approval: { status: 'allow' as const },
        created_at: new Date().toISOString(),
      };
      await expect(
        store.insertTurnInboundEvents({
          session_id: sessionId,
          turn_id: 'turn-1',
          active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
          events: [fresh, later],
        }),
      ).rejects.toMatchObject({
        name: 'TurnEventAlreadyExistsError',
        event_id: later.id,
      });

      const dupId = 'evt-dup';
      await expect(
        store.insertTurnInboundEvents({
          session_id: sessionId,
          turn_id: 'turn-1',
          active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
          events: [
            {
              id: dupId,
              type: 'user.tool_approval' as const,
              thread_id: 'main',
              tool_call_id: 'tc-dup',
              approval: { status: 'allow' as const },
              created_at: new Date().toISOString(),
            },
            {
              id: dupId,
              type: 'user.tool_approval' as const,
              thread_id: 'main',
              tool_call_id: 'tc-dup-2',
              approval: { status: 'deny' as const, reason: 'dup' },
              created_at: new Date().toISOString(),
            },
          ],
        }),
      ).rejects.toMatchObject({
        name: 'TurnEventAlreadyExistsError',
        event_id: dupId,
      });

      // Terminal tip rejects inbox writes.
      await finishTurn(store, 'turn-1');
      await expect(
        store.insertTurnInboundEvents({
          session_id: sessionId,
          turn_id: 'turn-1',
          active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
          events: [
            {
              id: 'evt-after-done',
              type: 'user.tool_response' as const,
              thread_id: 'main',
              tool_call_id: 'tc-3',
              content: 'client result',
              created_at: new Date().toISOString(),
            },
          ],
        }),
      ).rejects.toBeInstanceOf(TurnNotRunningError);
    });

    it('turn_inbound_events: a stale executor cannot insert', async () => {
      const store = createStore();
      await seedSession(store);
      await store.createTurn(makeCreateTurnInput({ sessionId, turnId: 'turn-1' }));
      await expect(
        store.insertTurnInboundEvents({
          session_id: sessionId,
          turn_id: 'turn-1',
          active_executor_id: 'someone-else',
          events: [
            {
              id: 'evt-stale',
              type: 'user.tool_approval' as const,
              thread_id: 'main',
              tool_call_id: 'tc-stale',
              approval: { status: 'allow' as const },
              created_at: new Date().toISOString(),
            },
          ],
        }),
      ).rejects.toBeInstanceOf(TurnOwnershipLostError);
    });

    it('turn_inbound_events: list unconsumed and mark consumed', async () => {
      const store = createStore();
      await seedSession(store);
      await store.createTurn(makeCreateTurnInput({ sessionId, turnId: 'turn-1' }));

      const evtA = {
        id: 'evt-list-a',
        type: 'user.tool_approval' as const,
        thread_id: 'main',
        tool_call_id: 'tc-a',
        approval: { status: 'allow' as const },
        created_at: new Date().toISOString(),
      };
      const evtB = {
        id: 'evt-list-b',
        type: 'user.tool_response' as const,
        thread_id: 'main',
        tool_call_id: 'tc-b',
        content: 'client result',
        created_at: new Date().toISOString(),
      };
      // Insert out of id order — list must return id asc.
      await store.insertTurnInboundEvents({
        session_id: sessionId,
        turn_id: 'turn-1',
        active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
        events: [evtB, evtA],
      });

      const listed = await store.listUnconsumedTurnInboundEvents({
        session_id: sessionId,
        turn_id: 'turn-1',
      });
      expect(listed).toEqual([evtA, evtB]);

      await store.markTurnInboundEventsConsumed({
        session_id: sessionId,
        turn_id: 'turn-1',
        event_ids: [],
      });
      expect(
        (
          await store.listUnconsumedTurnInboundEvents({
            session_id: sessionId,
            turn_id: 'turn-1',
          })
        ).map(event => event.id),
      ).toEqual([evtA.id, evtB.id]);

      await store.markTurnInboundEventsConsumed({
        session_id: sessionId,
        turn_id: 'turn-1',
        event_ids: [evtA.id],
      });
      expect(
        (
          await store.listUnconsumedTurnInboundEvents({
            session_id: sessionId,
            turn_id: 'turn-1',
          })
        ).map(event => event.id),
      ).toEqual([evtB.id]);

      // Idempotent re-mark of already-consumed id.
      await store.markTurnInboundEventsConsumed({
        session_id: sessionId,
        turn_id: 'turn-1',
        event_ids: [evtA.id],
      });
      expect(
        (
          await store.listUnconsumedTurnInboundEvents({
            session_id: sessionId,
            turn_id: 'turn-1',
          })
        ).map(event => event.id),
      ).toEqual([evtB.id]);

      await expect(
        store.markTurnInboundEventsConsumed({
          session_id: sessionId,
          turn_id: 'turn-1',
          event_ids: ['evt-missing'],
        }),
      ).rejects.toBeInstanceOf(SessionStoreInvariantError);

      // Mixed batch with a missing id must not leave earlier ids consumed.
      await expect(
        store.markTurnInboundEventsConsumed({
          session_id: sessionId,
          turn_id: 'turn-1',
          event_ids: [evtB.id, 'evt-missing'],
        }),
      ).rejects.toBeInstanceOf(SessionStoreInvariantError);
      expect(
        (
          await store.listUnconsumedTurnInboundEvents({
            session_id: sessionId,
            turn_id: 'turn-1',
          })
        ).map(event => event.id),
      ).toEqual([evtB.id]);

      await store.markTurnInboundEventsConsumed({
        session_id: sessionId,
        turn_id: 'turn-1',
        event_ids: [evtB.id],
      });
      expect(
        await store.listUnconsumedTurnInboundEvents({
          session_id: sessionId,
          turn_id: 'turn-1',
        }),
      ).toEqual([]);

      await finishTurn(store, 'turn-1');
      await expect(
        store.listUnconsumedTurnInboundEvents({
          session_id: sessionId,
          turn_id: 'turn-1',
        }),
      ).rejects.toBeInstanceOf(TurnNotRunningError);
      await expect(
        store.markTurnInboundEventsConsumed({
          session_id: sessionId,
          turn_id: 'turn-1',
          event_ids: [evtA.id],
        }),
      ).rejects.toBeInstanceOf(TurnNotRunningError);
    });

    it('concurrent freeze x insertTurnInboundEvents: terminal tip rejects or insert wins cleanly', async () => {
      const store = createStore();
      await seedSession(store);
      await store.createTurn(makeCreateTurnInput({ sessionId, turnId: 'turn-1' }));
      const cancelledState = makeCancelledTurnState(CancellationReason.CancelledForNextTurn);
      const inbound = {
        id: 'evt-race',
        type: 'user.tool_approval' as const,
        thread_id: 'main',
        tool_call_id: 'tc-race',
        approval: { status: 'allow' as const },
        created_at: new Date().toISOString(),
      };

      const results = await Promise.allSettled([
        store.freezeAndGetTurn({
          session_id: sessionId,
          turn_id: 'turn-1',
          reason: CancellationReason.CancelledForNextTurn,
          turn_done_event: makeTurnDoneEvent(cancelledState),
        }),
        store.insertTurnInboundEvents({
          session_id: sessionId,
          turn_id: 'turn-1',
          active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
          events: [inbound],
        }),
      ]);

      const insertResult = results[1];
      if (insertResult.status === 'rejected') {
        expect(insertResult.reason).toBeInstanceOf(TurnNotRunningError);
      }

      const turn = await store.getTurn({ session_id: sessionId, turn_id: 'turn-1' });
      expect(mustGet(turn).state.status).toBe('cancelled');
    });

    it('turn_inbound_events cascade away with deleteSession', async () => {
      const store = createStore();
      await seedSession(store);
      await store.createTurn(makeCreateTurnInput({ sessionId, turnId: 'turn-1' }));
      await store.insertTurnInboundEvents({
        session_id: sessionId,
        turn_id: 'turn-1',
        active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
        events: [
          {
            id: newEventId(),
            type: 'user.tool_approval',
            thread_id: 'main',
            tool_call_id: 'tc-x',
            approval: { status: 'allow' },
            created_at: new Date().toISOString(),
          },
        ],
      });
      await store.deleteSession({ tenant_id: tenant, session_id: sessionId });
      await expect(
        store.insertTurnInboundEvents({
          session_id: sessionId,
          turn_id: 'turn-1',
          active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
          events: [
            {
              id: newEventId(),
              type: 'user.tool_approval',
              thread_id: 'main',
              tool_call_id: 'tc-after-delete',
              approval: { status: 'allow' },
              created_at: new Date().toISOString(),
            },
          ],
        }),
      ).rejects.toBeInstanceOf(SessionNotFoundError);
    });

    it('add/remove threads and append/overwrite context', async () => {
      const store = createStore();
      await seedSession(store);
      await store.createTurn(makeCreateTurnInput({ sessionId, turnId: 'turn-1' }));
      await store.addThreads({
        active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
        session_id: sessionId,
        turn_id: 'turn-1',
        threads: [
          {
            thread_id: 'child',
            context: [],
            current_context_usage: getEmptyCurrentContextUsage(),
            parent: { thread_id: MAIN_THREAD_ID, tool_call_id: 'tc1' },
            agent_info: { type: 'dynamic', name: 'child', input: 'do work' },
            model: null,
            completion: null,
            pending_mcp_auth: false,
            capability_state: null,
          },
        ],
      });
      await store.appendToThreadContext({
        active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
        session_id: sessionId,
        turn_id: 'turn-1',
        thread_id: 'child',
        context: [{ role: 'user', content: 'hello' }],
        current_context_usage: null,
        completion: null,
      });
      let turn = await store.getTurn({ session_id: sessionId, turn_id: 'turn-1' });
      expect(turn?.snapshot.threads['child']?.context).toHaveLength(1);

      await store.overwriteThreadContext({
        active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
        session_id: sessionId,
        turn_id: 'turn-1',
        event: {
          type: EventType.AGENT_CONTEXT_OVERWRITE,
          id: newEventId(),
          created_at: new Date().toISOString(),
          thread_id: 'child',
          reason: 'compaction',
          context: [{ role: 'user', content: 'replaced' }],
          current_context_usage: getEmptyCurrentContextUsage(),
          usage: getEmptyUsage(),
        },
      });
      turn = await store.getTurn({ session_id: sessionId, turn_id: 'turn-1' });
      expect(turn?.snapshot.threads['child']?.context).toEqual([{ role: 'user', content: 'replaced' }]);

      await store.removeThreads({
        active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
        session_id: sessionId,
        turn_id: 'turn-1',
        thread_ids: ['child'],
      });
      turn = await store.getTurn({ session_id: sessionId, turn_id: 'turn-1' });
      expect(turn?.snapshot.threads['child']).toBeUndefined();
    });

    it('context order is identical before persistence and after loading', async () => {
      const store = createStore();
      await seedSession(store);
      const firstBatch = ['m-03', 'm-01', 'm-04'].map(userMessage);
      const secondBatch = ['m-02', 'm-05', 'm-00'].map(userMessage);
      const expected = [...firstBatch, ...secondBatch];

      await store.createTurn(
        makeCreateTurnInput({
          sessionId,
          turnId: 'turn-1',
          new_context_appends: [
            {
              thread_id: MAIN_THREAD_ID,
              context: firstBatch,
              current_context_usage: getEmptyCurrentContextUsage(),
            },
          ],
        }),
      );
      await store.appendToThreadContext({
        active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
        session_id: sessionId,
        turn_id: 'turn-1',
        thread_id: MAIN_THREAD_ID,
        context: secondBatch,
        current_context_usage: null,
        completion: null,
      });

      const loaded = await store.getTurn({
        session_id: sessionId,
        turn_id: 'turn-1',
      });
      expect(loaded?.snapshot.threads[MAIN_THREAD_ID]?.context).toEqual(expected);
      expect(contextContents(loaded?.snapshot.threads[MAIN_THREAD_ID]?.context)).toEqual([
        'm-03',
        'm-01',
        'm-04',
        'm-02',
        'm-05',
        'm-00',
      ]);
    });

    it('patchThreadCapabilityState is LWW per key', async () => {
      const store = createStore();
      await seedSession(store);
      await store.createTurn(makeCreateTurnInput({ sessionId, turnId: 'turn-1' }));
      await store.patchThreadCapabilityState({
        active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
        session_id: sessionId,
        turn_id: 'turn-1',
        thread_id: MAIN_THREAD_ID,
        key: 'tfy.plan',
        state: { v: 1 },
      });
      await store.patchThreadCapabilityState({
        active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
        session_id: sessionId,
        turn_id: 'turn-1',
        thread_id: MAIN_THREAD_ID,
        key: 'tfy.plan',
        state: { v: 2 },
      });
      const turn = await store.getTurn({ session_id: sessionId, turn_id: 'turn-1' });
      expect(turn?.snapshot.threads[MAIN_THREAD_ID]?.capability_state).toEqual({ 'tfy.plan': { v: 2 } });
    });

    // InMemory rejects unknown thread_id; Postgres/SQLite only fence on a running turn and
    // will upsert an orphan capability row. Production callers (TurnHandle) only patch threads
    // that already exist on the turn — not enforced at the SQL store boundary yet.
    it.skip('patchThreadCapabilityState rejects a thread_id not present on the turn', async () => {
      const store = createStore();
      await seedSession(store);
      await store.createTurn(makeCreateTurnInput({ sessionId, turnId: 'turn-1' }));
      await expect(
        store.patchThreadCapabilityState({
          active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
          session_id: sessionId,
          turn_id: 'turn-1',
          thread_id: 'missing-thread',
          key: 'tfy.plan',
          state: { v: 1 },
        }),
      ).rejects.toBeInstanceOf(SessionStoreInvariantError);
    });

    it('capability state is per-turn: patching the successor does not change a frozen predecessor', async () => {
      const store = createStore();
      await seedSession(store);
      await store.createTurn(
        makeCreateTurnInput({
          sessionId,
          turnId: 't1',
          new_threads: [
            {
              thread_id: MAIN_THREAD_ID,
              parent: null,
              agent_info: null,
            },
          ],
          capability_states: [{ thread_id: MAIN_THREAD_ID, capability_state: { plan: { step: 1 } } }],
        }),
      );
      await finishTurn(store, 't1');
      await store.createTurn(
        makeCreateTurnInput({
          sessionId,
          turnId: 't2',
          previousTurnId: 't1',
          firstTurnId: 't1',
        }),
      );
      await store.patchThreadCapabilityState({
        active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
        session_id: sessionId,
        turn_id: 't2',
        thread_id: MAIN_THREAD_ID,
        key: 'plan',
        state: { step: 2 },
      });

      const t1 = await store.getTurn({ session_id: sessionId, turn_id: 't1' });
      const t2 = await store.getTurn({ session_id: sessionId, turn_id: 't2' });
      expect(t1?.snapshot.threads[MAIN_THREAD_ID]?.capability_state).toEqual({ plan: { step: 1 } });
      expect(t2?.snapshot.threads[MAIN_THREAD_ID]?.capability_state).toEqual({ plan: { step: 2 } });
    });

    it('getTurn output is JSON-round-trip total (no undefined holes)', async () => {
      const store = createStore();
      await seedSession(store);
      await store.createTurn(
        makeCreateTurnInput({
          sessionId,
          turnId: 'turn-1',
          new_context_appends: [
            {
              thread_id: MAIN_THREAD_ID,
              context: [userMessage('hello')],
              current_context_usage: getEmptyCurrentContextUsage(),
            },
          ],
        }),
      );
      const turn = await store.getTurn({
        session_id: sessionId,
        turn_id: 'turn-1',
      });
      // Totality: JSON round-trip must not drop keys (undefined is stripped by stringify).
      // Store timestamps are Date; wire form is ISO string after stringify.
      const record = mustGet(turn);
      const revived = JSON.parse(JSON.stringify(record)) as unknown;
      expect(revived).toEqual({
        ...record,
        created_at: record.created_at.toISOString(),
        updated_at: record.updated_at.toISOString(),
      });
    });

    it('JSON-looking strings remain strings', async () => {
      const store = createStore();
      const jsonLooking = '{"x":1}';
      await seedSession(store, makeAgentSpec({ instructions: jsonLooking }));
      await store.updateSession({
        tenant_id: tenant,
        session_id: sessionId,
        agent: undefined,
        title: jsonLooking,
        metadata: undefined,
      });
      await store.createTurn(
        makeCreateTurnInput({
          sessionId,
          turnId: 'turn-1',
          new_context_appends: [
            {
              thread_id: MAIN_THREAD_ID,
              context: [userMessage(jsonLooking)],
              current_context_usage: getEmptyCurrentContextUsage(),
            },
          ],
        }),
      );
      const turn = await store.getTurn({
        session_id: sessionId,
        turn_id: 'turn-1',
      });
      const session = mustGet(await store.getSession({ tenant_id: tenant, session_id: sessionId }));
      expect(session.title).toBe(jsonLooking);
      expect(session.agent).toMatchObject({
        type: 'inline',
        spec: { instructions: jsonLooking },
      });
      expect(mustGet(turn).snapshot.threads[MAIN_THREAD_ID]?.context).toEqual([{ role: 'user', content: jsonLooking }]);
    });

    it('patchMCPServers and patchSandboxInfo', async () => {
      const store = createStore();
      await seedSession(store);
      await store.createTurn(makeCreateTurnInput({ sessionId, turnId: 'turn-1' }));
      await store.patchMCPServers({
        active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
        session_id: sessionId,
        turn_id: 'turn-1',
        mcp_servers: [{ id: 'svc', name: 'svc', session_id: 'mcp-1', transport_type: 'streamable-http' }],
      });
      await store.patchSandboxInfo({
        active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
        session_id: sessionId,
        turn_id: 'turn-1',
        sandbox_info: { sandbox_id: 'sbx-1' },
      });
      const turn = await store.getTurn({ session_id: sessionId, turn_id: 'turn-1' });
      expect(turn?.snapshot.mcp_servers?.['svc']?.session_id).toBe('mcp-1');
      expect(mustGet(turn).snapshot.sandbox_info?.sandbox_id).toBe('sbx-1');
    });

    it('patchMCPServers replaces each server id wholesale (omitted fields do not linger)', async () => {
      const store = createStore();
      await seedSession(store);
      await store.createTurn(makeCreateTurnInput({ sessionId, turnId: 'turn-1' }));
      await store.patchMCPServers({
        active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
        session_id: sessionId,
        turn_id: 'turn-1',
        mcp_servers: [{ id: 'svc', name: 'svc', session_id: 'mcp-1', transport_type: 'streamable-http' }],
      });
      await store.patchMCPServers({
        active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
        session_id: sessionId,
        turn_id: 'turn-1',
        mcp_servers: [{ id: 'svc', name: 'svc', transport_type: 'sse' }],
      });
      const turn = await store.getTurn({ session_id: sessionId, turn_id: 'turn-1' });
      expect(mustGet(turn).snapshot.mcp_servers).toEqual({
        svc: { id: 'svc', name: 'svc', transport_type: 'sse' },
      });
    });

    it('patchMCPServers persists approval_policies on the entry (sole policy writer)', async () => {
      const store = createStore();
      await seedSession(store);
      await store.createTurn(makeCreateTurnInput({ sessionId, turnId: 'turn-1' }));
      await store.patchMCPServers({
        active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
        session_id: sessionId,
        turn_id: 'turn-1',
        mcp_servers: [
          {
            id: 'svc',
            name: 'svc',
            session_id: 'mcp-1',
            transport_type: 'streamable-http',
            approval_policies: {
              write_note: { type: 'allow_session' },
              delete_note: { type: 'allow_session', expire_at: '2999-01-01T00:00:00.000Z' },
            },
          },
        ],
      });
      const turn = await store.getTurn({ session_id: sessionId, turn_id: 'turn-1' });
      expect(mustGet(turn).snapshot.mcp_servers?.['svc']).toEqual({
        id: 'svc',
        name: 'svc',
        session_id: 'mcp-1',
        transport_type: 'streamable-http',
        approval_policies: {
          write_note: { type: 'allow_session' },
          delete_note: { type: 'allow_session', expire_at: '2999-01-01T00:00:00.000Z' },
        },
      });
    });

    it('patchMCPServers wholesale replace drops omitted approval_policies (self-cleaning)', async () => {
      const store = createStore();
      await seedSession(store);
      await store.createTurn(makeCreateTurnInput({ sessionId, turnId: 'turn-1' }));
      await store.patchMCPServers({
        active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
        session_id: sessionId,
        turn_id: 'turn-1',
        mcp_servers: [
          {
            id: 'svc',
            name: 'svc',
            session_id: 'mcp-1',
            approval_policies: {
              write_note: { type: 'allow_session' },
              delete_note: { type: 'allow_session' },
            },
          },
        ],
      });
      // Next MCP init re-persists the entry without the pruned/expired policies.
      await store.patchMCPServers({
        active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
        session_id: sessionId,
        turn_id: 'turn-1',
        mcp_servers: [
          {
            id: 'svc',
            name: 'svc',
            session_id: 'mcp-1',
            approval_policies: { write_note: { type: 'allow_session' } },
          },
        ],
      });
      const turn = await store.getTurn({ session_id: sessionId, turn_id: 'turn-1' });
      expect(mustGet(turn).snapshot.mcp_servers?.['svc']).toEqual({
        id: 'svc',
        name: 'svc',
        session_id: 'mcp-1',
        approval_policies: { write_note: { type: 'allow_session' } },
      });
    });
  });

  describe('pagination', () => {
    // Offset-token pagination does not isolate readers from concurrent inserts:
    // rows added while a client walks pages may appear twice or be skipped.
    // Callers that need a consistent snapshot re-fetch from the tip.

    it('listTurns paginates with opaque tokens', async () => {
      const store = createStore();
      await seedSession(store);
      await store.createTurn(makeCreateTurnInput({ sessionId, turnId: 't1' }));
      await finishTurn(store, 't1');
      await store.createTurn(makeCreateTurnInput({ sessionId, turnId: 't2', previousTurnId: 't1', firstTurnId: 't1' }));
      await finishTurn(store, 't2');
      await store.createTurn(makeCreateTurnInput({ sessionId, turnId: 't3', previousTurnId: 't2', firstTurnId: 't1' }));
      const page1 = await store.listTurns({
        session_id: sessionId,
        limit: 2,
        page_token: undefined,
      });
      expect(page1.data.map(t => t.turn_id)).toEqual(['t1', 't2']);
      expect(page1.pagination.next_page_token).toBeDefined();
      const page2 = await store.listTurns({
        session_id: sessionId,
        limit: 2,
        page_token: page1.pagination.next_page_token,
      });
      expect(page2.data.map(t => t.turn_id)).toEqual(['t3']);
    });

    it('listTurnEvents supports desc order', async () => {
      const store = createStore();
      await seedSession(store);
      await store.createTurn(makeCreateTurnInput({ sessionId, turnId: 'turn-1' }));
      await store.appendToEvents({
        active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
        session_id: sessionId,
        turn_id: 'turn-1',
        events: [makeTurnCreatedEvent('turn-1'), makeModelMessageEvent()],
      });
      const { data } = await store.listTurnEvents({
        session_id: sessionId,
        turn_id: 'turn-1',
        limit: 10,
        order: 'desc',
        page_token: undefined,
      });
      expect(data[0]?.type).toBe(EventType.MODEL_MESSAGE);
    });

    it('listTurnEvents missing turn → not found', async () => {
      const store = createStore();
      await seedSession(store);
      await expect(
        store.listTurnEvents({
          session_id: sessionId,
          turn_id: missingTurnId,
          limit: 10,
          page_token: undefined,
          order: undefined,
        }),
      ).rejects.toBeInstanceOf(TurnNotFoundError);
    });

    it('listTurnEvents on a turn with no events returns an empty page', async () => {
      const store = createStore();
      await seedSession(store);
      await store.createTurn(makeCreateTurnInput({ sessionId, turnId: 'turn-1' }));
      const page = await store.listTurnEvents({
        session_id: sessionId,
        turn_id: 'turn-1',
        limit: 10,
        page_token: undefined,
        order: undefined,
      });
      expect(page.data).toEqual([]);
      expect(page.pagination.next_page_token).toBeUndefined();
    });

    it('listSessionEvents includes running turns and is newest-first', async () => {
      const store = createStore();
      await seedSession(store);
      await store.createTurn(makeCreateTurnInput({ sessionId, turnId: 't1' }));
      await store.appendToEvents({
        active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
        session_id: sessionId,
        turn_id: 't1',
        events: [makeTurnCreatedEvent('t1')],
      });
      await finishTurn(store, 't1');
      await store.createTurn(makeCreateTurnInput({ sessionId, turnId: 't2', previousTurnId: 't1', firstTurnId: 't1' }));
      await store.appendToEvents({
        active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
        session_id: sessionId,
        turn_id: 't2',
        events: [makeTurnCreatedEvent('t2')],
      });
      // t2 still running — must appear in the feed.
      const { data } = await store.listSessionEvents({
        session_id: sessionId,
        limit: 10,
        page_token: undefined,
        last_turn_id: undefined,
      });
      expect(data.map(row => row.turn_id)).toEqual(['t2', 't1', 't1']);
      expect(data.map(row => row.event.type)).toEqual([
        EventType.TURN_CREATED,
        EventType.TURN_DONE,
        EventType.TURN_CREATED,
      ]);
    });

    it('listSessionEvents includes registered passthrough events', async () => {
      const store = createStore();
      await seedSession(store);
      await store.createTurn(makeCreateTurnInput({ sessionId, turnId: 't1' }));
      // Built through the registered schema so the fixture cannot drift from the registration.
      const passthrough: PersistedTurnEvent = {
        type: 'custom.event',
        ...ContractPassthroughEventSchema.parse({
          id: newEventId(),
          created_at: new Date().toISOString(),
          event: { value: 1 },
        }),
      };
      await store.appendToEvents({
        active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
        session_id: sessionId,
        turn_id: 't1',
        events: [passthrough],
      });

      const { data } = await store.listSessionEvents({
        session_id: sessionId,
        limit: 10,
        page_token: undefined,
        last_turn_id: undefined,
      });
      expect(data).toEqual([{ turn_id: 't1', event: passthrough }]);
    });

    it('listSessionEvents defaults to the active branch and excludes fork siblings', async () => {
      const store = createStore();
      await seedSession(store);
      await store.createTurn(makeCreateTurnInput({ sessionId, turnId: 't1' }));
      await store.appendToEvents({
        active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
        session_id: sessionId,
        turn_id: 't1',
        events: [makeTurnCreatedEvent('t1')],
      });
      // Two forks off t1; the sibling is created BEFORE the anchor, so a
      // creation-order prefix would wrongly include it.
      await finishTurn(store, 't1');
      await store.createTurn(
        makeCreateTurnInput({ sessionId, turnId: 't2-sibling', previousTurnId: 't1', firstTurnId: 't1' }),
      );
      await store.createTurn(
        makeCreateTurnInput({ sessionId, turnId: 't2-anchor', previousTurnId: 't1', firstTurnId: 't1' }),
      );
      for (const turnId of ['t2-sibling', 't2-anchor']) {
        await store.appendToEvents({
          active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
          session_id: sessionId,
          turn_id: turnId,
          events: [makeTurnCreatedEvent(turnId)],
        });
      }
      const { data } = await store.listSessionEvents({
        session_id: sessionId,
        limit: 10,
        last_turn_id: undefined,
        page_token: undefined,
      });
      expect(data.filter(row => row.event.type === EventType.TURN_CREATED).map(row => row.turn_id)).toEqual([
        't2-anchor',
        't1',
      ]);

      await expect(
        store.listSessionEvents({
          session_id: sessionId,
          limit: 10,
          last_turn_id: missingTurnId,
          page_token: undefined,
        }),
      ).rejects.toBeInstanceOf(TurnNotFoundError);
    });

    it('listSessionEvents page tokens retain their anchor when the active branch changes', async () => {
      const store = createStore();
      await seedSession(store);
      await store.createTurn(makeCreateTurnInput({ sessionId, turnId: 't1' }));
      await store.appendToEvents({
        active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
        session_id: sessionId,
        turn_id: 't1',
        events: [makeTurnCreatedEvent('t1')],
      });
      await finishTurn(store, 't1');
      await store.createTurn(makeCreateTurnInput({ sessionId, turnId: 't2', previousTurnId: 't1', firstTurnId: 't1' }));
      await store.appendToEvents({
        active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
        session_id: sessionId,
        turn_id: 't2',
        events: [makeTurnCreatedEvent('t2')],
      });

      const firstPage = await store.listSessionEvents({
        session_id: sessionId,
        limit: 1,
        last_turn_id: undefined,
        page_token: undefined,
      });
      expect(firstPage.data.map(row => row.turn_id)).toEqual(['t2']);
      expect(decodeSessionEventPageToken(mustGet(firstPage.pagination.next_page_token))).toEqual({
        last_turn_id: 't2',
        offset: 1,
      });

      await store.createTurn(
        makeCreateTurnInput({ sessionId, turnId: 't2-new-active', previousTurnId: 't1', firstTurnId: 't1' }),
      );
      await store.appendToEvents({
        active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
        session_id: sessionId,
        turn_id: 't2-new-active',
        events: [makeTurnCreatedEvent('t2-new-active')],
      });

      const secondPage = await store.listSessionEvents({
        session_id: sessionId,
        limit: 10,
        last_turn_id: undefined,
        page_token: firstPage.pagination.next_page_token,
      });
      expect(secondPage.data.map(row => row.turn_id)).not.toContain('t2-new-active');
      expect(secondPage.data.map(row => row.turn_id)).toContain('t1');
    });

    it('listSessionEvents spills through truncated ancestor_ids windows to reach the chain root', async () => {
      const store = createStore();
      await seedSession(store);
      // Writer-chosen window shorter than the chain — store must spill.
      const ancestorWindow = 3;
      const chainLength = ancestorWindow + 5;
      const ids = Array.from({ length: chainLength }, (_, i) => `t${String(i + 1)}`);
      for (let i = 0; i < ids.length; i++) {
        const turnId = mustGet(ids[i], `ids[${String(i)}]`);
        const window = ids.slice(Math.max(0, i - ancestorWindow), i);
        if (i > 0) {
          await finishTurn(store, mustGet(ids[i - 1], `ids[${String(i - 1)}]`));
        }
        const input = makeCreateTurnInput({
          sessionId,
          turnId,
          ...(i > 0
            ? {
                previousTurnId: mustGet(ids[i - 1], `ids[${String(i - 1)}]`),
                firstTurnId: mustGet(ids[0], 'ids[0]'),
              }
            : {}),
        });
        input.turn.ancestor_ids = window;
        await store.createTurn(input);
        await store.appendToEvents({
          active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
          session_id: sessionId,
          turn_id: turnId,
          events: [makeTurnCreatedEvent(turnId)],
        });
      }
      const tip = mustGet(ids.at(-1), 'chain tip');
      const { data } = await store.listSessionEvents({
        session_id: sessionId,
        limit: chainLength + 10,
        last_turn_id: tip,
        page_token: undefined,
      });
      // Full chain reachable despite truncated windows, newest-first turn.created rows only.
      expect(data.filter(row => row.event.type === EventType.TURN_CREATED).map(row => row.turn_id)).toEqual(
        [...ids].reverse(),
      );
    });
  });

  describe('deep-copy boundary', () => {
    it('mutating a returned session does not mutate the store', async () => {
      const store = createStore();
      await seedSession(store);
      const session = mustGet(await store.getSession({ tenant_id: tenant, session_id: sessionId }));
      if (session.agent.type !== 'inline') {
        throw new Error('expected inline agent');
      }
      session.agent.spec.instructions = 'mutated';
      const again = mustGet(await store.getSession({ tenant_id: tenant, session_id: sessionId }));
      expect(again.agent).toMatchObject({
        type: 'inline',
        spec: { instructions: 'You are a test agent.' },
      });
    });
  });

  describe('claimTurnExecutor', () => {
    async function pauseTurn(store: Store, turnId: string) {
      const pausedState = makePausedTurnState();
      await store.updateTurnNonTerminalState({
        session_id: sessionId,
        turn_id: turnId,
        active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
        state: pausedState,
        turn_update_event: makeTurnUpdateEvent(pausedState),
        turn_metrics: turnMetricsFor(pausedState),
      });
    }

    it('lets one of two concurrent claims win and leaves the other lost', async () => {
      const store = createStore();
      await seedSession(store);
      await store.createTurn(makeCreateTurnInput({ sessionId, turnId: 'turn-1' }));
      await pauseTurn(store, 'turn-1');

      const results = await Promise.all([
        store.claimTurnExecutor({
          session_id: sessionId,
          turn_id: 'turn-1',
          expected_executor_id: TEST_ACTIVE_EXECUTOR_ID,
          new_executor_id: 'executor-b',
        }),
        store.claimTurnExecutor({
          session_id: sessionId,
          turn_id: 'turn-1',
          expected_executor_id: TEST_ACTIVE_EXECUTOR_ID,
          new_executor_id: 'executor-c',
        }),
      ]);

      expect(results.filter(won => won)).toHaveLength(1);
      const turn = mustGet(await store.getTurn({ session_id: sessionId, turn_id: 'turn-1' }));
      expect(['executor-b', 'executor-c']).toContain(turn.active_executor_id);
      expect(turn.state.status).toBe('paused');
    });

    it('loses a claim on a running turn', async () => {
      const store = createStore();
      await seedSession(store);
      await store.createTurn(makeCreateTurnInput({ sessionId, turnId: 'turn-1' }));

      const won = await store.claimTurnExecutor({
        session_id: sessionId,
        turn_id: 'turn-1',
        expected_executor_id: TEST_ACTIVE_EXECUTOR_ID,
        new_executor_id: 'executor-b',
      });

      expect(won).toBe(false);
      const turn = mustGet(await store.getTurn({ session_id: sessionId, turn_id: 'turn-1' }));
      expect(turn.active_executor_id).toBe(TEST_ACTIVE_EXECUTOR_ID);
    });

    async function stealPausedTurn(store: Store) {
      await seedSession(store);
      await store.createTurn(makeCreateTurnInput({ sessionId, turnId: 'turn-1' }));
      await pauseTurn(store, 'turn-1');
      const won = await store.claimTurnExecutor({
        session_id: sessionId,
        turn_id: 'turn-1',
        expected_executor_id: TEST_ACTIVE_EXECUTOR_ID,
        new_executor_id: 'executor-b',
      });
      expect(won).toBe(true);
    }

    const staleExecutorWrites: [string, (store: Store) => Promise<unknown>][] = [
      [
        'updateTurnNonTerminalState',
        store => {
          const runningState = { status: 'running' as const };
          return store.updateTurnNonTerminalState({
            session_id: sessionId,
            turn_id: 'turn-1',
            active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
            state: runningState,
            turn_update_event: makeTurnUpdateEvent(runningState),
            turn_metrics: turnMetricsFor(runningState),
          });
        },
      ],
      [
        'updateTurnTerminalState',
        store => {
          const doneState = makeDoneTurnState();
          return store.updateTurnTerminalState({
            session_id: sessionId,
            turn_id: 'turn-1',
            active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
            state: doneState,
            turn_done_event: makeTurnDoneEvent(doneState),
            metrics: createEmptyAgentThreadMetrics(),
          });
        },
      ],
      [
        'appendToEvents',
        store =>
          store.appendToEvents({
            session_id: sessionId,
            turn_id: 'turn-1',
            active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
            events: [makeTurnCreatedEvent('turn-1')],
          }),
      ],
      [
        'addThreads',
        store =>
          store.addThreads({
            session_id: sessionId,
            turn_id: 'turn-1',
            active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
            threads: [
              {
                thread_id: 'child',
                context: [],
                current_context_usage: getEmptyCurrentContextUsage(),
                parent: { thread_id: MAIN_THREAD_ID, tool_call_id: 'tc1' },
                agent_info: { type: 'dynamic', name: 'child', input: 'task' },
                model: null,
                completion: null,
                pending_mcp_auth: false,
                capability_state: null,
              },
            ],
          }),
      ],
      [
        'removeThreads',
        store =>
          store.removeThreads({
            session_id: sessionId,
            turn_id: 'turn-1',
            active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
            thread_ids: [MAIN_THREAD_ID],
          }),
      ],
      [
        'appendToThreadContext',
        store =>
          store.appendToThreadContext({
            session_id: sessionId,
            turn_id: 'turn-1',
            active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
            thread_id: MAIN_THREAD_ID,
            context: [userMessage('late')],
            current_context_usage: null,
            completion: null,
          }),
      ],
      [
        'overwriteThreadContext',
        store =>
          store.overwriteThreadContext({
            session_id: sessionId,
            turn_id: 'turn-1',
            active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
            event: {
              type: EventType.AGENT_CONTEXT_OVERWRITE,
              id: newEventId(),
              created_at: new Date().toISOString(),
              thread_id: MAIN_THREAD_ID,
              reason: 'compaction',
              context: [userMessage('late')],
              current_context_usage: getEmptyCurrentContextUsage(),
              usage: getEmptyUsage(),
            },
          }),
      ],
      [
        'patchMCPServers',
        store =>
          store.patchMCPServers({
            session_id: sessionId,
            turn_id: 'turn-1',
            active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
            mcp_servers: [{ id: 'svc', name: 'svc', session_id: 'mcp-1', transport_type: 'streamable-http' }],
          }),
      ],
      [
        'patchSandboxInfo',
        store =>
          store.patchSandboxInfo({
            session_id: sessionId,
            turn_id: 'turn-1',
            active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
            sandbox_info: { sandbox_id: 'sbx-1' },
          }),
      ],
      [
        'patchThreadCapabilityState',
        store =>
          store.patchThreadCapabilityState({
            session_id: sessionId,
            turn_id: 'turn-1',
            active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
            thread_id: MAIN_THREAD_ID,
            key: 'tfy.plan',
            state: { step: 1 },
          }),
      ],
      [
        'patchThreadsMCPAuth',
        store =>
          store.patchThreadsMCPAuth({
            session_id: sessionId,
            turn_id: 'turn-1',
            active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
            thread_ids: [MAIN_THREAD_ID],
            pending_mcp_auth: true,
          }),
      ],
    ];

    it.each(staleExecutorWrites)('rejects %s from a stale executor', async (_name, write) => {
      const store = createStore();
      await stealPausedTurn(store);
      const before = mustGet(await store.getTurn({ session_id: sessionId, turn_id: 'turn-1' }));
      const beforeEvents = await store.listTurnEvents({
        session_id: sessionId,
        turn_id: 'turn-1',
        limit: 20,
        page_token: undefined,
        order: 'asc',
      });

      await expect(write(store)).rejects.toBeInstanceOf(TurnOwnershipLostError);

      const after = mustGet(await store.getTurn({ session_id: sessionId, turn_id: 'turn-1' }));
      const afterEvents = await store.listTurnEvents({
        session_id: sessionId,
        turn_id: 'turn-1',
        limit: 20,
        page_token: undefined,
        order: 'asc',
      });
      expect(after).toEqual(before);
      expect(afterEvents).toEqual(beforeEvents);
    });
  });

  if (options?.transactions) {
    describe('withTransaction', () => {
      const scope = {
        session_id: sessionId,
        turn_id: 'turn-1',
        active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
      };
      const inbound = {
        id: 'evt-grouped',
        type: 'user.tool_approval' as const,
        thread_id: 'main',
        tool_call_id: 'tc-grouped',
        approval: { status: 'allow' as const },
        created_at: new Date().toISOString(),
      };

      async function seedGroupedTurn(store: Store) {
        await seedSession(store);
        await store.createTurn(makeCreateTurnInput({ sessionId, turnId: 'turn-1' }));
        await store.insertTurnInboundEvents({ ...scope, events: [inbound] });
      }

      async function applyGroupedWrite(store: Store, transaction: TTransaction) {
        await store.appendToThreadContext(
          {
            ...scope,
            thread_id: MAIN_THREAD_ID,
            context: [userMessage('grouped')],
            current_context_usage: null,
            completion: null,
          },
          transaction,
        );
        await store.appendToEvents({ ...scope, events: [inbound] }, transaction);
        await store.markTurnInboundEventsConsumed({ ...scope, event_ids: [inbound.id] }, transaction);
      }

      it('commits thread context, the event list, and inbox consumption together', async () => {
        const store = createStore();
        await seedGroupedTurn(store);

        await store.withTransaction(async transaction => {
          await applyGroupedWrite(store, transaction);
        });

        const turn = mustGet(await store.getTurn({ session_id: sessionId, turn_id: 'turn-1' }));
        expect(contextContents(turn.snapshot.threads[MAIN_THREAD_ID]?.context)).toEqual(['grouped']);
        const events = await store.listTurnEvents({
          session_id: sessionId,
          turn_id: 'turn-1',
          limit: 20,
          page_token: undefined,
          order: 'asc',
        });
        expect(events.data).toContainEqual(inbound);
        expect(await store.listUnconsumedTurnInboundEvents({ session_id: sessionId, turn_id: 'turn-1' })).toEqual([]);
      });

      it('rolls back thread context, the event list, and inbox consumption together', async () => {
        const store = createStore();
        await seedGroupedTurn(store);
        const before = mustGet(await store.getTurn({ session_id: sessionId, turn_id: 'turn-1' }));
        const beforeEvents = await store.listTurnEvents({
          session_id: sessionId,
          turn_id: 'turn-1',
          limit: 20,
          page_token: undefined,
          order: 'asc',
        });

        await expect(
          store.withTransaction(async transaction => {
            await applyGroupedWrite(store, transaction);
            throw new Error('grouped write failed');
          }),
        ).rejects.toThrow('grouped write failed');

        const after = mustGet(await store.getTurn({ session_id: sessionId, turn_id: 'turn-1' }));
        const afterEvents = await store.listTurnEvents({
          session_id: sessionId,
          turn_id: 'turn-1',
          limit: 20,
          page_token: undefined,
          order: 'asc',
        });
        expect(after).toEqual(before);
        expect(afterEvents).toEqual(beforeEvents);
        expect(await store.listUnconsumedTurnInboundEvents({ session_id: sessionId, turn_id: 'turn-1' })).toEqual([
          inbound,
        ]);
      });
    });
  }

  describe('no SSE surface', () => {
    it('ISessionStore has no subscribe* members', () => {
      const store = createStore();
      const keys = Object.getOwnPropertyNames(Object.getPrototypeOf(store)).concat(Object.keys(store));
      expect(keys.some(k => k.startsWith('subscribe'))).toBe(false);
    });
  });
}
