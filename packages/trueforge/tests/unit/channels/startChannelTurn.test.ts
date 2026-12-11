import { parseSlackWebhookBody } from '@chat-adapter/slack/webhook';
import { AgentSpecSchema, Sessions, TurnDoneEventSchema } from '@truefoundry/trueforge-core/agent-session';
import { createLogger } from 'winston';
import { startTurnInProcess, type BeginTurnExecutionDeps } from '../../../src/apis/turns';
import { createdBySubjectFromRequestContext, STANDALONE_REQUEST_CONTEXT } from '../../../src/auth/identity';
import type { RespondReason, SlackInboundMessage } from '../../../src/channels/slack/gate';
import {
  fetchSlackUserName,
  postSlackThreadMessage,
  postSlackThreadReply,
  setSlackThreadStatus,
} from '../../../src/channels/slack/slackApi';
import { SLACK_REPLY_TOOL_NAME, SLACK_SET_STATUS_TOOL_NAME } from '../../../src/channels/slack/slackTools';
import { startChannelTurn, type ChannelTurnRequest } from '../../../src/channels/startChannelTurn';
import { migrateSqliteToLatest } from '../../../src/db/migrateSqlite';
import { SqliteAgentStore } from '../../../src/db/sqlite/agent-store/SqliteAgentStore';
import { createSqliteDb } from '../../../src/db/sqlite/client';
import { SqliteSessionStore } from '../../../src/db/sqlite/session-store/SqliteSessionStore';
import { SqliteTriggerStore } from '../../../src/db/sqlite/trigger-store/SqliteTriggerStore';

jest.mock('../../../src/apis/turns', () => {
  const actual = jest.requireActual<typeof import('../../../src/apis/turns')>('../../../src/apis/turns');
  return { ...actual, startTurnInProcess: jest.fn() };
});
jest.mock('../../../src/channels/slack/slackApi', () => {
  const actual = jest.requireActual<typeof import('../../../src/channels/slack/slackApi')>(
    '../../../src/channels/slack/slackApi',
  );
  return {
    ...actual,
    postSlackThreadMessage: jest.fn().mockResolvedValue(undefined),
    postSlackThreadReply: jest.fn().mockResolvedValue(undefined),
    setSlackThreadStatus: jest.fn().mockResolvedValue(undefined),
    fetchSlackUserName: jest.fn(),
  };
});

const mockedStartTurn = startTurnInProcess as jest.MockedFunction<typeof startTurnInProcess>;
const mockedPost = postSlackThreadMessage as jest.MockedFunction<typeof postSlackThreadMessage>;
const mockedReply = postSlackThreadReply as jest.MockedFunction<typeof postSlackThreadReply>;
const mockedStatus = setSlackThreadStatus as jest.MockedFunction<typeof setSlackThreadStatus>;
const mockedUserName = fetchSlackUserName as jest.MockedFunction<typeof fetchSlackUserName>;

function turnDone(finalText: string) {
  const now = new Date().toISOString();
  return TurnDoneEventSchema.parse({
    type: 'turn.done',
    id: 'ev-done',
    created_at: now,
    thread_id: null,
    state: {
      status: 'done',
      completed_at: now,
      output: { type: 'model.message', id: 'ev-final', thread_id: 'main', created_at: now, content: finalText },
      required_actions: [],
    },
  });
}

const THREAD_REF = 'slack:T0TEAM:C0ENG:1765371234.000100';
// Execution deps are opaque here: startTurnInProcess is mocked.
const EXECUTION = {} as BeginTurnExecutionDeps<never>;

function mentionMessage(text: string): SlackInboundMessage {
  const payload = parseSlackWebhookBody(
    JSON.stringify({
      type: 'event_callback',
      api_app_id: 'A0APP',
      team_id: 'T0TEAM',
      event_id: 'Ev0001',
      event: { type: 'app_mention', user: 'U0HEER', text, ts: '1765371234.000100', channel: 'C0ENG' },
    }),
    { contentType: 'application/json' },
  );
  if (payload.kind !== 'app_mention') {
    throw new Error('expected app_mention');
  }
  return payload;
}

