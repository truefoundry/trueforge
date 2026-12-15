import { AgentSpecSchema, Sessions } from '@truefoundry/trueforge-core/agent-session';
import type { IToolSet } from '@truefoundry/trueforge-core/core';
import { createLogger } from 'winston';
import { createdBySubjectFromRequestContext, STANDALONE_REQUEST_CONTEXT } from '../../../../src/auth/identity';
import {
  addSlackReaction,
  fetchSlackThreadMessages,
  fetchSlackUserName,
  postSlackChannelMessage,
  postSlackThreadReply,
  resolveSlackChannelId,
  setSlackThreadStatus,
} from '../../../../src/channels/slack/slackApi';
import {
  createAgentSlackCapabilities,
  SLACK_FETCH_THREAD_TOOL_NAME,
  SLACK_POST_MESSAGE_TOOL_NAME,
  SLACK_REACT_TOOL_NAME,
  SLACK_REPLY_TOOL_NAME,
  SLACK_SET_STATUS_TOOL_NAME,
  slackThreadCapability,
  withSlackMentions,
  type SlackTurnState,
} from '../../../../src/channels/slack/slackTools';
import { migrateSqliteToLatest } from '../../../../src/db/migrateSqlite';
import { SqliteAgentStore } from '../../../../src/db/sqlite/agent-store/SqliteAgentStore';
import { createSqliteDb } from '../../../../src/db/sqlite/client';
import { SqliteSessionStore } from '../../../../src/db/sqlite/session-store/SqliteSessionStore';
import { SqliteTriggerStore } from '../../../../src/db/sqlite/trigger-store/SqliteTriggerStore';

jest.mock('../../../../src/channels/slack/slackApi', () => {
  const actual = jest.requireActual<typeof import('../../../../src/channels/slack/slackApi')>(
    '../../../../src/channels/slack/slackApi',
  );
  return {
    ...actual,
    addSlackReaction: jest.fn(),
    setSlackThreadStatus: jest.fn(),
    resolveSlackChannelId: jest.fn(),
    postSlackChannelMessage: jest.fn(),
    fetchSlackThreadMessages: jest.fn(),
    fetchSlackUserName: jest.fn(),
    postSlackThreadReply: jest.fn(),
  };
});

const mockedFetchThread = fetchSlackThreadMessages as jest.MockedFunction<typeof fetchSlackThreadMessages>;
const mockedUserName = fetchSlackUserName as jest.MockedFunction<typeof fetchSlackUserName>;
const mockedReply = postSlackThreadReply as jest.MockedFunction<typeof postSlackThreadReply>;
const mockedReaction = addSlackReaction as jest.MockedFunction<typeof addSlackReaction>;
const mockedStatus = setSlackThreadStatus as jest.MockedFunction<typeof setSlackThreadStatus>;
const mockedResolveChannel = resolveSlackChannelId as jest.MockedFunction<typeof resolveSlackChannelId>;
const mockedPostChannel = postSlackChannelMessage as jest.MockedFunction<typeof postSlackChannelMessage>;

const CURRENT_THREAD = { teamId: 'T0TEAM', channelId: 'C0ENG', threadTs: '1765371234.000100' };
const CURRENT_THREAD_REF = 'slack:T0TEAM:C0ENG:1765371234.000100';
const CURRENT_MESSAGE_TS = '1765371260.000100';
const OTHER_THREAD_REF = 'slack:T0TEAM:C0OPS:1765379999.000200';

