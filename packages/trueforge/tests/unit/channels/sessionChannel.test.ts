import { AgentSpecSchema, Sessions } from '@truefoundry/trueforge-core/agent-session';
import { createLogger } from 'winston';
import { createdBySubjectFromRequestContext, STANDALONE_REQUEST_CONTEXT } from '../../../src/auth/identity';
import { sessionChannelAdapter } from '../../../src/channels/sessionChannel';
import { migrateSqliteToLatest } from '../../../src/db/migrateSqlite';
import { SqliteAgentStore } from '../../../src/db/sqlite/agent-store/SqliteAgentStore';
import { SqliteChannelStore } from '../../../src/db/sqlite/channel-store/SqliteChannelStore';
import { createSqliteDb } from '../../../src/db/sqlite/client';
import { SqliteSessionStore } from '../../../src/db/sqlite/session-store/SqliteSessionStore';

const TENANT_ID = STANDALONE_REQUEST_CONTEXT.tenant_id;
const FOLLOWED_THREAD = 'slack:C0ENG:1765371234.000100';
const NEW_THREAD_TS = '1765371500.000100';

/** Stands in for the Slack Web API; records each call's method and form parameters. */
function fakeSlackApi() {
  const calls: { method: string; params: URLSearchParams }[] = [];
  jest.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
    const method = new URL(input instanceof Request ? input.url : input).pathname.split('/').pop() ?? '';
    const params = new URLSearchParams(typeof init?.body === 'string' ? init.body : '');
    calls.push({ method, params });
    const body =
      method === 'chat.postMessage'
        ? { ok: true, channel: params.get('channel'), ts: NEW_THREAD_TS }
        : method === 'users.conversations'
          ? { ok: true, channels: [{ id: 'C0ENG', name: 'eng' }], response_metadata: { next_cursor: '' } }
          : { ok: false, error: 'unknown_method' };
    return Promise.resolve(Response.json(body));
  });
  return calls;
}

async function setup({ status = 'active' }: { status?: 'active' | 'paused' } = {}) {
  const db = createSqliteDb(':memory:');
  await migrateSqliteToLatest(db);
  const createdBy = createdBySubjectFromRequestContext(STANDALONE_REQUEST_CONTEXT);
  const agentStore = new SqliteAgentStore(db);
  const agent = await agentStore.createAgent({
    tenant_id: TENANT_ID,
    created_by_subject: createdBy,
    name: 'support',
    description: 'Test agent.',
    manifest: AgentSpecSchema.parse({ model: { type: 'fixed', name: 'anthropic/claude-sonnet-4-6' } }),
    external_id: null,
  });
  const channelStore = new SqliteChannelStore(db);
  const channel = await channelStore.createChannel({
    tenant_id: TENANT_ID,
    agent_id: agent.id,
    agent_name: agent.name,
    manifest: {
      type: 'slack',
      app_id: 'A0APP',
      signing_secret: 'test-signing-secret',
      bot_token: 'xoxb-test',
      continues_conversation: true,
      status,
      team_id: 'T0TEAM',
    },
    created_by_subject: createdBy,
  });
  const sessions = new Sessions({ sessionStore: new SqliteSessionStore(db) });
  const session = await sessions.create({
    tenant_id: TENANT_ID,
    session_id: 's1',
    external_id: null,
    created_by_subject: createdBy,
    agent: { type: 'reference', id: agent.id, name: agent.name },
  });
  await channelStore.getOrCreateChannelSubscription({
    tenant_id: TENANT_ID,
    channel_id: channel.id,
    thread_ref: FOLLOWED_THREAD,
    session_id: session.session_id,
  });
  const adapterFor = () =>
    sessionChannelAdapter({ session, agentStore, channelStore, logger: createLogger({ silent: true }) });
  return { channel, channelStore, adapterFor };
}

afterEach(() => {
  jest.restoreAllMocks();
});

describe('sessionChannelAdapter', () => {
  it("acts only in the session's threads and follows each thread it starts", async () => {
    const { channel, channelStore, adapterFor } = await setup();
    const calls = fakeSlackApi();
    const adapter = await adapterFor();
    if (adapter === undefined) {
      throw new Error('expected a channel adapter');
    }

    const otherThread = 'slack:C0PAYROLL:1765371999.000100';
    await expect(adapter.reply({ thread_ref: otherThread, markdown: 'hi' })).rejects.toThrow(
      `This conversation does not follow thread ${otherThread}.`,
    );
    await expect(
      adapter.react({ thread_ref: otherThread, message_id: '1765371300.000100', emoji: 'eyes' }),
    ).rejects.toThrow('does not follow');
    await expect(adapter.fetchMessages({ thread_ref: otherThread, limit: 10 })).rejects.toThrow('does not follow');
    expect(calls).toEqual([]);

    const { thread_ref } = await adapter.startThread({ destination: 'C0ENG', markdown: 'Daily summary' });
    expect(thread_ref).toBe(`slack:C0ENG:${NEW_THREAD_TS}`);
    expect(
      await channelStore.getChannelSubscription({ tenant_id: TENANT_ID, channel_id: channel.id, thread_ref }),
    ).toMatchObject({ session_id: 's1' });

    await adapter.reply({ thread_ref, markdown: 'More detail.' });
    expect(calls.map(call => [call.method, call.params.get('thread_ts')])).toEqual([
      ['users.conversations', null],
      ['chat.postMessage', null],
      ['chat.postMessage', NEW_THREAD_TS],
    ]);
  });

  it('starts threads only in listed destinations, reusing the listed destinations', async () => {
    const { adapterFor } = await setup();
    const calls = fakeSlackApi();
    const adapter = await adapterFor();
    if (adapter === undefined) {
      throw new Error('expected a channel adapter');
    }

    expect(await adapter.listDestinations()).toEqual([{ id: 'C0ENG', name: '#eng' }]);
    await expect(adapter.startThread({ destination: 'U0ALICE', markdown: 'Hi' })).rejects.toThrow(
      'U0ALICE is not a listed destination.',
    );
    await adapter.startThread({ destination: 'C0ENG', markdown: 'Daily summary' });
    expect(calls.map(call => call.method)).toEqual(['users.conversations', 'chat.postMessage']);
  });

  it('gives no adapter when the channel is paused', async () => {
    const { adapterFor } = await setup({ status: 'paused' });
    expect(await adapterFor()).toBeUndefined();
  });
});