async function setup() {
  const db = createSqliteDb(':memory:');
  await migrateSqliteToLatest(db);
  const agentStore = new SqliteAgentStore(db);
  const agent = await agentStore.createAgent({
    tenant_id: 'default',
    created_by_subject: createdBySubjectFromRequestContext(STANDALONE_REQUEST_CONTEXT),
    name: 'support',
    description: 'Test agent.',
    manifest: AgentSpecSchema.parse({ model: { type: 'fixed', name: 'anthropic/claude-sonnet-4-6' } }),
    external_id: null,
  });
  const triggerStore = new SqliteTriggerStore(db);
  const trigger = await triggerStore.createTrigger({
    tenant_id: 'default',
    agent_id: agent.id,
    agent_name: agent.name,
    name: 'slack',
    manifest: {
      type: 'slack',
      app_id: 'A0APP',
      signing_secret: 'signing-secret',
      bot_token: 'xoxb-bot-token',
      respond_to: 'mention_and_dm',
      continue_threads: true,
      status: 'active',
      bot_user_id: 'U0BOT',
      team_id: 'T0TEAM',
    },
    created_by_subject: createdBySubjectFromRequestContext(STANDALONE_REQUEST_CONTEXT),
  });
  const sessions = new Sessions({ sessionStore: new SqliteSessionStore(db) });
  const deps = { sessions, triggerStore, logger: createLogger({ silent: true }) };
  mockedStartTurn.mockReset();
  mockedStartTurn.mockImplementation(params =>
    Promise.resolve({ id: `turn-for-${params.session.session_id}` } as never),
  );
  mockedPost.mockClear();
  mockedReply.mockClear();
  mockedStatus.mockClear();
  mockedUserName.mockReset();
  mockedUserName.mockResolvedValue('Heer');
  const request = ({ text, reason }: { text: string; reason: RespondReason }): ChannelTurnRequest => ({
    trigger,
    agent,
    message: mentionMessage(text),
    threadRef: THREAD_REF,
    reason,
  });
  return { agent, trigger, triggerStore, sessions, deps, request };
}

/** Runs one Slack turn and returns what the turn starter was handed. */
async function runTurn({
  deps,
  request,
}: {
  deps: Awaited<ReturnType<typeof setup>>['deps'];
  request: ChannelTurnRequest;
}) {
  await startChannelTurn({ request, execution: EXECUTION, deps });
  const params = mockedStartTurn.mock.calls.at(-1)?.[0];
  const [toolSet] = params?.deps.capabilitiesStore.list().flatMap(capability => capability.systemToolSets ?? []) ?? [];
  if (params?.onEvent === undefined || toolSet === undefined) {
    throw new Error('expected a started turn with Slack tools');
  }
  return { onEvent: params.onEvent, toolSet };
}