async function setup() {
  const db = createSqliteDb(':memory:');
  await migrateSqliteToLatest(db);
  const createdBy = createdBySubjectFromRequestContext(STANDALONE_REQUEST_CONTEXT);
  const agent = await new SqliteAgentStore(db).createAgent({
    tenant_id: 'default',
    created_by_subject: createdBy,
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
    created_by_subject: createdBy,
  });
  const sessions = new Sessions({ sessionStore: new SqliteSessionStore(db) });
  const newSession = async (threadRef: string) => {
    const { session } = await sessions.getOrCreateByExternalId({
      tenant_id: 'default',
      external_id: `${trigger.id}:${threadRef}`,
      created_by_subject: createdBy,
      agent: { type: 'reference', id: agent.id, name: agent.name },
      source: { type: 'trigger', id: trigger.id, thread_ref: threadRef },
    });
    await triggerStore.upsertChannelThread({
      trigger_id: trigger.id,
      thread_ref: threadRef,
      session_id: session.session_id,
    });
    return session.session_id;
  };
  const sessionId = await newSession(CURRENT_THREAD_REF);
  const knownUsers = new Map([['hary.ahuja', 'U0HARY']]);
  const turnState: SlackTurnState = { repliedInCurrentThread: false, statusSet: false };
  const [toolSet] =
    slackThreadCapability({
      trigger,
      sessionId,
      currentThread: CURRENT_THREAD,
      currentMessageTs: CURRENT_MESSAGE_TS,
      knownUsers,
      turnState,
      triggerStore,
      logger: createLogger({ silent: true }),
    }).systemToolSets ?? [];
  if (toolSet === undefined) {
    throw new Error('expected the Slack tool set');
  }
  mockedFetchThread.mockReset();
  mockedUserName.mockReset();
  mockedReply.mockReset();
  mockedReaction.mockReset();
  mockedStatus.mockReset();
  mockedResolveChannel.mockReset();
  mockedPostChannel.mockReset();
  return { db, agent, createdBy, trigger, triggerStore, sessionId, newSession, toolSet, knownUsers, turnState };
}

async function callTool({ toolSet, name, args }: { toolSet: IToolSet; name: string; args: Record<string, unknown> }) {
  const response = await toolSet.callTool({ name, arguments: args });
  if (!('result' in response)) {
    throw new Error('expected a tool result');
  }
  const [first] = response.result.content;
  if (first?.type !== 'text') {
    throw new Error('expected a text result');
  }
  const body: unknown = JSON.parse(first.text);
  return { isError: response.result.isError === true, body };
}

describe('withSlackMentions', () => {
  const users = new Map([
    ['hary', 'U0SHORT'],
    ['hary.ahuja', 'U0HARY'],
    ['Heer Shah', 'U0HEER'],
  ]);

  it('prefers the longest matching name', () => {
    expect(withSlackMentions({ text: 'thanks @hary.ahuja', users })).toBe('thanks <@U0HARY>');
  });

  it('handles names with spaces and leaves unknown names and emails alone', () => {
    expect(withSlackMentions({ text: '@Heer Shah and @someone, mail ops@hary.io', users })).toBe(
      '<@U0HEER> and @someone, mail ops@hary.io',
    );
  });

  it('only matches a whole name', () => {
    expect(withSlackMentions({ text: '@hary-bot is not @hary', users })).toBe('@hary-bot is not <@U0SHORT>');
  });

  it('matches a name at the end of a sentence', () => {
    expect(withSlackMentions({ text: 'Thanks, @hary.ahuja. And @hary.', users })).toBe(
      'Thanks, <@U0HARY>. And <@U0SHORT>.',
    );
  });
});