describe('startChannelTurn', () => {
  it('creates a bot-owned session for a new thread, maps the thread, and starts a turn on it', async () => {
    const { trigger, triggerStore, deps, request } = await setup();

    await startChannelTurn({
      request: request({ text: '<@U0BOT> why did latency go up?', reason: 'mention' }),
      execution: EXECUTION,
      deps,
    });

    const mapped = await triggerStore.getChannelThread({ trigger_id: trigger.id, thread_ref: THREAD_REF });
    expect(mapped).toBeDefined();
    const params = mockedStartTurn.mock.calls[0]?.[0];
    expect(params?.session.session_id).toBe(mapped?.session_id);
    expect(params?.session.record).toMatchObject({
      created_by_subject: trigger.created_by_subject,
      source: { type: 'trigger', id: trigger.id, thread_ref: THREAD_REF },
      metadata: { 'tfg.source': 'ui' },
    });
    expect(params?.previous_turn_id).toBeUndefined();
    expect(mockedUserName).toHaveBeenCalledWith({ botToken: 'xoxb-bot-token', userId: 'U0HEER' });
    expect(params?.input).toEqual([{ type: 'user.message', content: 'Heer - @you why did latency go up?' }]);
    const toolSetNames = params?.deps.capabilitiesStore
      .list()
      .flatMap(capability => capability.systemToolSets ?? [])
      .map(toolSet => toolSet.name);
    expect(toolSetNames).toEqual(['slack']);
  });

  it('falls back to the user id when the name lookup fails', async () => {
    const { deps, request } = await setup();
    mockedUserName.mockRejectedValueOnce(new Error('missing_scope'));

    await startChannelTurn({
      request: request({ text: '<@U0BOT> hi', reason: 'mention' }),
      execution: EXECUTION,
      deps,
    });

    expect(mockedStartTurn.mock.calls[0]?.[0].input).toEqual([{ type: 'user.message', content: 'U0HEER - @you hi' }]);
  });

  it('continues the mapped session for later messages in the thread', async () => {
    const { deps, request } = await setup();

    await startChannelTurn({
      request: request({ text: '<@U0BOT> first', reason: 'mention' }),
      execution: EXECUTION,
      deps,
    });
    await startChannelTurn({
      request: request({ text: '<@U0BOT> second', reason: 'mention' }),
      execution: EXECUTION,
      deps,
    });

    const [first, second] = mockedStartTurn.mock.calls.map(([params]) => params.session.session_id);
    expect(second).toBe(first);
  });

  it('continues the session that posted a thread when someone replies in it', async () => {
    const { agent, trigger, triggerStore, sessions, deps, request } = await setup();
    const { session: uiSession } = await sessions.getOrCreateByExternalId({
      tenant_id: 'default',
      external_id: 'ui-chat',
      created_by_subject: createdBySubjectFromRequestContext(STANDALONE_REQUEST_CONTEXT),
      agent: { type: 'reference', id: agent.id, name: agent.name },
      source: null,
    });
    await triggerStore.upsertChannelThread({
      trigger_id: trigger.id,
      thread_ref: THREAD_REF,
      session_id: uiSession.session_id,
    });

    await startChannelTurn({
      request: request({ text: 'Thanks, what caused it?', reason: 'thread_reply' }),
      execution: EXECUTION,
      deps,
    });

    expect(mockedStartTurn.mock.calls[0]?.[0].session.session_id).toBe(uiSession.session_id);
  });

  it('posts a notice in the thread when the turn cannot start', async () => {
    const { deps, request } = await setup();
    mockedStartTurn.mockRejectedValueOnce(new Error('Unknown model'));

    await startChannelTurn({
      request: request({ text: '<@U0BOT> hi', reason: 'mention' }),
      execution: EXECUTION,
      deps,
    });

    expect(mockedPost).toHaveBeenCalledWith(
      expect.objectContaining({ botToken: 'xoxb-bot-token', channel: 'C0ENG', threadTs: '1765371234.000100' }),
    );
  });

  it('posts the final message when a mention turn ends without a reply', async () => {
    const { deps, request } = await setup();
    const { onEvent } = await runTurn({ deps, request: request({ text: '<@U0BOT> why?', reason: 'mention' }) });

    await onEvent(turnDone('Latency rose after deploy 42, @Heer.'));

    expect(mockedReply).toHaveBeenCalledWith({
      botToken: 'xoxb-bot-token',
      channel: 'C0ENG',
      threadTs: '1765371234.000100',
      markdown: 'Latency rose after deploy 42, <@U0HEER>.',
    });
  });

  it('stays silent when a followed-thread turn ends without a reply', async () => {
    const { deps, request } = await setup();
    const { onEvent } = await runTurn({ deps, request: request({ text: 'thanks all', reason: 'thread_reply' }) });

    await onEvent(turnDone('No reply needed.'));

    expect(mockedReply).not.toHaveBeenCalled();
  });

  it('does not repeat itself when the agent already replied in the thread', async () => {
    const { deps, request } = await setup();
    const { onEvent, toolSet } = await runTurn({
      deps,
      request: request({ text: '<@U0BOT> why?', reason: 'mention' }),
    });

    await toolSet.callTool({ name: SLACK_REPLY_TOOL_NAME, arguments: { text: 'Because of deploy 42.' } });
    await onEvent(turnDone('Because of deploy 42.'));

    expect(mockedReply).toHaveBeenCalledTimes(1);
  });

  it('clears a status the agent set once the turn ends', async () => {
    const { deps, request } = await setup();
    const { onEvent, toolSet } = await runTurn({
      deps,
      request: request({ text: 'more info', reason: 'thread_reply' }),
    });

    await toolSet.callTool({ name: SLACK_SET_STATUS_TOOL_NAME, arguments: { status: 'Looking into it…' } });
    await onEvent(turnDone(''));

    expect(mockedStatus).toHaveBeenLastCalledWith(expect.objectContaining({ status: '' }));
  });
});