describe('slack_fetch_thread', () => {
  it('reads the current thread, naming senders and leaving out the current message and own posts', async () => {
    const { toolSet } = await setup();
    mockedFetchThread.mockResolvedValue({
      messages: [
        { ts: '1765371234.000100', user: 'U0HARY', text: 'API latency is 200 ms' },
        { ts: '1765371240.000100', user: 'U0BOT', text: 'Looking into it.' },
        { ts: '1765371250.000100', bot_id: 'B0OTHER', bot_profile: { name: 'pagerbot' }, text: 'Alert fired' },
        { ts: CURRENT_MESSAGE_TS, user: 'U0HARY', text: '<@U0BOT> why did latency go up?' },
      ],
      hasMore: false,
    });
    mockedUserName.mockResolvedValue('hary.ahuja');

    const result = await callTool({ toolSet, name: SLACK_FETCH_THREAD_TOOL_NAME, args: {} });

    expect(mockedFetchThread).toHaveBeenCalledWith({
      botToken: 'xoxb-bot-token',
      channel: 'C0ENG',
      threadTs: '1765371234.000100',
      before: undefined,
      limit: 30,
    });
    expect(result).toEqual({
      isError: false,
      body: {
        thread: 'C0ENG/1765371234.000100',
        messages: [
          { from: 'hary.ahuja', text: 'API latency is 200 ms' },
          { from: 'pagerbot', text: 'Alert fired' },
        ],
      },
    });
  });

  it('returns a before cursor when older messages remain', async () => {
    const { toolSet } = await setup();
    mockedFetchThread.mockResolvedValue({
      messages: [{ ts: '1765371240.000100', user: 'U0HARY', text: 'second' }],
      hasMore: true,
    });
    mockedUserName.mockResolvedValue('hary.ahuja');

    const first = await callTool({ toolSet, name: SLACK_FETCH_THREAD_TOOL_NAME, args: { limit: 1 } });
    expect(first.body).toEqual(expect.objectContaining({ before: '1765371240.000100' }));

    mockedFetchThread.mockResolvedValue({ messages: [], hasMore: false });
    await callTool({ toolSet, name: SLACK_FETCH_THREAD_TOOL_NAME, args: { before: '1765371240.000100' } });
    expect(mockedFetchThread).toHaveBeenLastCalledWith(expect.objectContaining({ before: '1765371240.000100' }));
  });

  it('reads another thread this session follows by its thread id', async () => {
    const { toolSet, sessionId, triggerStore, trigger } = await setup();
    await triggerStore.upsertChannelThread({
      trigger_id: trigger.id,
      thread_ref: OTHER_THREAD_REF,
      session_id: sessionId,
    });
    mockedFetchThread.mockResolvedValue({ messages: [], hasMore: false });

    const result = await callTool({
      toolSet,
      name: SLACK_FETCH_THREAD_TOOL_NAME,
      args: { thread: 'C0OPS/1765379999.000200' },
    });

    expect(result.isError).toBe(false);
    expect(mockedFetchThread).toHaveBeenCalledWith(
      expect.objectContaining({ channel: 'C0OPS', threadTs: '1765379999.000200' }),
    );
  });

  it('refuses a thread that belongs to another session', async () => {
    const { toolSet, newSession } = await setup();
    await newSession(OTHER_THREAD_REF);

    const result = await callTool({
      toolSet,
      name: SLACK_FETCH_THREAD_TOOL_NAME,
      args: { thread: 'C0OPS/1765379999.000200' },
    });

    expect(result.isError).toBe(true);
    expect(mockedFetchThread).not.toHaveBeenCalled();
  });

  it('rejects a malformed thread id', async () => {
    const { toolSet } = await setup();

    const result = await callTool({ toolSet, name: SLACK_FETCH_THREAD_TOOL_NAME, args: { thread: 'C0OPS' } });

    expect(result.isError).toBe(true);
    expect(mockedFetchThread).not.toHaveBeenCalled();
  });
});

describe('slack_reply', () => {
  it('posts Markdown in the current thread and keeps it followed', async () => {
    const { toolSet, triggerStore, trigger, sessionId } = await setup();
    mockedReply.mockResolvedValue(undefined);

    const result = await callTool({
      toolSet,
      name: SLACK_REPLY_TOOL_NAME,
      args: { text: 'Latency rose after **deploy 42**.' },
    });

    expect(result).toEqual({ isError: false, body: { posted: true, thread: 'C0ENG/1765371234.000100' } });
    expect(mockedReply).toHaveBeenCalledWith({
      botToken: 'xoxb-bot-token',
      channel: 'C0ENG',
      threadTs: '1765371234.000100',
      markdown: 'Latency rose after **deploy 42**.',
    });
    const mapped = await triggerStore.getChannelThread({ trigger_id: trigger.id, thread_ref: CURRENT_THREAD_REF });
    expect(mapped?.session_id).toBe(sessionId);
  });

  it('records a reply in the current thread, so no fallback post is needed', async () => {
    const { toolSet, turnState } = await setup();
    turnState.statusSet = true;
    mockedReply.mockResolvedValue(undefined);

    await callTool({ toolSet, name: SLACK_REPLY_TOOL_NAME, args: { text: 'Done.' } });

    expect(turnState).toEqual({ repliedInCurrentThread: true, statusSet: false });
  });

  it('does not count a reply in another thread as answering the current one', async () => {
    const { toolSet, turnState, triggerStore, trigger, sessionId } = await setup();
    await triggerStore.upsertChannelThread({
      trigger_id: trigger.id,
      thread_ref: OTHER_THREAD_REF,
      session_id: sessionId,
    });
    mockedReply.mockResolvedValue(undefined);

    await callTool({ toolSet, name: SLACK_REPLY_TOOL_NAME, args: { text: 'FYI', thread: 'C0OPS/1765379999.000200' } });

    expect(turnState.repliedInCurrentThread).toBe(false);
  });

  it('refuses a thread this session does not follow', async () => {
    const { toolSet } = await setup();

    const result = await callTool({
      toolSet,
      name: SLACK_REPLY_TOOL_NAME,
      args: { text: 'hi', thread: 'C0OPS/1765379999.000200' },
    });

    expect(result.isError).toBe(true);
    expect(mockedReply).not.toHaveBeenCalled();
  });

  it('turns @name for a known speaker into a Slack mention without reading the thread', async () => {
    const { toolSet } = await setup();
    mockedReply.mockResolvedValue(undefined);

    await callTool({ toolSet, name: SLACK_REPLY_TOOL_NAME, args: { text: "You're welcome, @hary.ahuja!" } });

    expect(mockedReply).toHaveBeenCalledWith(expect.objectContaining({ markdown: "You're welcome, <@U0HARY>!" }));
    expect(mockedFetchThread).not.toHaveBeenCalled();
  });

  it('reads the thread participants to mention someone not seen yet', async () => {
    const { toolSet, knownUsers } = await setup();
    mockedFetchThread.mockResolvedValue({
      messages: [{ ts: '1765371234.000100', user: 'U0HEER', text: 'The indexes are not efficient' }],
      hasMore: false,
    });
    mockedUserName.mockResolvedValue('heer');
    mockedReply.mockResolvedValue(undefined);

    await callTool({
      toolSet,
      name: SLACK_REPLY_TOOL_NAME,
      args: { text: '@heer, can you share the EXPLAIN output?' },
    });

    expect(mockedReply).toHaveBeenCalledWith(
      expect.objectContaining({ markdown: '<@U0HEER>, can you share the EXPLAIN output?' }),
    );
    expect(knownUsers.get('heer')).toBe('U0HEER');
  });

  it('returns a Slack failure to the model instead of throwing', async () => {
    const { toolSet } = await setup();
    mockedReply.mockRejectedValue(new Error('not_in_channel'));

    const result = await callTool({ toolSet, name: SLACK_REPLY_TOOL_NAME, args: { text: 'hi' } });

    expect(result).toEqual({ isError: true, body: { error: 'not_in_channel' } });
  });
});

describe('slack_react', () => {
  it('reacts to the message being answered, accepting :colon: names', async () => {
    const { toolSet } = await setup();
    mockedReaction.mockResolvedValue(undefined);

    const result = await callTool({ toolSet, name: SLACK_REACT_TOOL_NAME, args: { emoji: ':white_check_mark:' } });

    expect(result).toEqual({ isError: false, body: { reacted: true } });
    expect(mockedReaction).toHaveBeenCalledWith({
      botToken: 'xoxb-bot-token',
      channel: 'C0ENG',
      ts: CURRENT_MESSAGE_TS,
      emoji: 'white_check_mark',
    });
  });
});

describe('slack_set_status', () => {
  it('shows a status in the current thread and remembers to clear it', async () => {
    const { toolSet, turnState } = await setup();
    mockedStatus.mockResolvedValue(undefined);

    const result = await callTool({ toolSet, name: SLACK_SET_STATUS_TOOL_NAME, args: { status: 'Looking into it…' } });

    expect(result).toEqual({ isError: false, body: { shown: true } });
    expect(mockedStatus).toHaveBeenCalledWith({
      botToken: 'xoxb-bot-token',
      channel: 'C0ENG',
      threadTs: '1765371234.000100',
      status: 'Looking into it…',
    });
    expect(turnState.statusSet).toBe(true);
  });

  it('tells the agent the status is unavailable instead of failing', async () => {
    const { toolSet, turnState } = await setup();
    mockedStatus.mockRejectedValue(new Error('not_allowed_token_type'));

    const result = await callTool({ toolSet, name: SLACK_SET_STATUS_TOOL_NAME, args: { status: 'Working…' } });

    expect(result).toEqual({ isError: false, body: { shown: false, reason: 'Status is not available here.' } });
    expect(turnState.statusSet).toBe(false);
  });
});

describe('slack_post_message', () => {
  it('posts in a named channel and maps the new thread to this session', async () => {
    const { toolSet, triggerStore, trigger, sessionId } = await setup();
    mockedResolveChannel.mockResolvedValue('C0INC');
    mockedPostChannel.mockResolvedValue('1765380000.000100');

    const result = await callTool({
      toolSet,
      name: SLACK_POST_MESSAGE_TOOL_NAME,
      args: { channel: '#incidents', text: 'Heads up, @hary.ahuja: latency is back to normal.' },
    });

    expect(result).toEqual({ isError: false, body: { posted: true, thread: 'C0INC/1765380000.000100' } });
    expect(mockedResolveChannel).toHaveBeenCalledWith({ botToken: 'xoxb-bot-token', channel: '#incidents' });
    expect(mockedPostChannel).toHaveBeenCalledWith({
      botToken: 'xoxb-bot-token',
      channel: 'C0INC',
      markdown: 'Heads up, <@U0HARY>: latency is back to normal.',
    });
    const mapped = await triggerStore.getChannelThread({
      trigger_id: trigger.id,
      thread_ref: 'slack:T0TEAM:C0INC:1765380000.000100',
    });
    expect(mapped?.session_id).toBe(sessionId);
  });
});

describe('createAgentSlackCapabilities', () => {
  async function postToolFor({
    triggerStore,
    agentId,
    sessionId,
  }: {
    triggerStore: SqliteTriggerStore;
    agentId: string;
    sessionId: string;
  }): Promise<IToolSet | undefined> {
    const resolve = createAgentSlackCapabilities({ triggerStore, logger: createLogger({ silent: true }) });
    const store = await resolve({ tenant_id: 'default', agent_id: agentId, session_id: sessionId });
    return store.list().flatMap(capability => capability.systemToolSets ?? [])[0];
  }

  it('lets an agent with an active Slack trigger post from any session', async () => {
    const { triggerStore, agent, sessionId } = await setup();
    mockedResolveChannel.mockResolvedValue('C0ENG');
    mockedPostChannel.mockResolvedValue('1765380000.000100');

    const toolSet = await postToolFor({ triggerStore, agentId: agent.id, sessionId });
    if (toolSet === undefined) {
      throw new Error('expected the Slack post tool');
    }
    const result = await callTool({
      toolSet,
      name: SLACK_POST_MESSAGE_TOOL_NAME,
      args: { channel: '#eng', text: 'Digest' },
    });

    expect(result.body).toEqual({ posted: true, thread: 'C0ENG/1765380000.000100' });
  });

  it('gives nothing to an agent without an active Slack trigger', async () => {
    const { db, createdBy, triggerStore, sessionId } = await setup();
    const other = await new SqliteAgentStore(db).createAgent({
      tenant_id: 'default',
      created_by_subject: createdBy,
      name: 'other',
      description: 'Agent with a paused trigger.',
      manifest: AgentSpecSchema.parse({ model: { type: 'fixed', name: 'anthropic/claude-sonnet-4-6' } }),
      external_id: null,
    });
    await triggerStore.createTrigger({
      tenant_id: 'default',
      agent_id: other.id,
      agent_name: other.name,
      name: 'paused-bot',
      manifest: {
        type: 'slack',
        app_id: 'A0PAUSED',
        signing_secret: 'signing-secret',
        bot_token: 'xoxb-paused',
        respond_to: 'mention_and_dm',
        continue_threads: true,
        status: 'paused',
        bot_user_id: 'U0PAUSED',
        team_id: 'T0TEAM',
      },
      created_by_subject: createdBy,
    });

    expect(await postToolFor({ triggerStore, agentId: other.id, sessionId })).toBeUndefined();
  });

  it('asks which bot to use when the agent has several', async () => {
    const { triggerStore, agent, createdBy, sessionId } = await setup();
    await triggerStore.createTrigger({
      tenant_id: 'default',
      agent_id: agent.id,
      agent_name: agent.name,
      name: 'second-bot',
      manifest: {
        type: 'slack',
        app_id: 'A0SECOND',
        signing_secret: 'signing-secret',
        bot_token: 'xoxb-second',
        respond_to: 'mention_and_dm',
        continue_threads: true,
        status: 'active',
        bot_user_id: 'U0SECOND',
        team_id: 'T0TEAM',
      },
      created_by_subject: createdBy,
    });
    const toolSet = await postToolFor({ triggerStore, agentId: agent.id, sessionId });
    if (toolSet === undefined) {
      throw new Error('expected the Slack post tool');
    }

    const result = await callTool({
      toolSet,
      name: SLACK_POST_MESSAGE_TOOL_NAME,
      args: { channel: '#eng', text: 'hi' },
    });

    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.body)).toEqual(expect.stringMatching(/Set bot to one of: .*slack/));
    expect(JSON.stringify(result.body)).toContain('second-bot');
    expect(mockedPostChannel).not.toHaveBeenCalled();
  });
});
