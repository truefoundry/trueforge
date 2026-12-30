// File downloads use ssrfFetch, which calls undici; forward it to the stubbed global fetch.
jest.mock('undici', () => {
  const actual = jest.requireActual<typeof import('undici')>('undici');
  return { ...actual, fetch: (input: string, init?: RequestInit) => globalThis.fetch(input, init) };
});

import { WebClient, type WebAPICallResult } from '@slack/web-api';
import { createLogger } from 'winston';
import { createdBySubjectFromRequestContext, STANDALONE_REQUEST_CONTEXT } from '../../../../src/auth/identity';
import { SlackChannelAdapter } from '../../../../src/channels/slack/slackChannelAdapter';
import type { ChannelRecord, ChannelSubscriptionRecord } from '../../../../src/db/channelStore';
import { PlainSecretStore } from '../../../../src/db/secretStore';

const THREAD_TS = '1765371234.000100';
const THREAD_REF = `slack:C0ENG:${THREAD_TS}`;
const DM_REF = 'slack:D0DM:';
const BOT_USER_ID = 'U0BOT';
const SESSION_ID = 's1';
const NEW_THREAD_TS = '1765371600.000100';

const CHANNEL: ChannelRecord = {
  id: 'ch1',
  tenant_id: STANDALONE_REQUEST_CONTEXT.tenant_id,
  type: 'slack',
  agent_id: 'agent1',
  agent_name: 'support',
  external_ref: 'A0APP',
  manifest: {
    type: 'slack',
    app_id: 'A0APP',
    signing_secret: 'test-signing-secret',
    bot_token: 'xoxb-test',
    continues_conversation: true,
    self_subscribe: true,
    team_id: 'T0TEAM',
  },
  status: 'active',
  created_by_subject: createdBySubjectFromRequestContext(STANDALONE_REQUEST_CONTEXT),
  created_at: '2026-12-01T00:00:00.000Z',
  updated_at: '2026-12-01T00:00:00.000Z',
};

type SlackHandler = (params: URLSearchParams) => WebAPICallResult & Record<string, unknown>;

/**
 * Stands in for the Slack Web API, which names the bot user `BOT_USER_ID`, and for Slack's file host; records each
 * call's method and parameters.
 */
function fakeSlackApi(handlers: Record<string, SlackHandler>) {
  const calls: { method: string; params: URLSearchParams }[] = [];
  const all: Record<string, SlackHandler> = {
    'auth.test': () => ({ ok: true, team_id: 'T0TEAM', bot_id: 'B0BOT', user_id: BOT_USER_ID }),
    'users.conversations': () => ({
      ok: true,
      channels: [{ id: 'C0ENG', name: 'eng' }],
      response_metadata: { next_cursor: '' },
    }),
    ...handlers,
  };
  jest.spyOn(WebClient.prototype, 'apiCall').mockImplementation((method, options = {}) => {
    const params = new URLSearchParams(
      Object.entries(options).map(([key, value]): [string, string] => [key, String(value)]),
    );
    calls.push({ method, params });
    const body = all[method]?.(params) ?? { ok: false, error: 'unknown_method' };
    // The SDK rejects a response that is not ok.
    return body.ok ? Promise.resolve(body) : Promise.reject(new Error(`An API error occurred: ${String(body.error)}`));
  });
  jest.spyOn(globalThis, 'fetch').mockImplementation(input => {
    const url = new URL(input instanceof Request ? input.url : input);
    calls.push({ method: 'files.fetch', params: new URLSearchParams({ url: url.toString() }) });
    return Promise.resolve(new Response(Buffer.from('png-bytes'), { headers: { 'content-type': 'image/png' } }));
  });
  return calls;
}

/** Subscriptions by thread ref; the session follows the test thread and the test DM. */
function fakeChannelStore({ failFollow = false }: { failFollow?: boolean } = {}) {
  const subscriptions = new Map<string, ChannelSubscriptionRecord>(
    [THREAD_REF, DM_REF].map(thread_ref => [
      thread_ref,
      { tenant_id: CHANNEL.tenant_id, channel_id: CHANNEL.id, thread_ref, session_id: SESSION_ID },
    ]),
  );
  return {
    subscriptions,
    getChannelSubscription: ({ thread_ref }: { thread_ref: string }) => Promise.resolve(subscriptions.get(thread_ref)),
    getOrCreateChannelSubscription: (input: ChannelSubscriptionRecord) => {
      if (failFollow) {
        return Promise.reject(new Error('database unavailable'));
      }
      const held = subscriptions.get(input.thread_ref) ?? input;
      subscriptions.set(input.thread_ref, held);
      return Promise.resolve(held);
    },
  };
}

function adapter({
  channelStore = fakeChannelStore(),
  selfSubscribe = true,
}: { channelStore?: ReturnType<typeof fakeChannelStore>; selfSubscribe?: boolean } = {}) {
  const logger = createLogger({ silent: true });
  return new SlackChannelAdapter({
    channel: { ...CHANNEL, manifest: { ...CHANNEL.manifest, self_subscribe: selfSubscribe } },
    sessionId: SESSION_ID,
    channelStore,
    secretStore: new PlainSecretStore(),
    logger,
  });
}

async function downloads(slack: SlackChannelAdapter<unknown>, input: { thread_ref: string; file_ids: string[] }) {
  const results = [];
  for await (const result of slack.downloadAttachments(input)) {
    results.push(result);
  }
  return results;
}

const ORIGINAL_FETCH = globalThis.fetch;

afterEach(() => {
  jest.restoreAllMocks();
  // Jest's restore can drop fetch when it lives on the global prototype rather than as an own property.
  globalThis.fetch = ORIGINAL_FETCH;
});

describe('SlackChannelAdapter', () => {
  it('replies and reacts in the thread', async () => {
    const calls = fakeSlackApi({
      'chat.postMessage': () => ({ ok: true, ts: '1765371400.000100' }),
      'reactions.add': () => ({ ok: true }),
    });
    const slack = adapter();

    await slack.reply({ thread_ref: THREAD_REF, markdown: 'Rolled **back**.' });
    await slack.react({ thread_ref: THREAD_REF, message_id: '1765371300.000100', emoji: 'eyes' });

    expect(calls.map(({ method, params }) => [method, Object.fromEntries(params)])).toEqual([
      ['chat.postMessage', { channel: 'C0ENG', markdown_text: 'Rolled **back**.', thread_ts: THREAD_TS }],
      ['reactions.add', { channel: 'C0ENG', timestamp: '1765371300.000100', name: 'eyes' }],
    ]);
  });

  it('answers a DM outside a thread at the top level', async () => {
    const calls = fakeSlackApi({ 'chat.postMessage': () => ({ ok: true, ts: '1765371400.000100' }) });
    const slack = adapter();
    await slack.reply({ thread_ref: DM_REF, markdown: 'Hi.' });
    expect(calls.map(({ method, params }) => [method, Object.fromEntries(params)])).toEqual([
      ['chat.postMessage', { channel: 'D0DM', markdown_text: 'Hi.' }],
    ]);
  });

  it('refuses a thread that is not a Slack thread', async () => {
    const calls = fakeSlackApi({});
    await expect(adapter().reply({ thread_ref: 'teams:abc', markdown: 'Hi.' })).rejects.toThrow(
      'Not a Slack thread ref',
    );
    expect(calls).toEqual([]);
  });

  it('acts only in threads the session follows', async () => {
    const calls = fakeSlackApi({});
    const slack = adapter();
    const otherThread = 'slack:C0PAYROLL:1765371999.000100';

    await expect(slack.reply({ thread_ref: otherThread, markdown: 'hi' })).rejects.toThrow(
      `This conversation does not follow thread ${otherThread}.`,
    );
    await expect(
      slack.react({ thread_ref: otherThread, message_id: '1765371300.000100', emoji: 'eyes' }),
    ).rejects.toThrow('does not follow');
    await expect(slack.fetchMessages({ thread_ref: otherThread, limit: 10 })).rejects.toThrow('does not follow');
    await expect(downloads(slack, { thread_ref: otherThread, file_ids: ['F1'] })).rejects.toThrow('does not follow');
    expect(calls).toEqual([]);
  });

  it("reads a thread's newest messages across pages, naming authors once and marking the bot's own", async () => {
    const parent = { ts: THREAD_TS, user: 'U0HARY', text: 'why is *deploy* failing?' };
    const calls = fakeSlackApi({
      'conversations.replies': params =>
        params.get('cursor') === null
          ? {
              ok: true,
              messages: [parent, { ts: '1765371300.000100', user: BOT_USER_ID, text: 'Looking.' }],
              response_metadata: { next_cursor: 'page-2' },
            }
          : {
              ok: true,
              messages: [
                parent,
                { ts: '1765371400.000100', user: 'U0HARY', text: 'any luck?' },
                { ts: '1765371500.000100', username: 'deploy-bot', bot_id: 'B0', text: 'Deploy rolled back.' },
              ],
            },
      'users.info': params => ({
        ok: true,
        user: { name: 'hary.a', profile: { display_name: params.get('user') === BOT_USER_ID ? 'support' : 'hary' } },
      }),
    });
    const slack = adapter();

    expect(await slack.fetchMessages({ thread_ref: THREAD_REF, limit: 3 })).toEqual({
      messages: [
        {
          id: '1765371300.000100',
          author: 'support',
          mention: '<@U0BOT>',
          text: 'Looking.',
          from_agent: true,
          files: [],
        },
        {
          id: '1765371400.000100',
          author: 'hary',
          mention: '<@U0HARY>',
          text: 'any luck?',
          from_agent: false,
          files: [],
        },
        {
          id: '1765371500.000100',
          author: 'deploy-bot',
          mention: undefined,
          text: 'Deploy rolled back.',
          from_agent: false,
          files: [],
        },
      ],
      before: '1765371300.000100',
    });
    expect(calls.filter(call => call.method === 'conversations.replies')).toHaveLength(2);
    expect(calls.filter(call => call.method === 'users.info').map(call => call.params.get('user'))).toEqual([
      BOT_USER_ID,
      'U0HARY',
    ]);
  });

  it('reads a DM outside a thread from its history, oldest first', async () => {
    fakeSlackApi({
      'conversations.history': () => ({
        ok: true,
        messages: [
          { ts: '1765371400.000100', username: 'deploy-bot', text: 'second' },
          { ts: '1765371300.000100', username: 'deploy-bot', text: 'first' },
        ],
        has_more: true,
      }),
    });
    const slack = adapter();
    expect(await slack.fetchMessages({ thread_ref: DM_REF, limit: 2 })).toEqual({
      messages: [
        { id: '1765371300.000100', author: 'deploy-bot', text: 'first', from_agent: false, files: [] },
        { id: '1765371400.000100', author: 'deploy-bot', text: 'second', from_agent: false, files: [] },
      ],
      before: '1765371300.000100',
    });
  });

  it("lists the channels the bot is in across pages, by their '#' names", async () => {
    const calls = fakeSlackApi({
      'users.conversations': params =>
        params.get('cursor') === null
          ? { ok: true, channels: [{ id: 'C0ENG', name: 'eng' }], response_metadata: { next_cursor: 'page-2' } }
          : { ok: true, channels: [{ id: 'G0OPS', name: 'ops' }], response_metadata: { next_cursor: '' } },
    });
    expect(await adapter().listDestinations()).toEqual([
      { id: 'C0ENG', name: '#eng' },
      { id: 'G0OPS', name: '#ops' },
    ]);
    expect(calls.map(call => call.params.get('types'))).toEqual([
      'public_channel,private_channel',
      'public_channel,private_channel',
    ]);
  });

  it('starts a thread in a listed destination and follows it', async () => {
    const calls = fakeSlackApi({
      'chat.postMessage': () => ({ ok: true, channel: 'C0ENG', ts: NEW_THREAD_TS }),
    });
    const channelStore = fakeChannelStore();
    const slack = adapter({ channelStore });

    expect(await slack.startThread({ destination: 'C0ENG', markdown: 'Daily **summary**' })).toEqual({
      thread_ref: `slack:C0ENG:${NEW_THREAD_TS}`,
    });
    expect(channelStore.subscriptions.get(`slack:C0ENG:${NEW_THREAD_TS}`)).toMatchObject({ session_id: SESSION_ID });
    await slack.reply({ thread_ref: `slack:C0ENG:${NEW_THREAD_TS}`, markdown: 'More detail.' });
    expect(calls.map(({ method, params }) => [method, params.get('thread_ts')])).toEqual([
      ['users.conversations', null],
      ['chat.postMessage', null],
      ['chat.postMessage', NEW_THREAD_TS],
    ]);
  });

  it('starts a thread without following it when self-subscribe is off', async () => {
    fakeSlackApi({ 'chat.postMessage': () => ({ ok: true, channel: 'C0ENG', ts: NEW_THREAD_TS }) });
    const channelStore = fakeChannelStore();
    const slack = adapter({ channelStore, selfSubscribe: false });

    expect(await slack.startThread({ destination: 'C0ENG', markdown: 'Hi' })).toEqual({
      thread_ref: `slack:C0ENG:${NEW_THREAD_TS}`,
    });
    expect([...channelStore.subscriptions.keys()]).toEqual([THREAD_REF, DM_REF]);
    await expect(slack.reply({ thread_ref: `slack:C0ENG:${NEW_THREAD_TS}`, markdown: 'More.' })).rejects.toThrow(
      'does not follow',
    );
  });

  it('refuses an unlisted destination, reusing the listed destinations', async () => {
    const calls = fakeSlackApi({});
    const slack = adapter();

    expect(await slack.listDestinations()).toEqual([{ id: 'C0ENG', name: '#eng' }]);
    await expect(slack.startThread({ destination: 'U0ALICE', markdown: 'Hi' })).rejects.toThrow(
      'U0ALICE is not a listed destination.',
    );
    expect(calls.map(call => call.method)).toEqual(['users.conversations']);
  });

  it('fails when the post fails, without following', async () => {
    fakeSlackApi({ 'chat.postMessage': () => ({ ok: false, error: 'not_in_channel' }) });
    const channelStore = fakeChannelStore();

    await expect(adapter({ channelStore }).startThread({ destination: 'C0ENG', markdown: 'Hi' })).rejects.toThrow();
    expect([...channelStore.subscriptions.keys()]).toEqual([THREAD_REF, DM_REF]);
  });

  it('fails when following the new thread fails', async () => {
    fakeSlackApi({ 'chat.postMessage': () => ({ ok: true, channel: 'C0ENG', ts: NEW_THREAD_TS }) });

    await expect(
      adapter({ channelStore: fakeChannelStore({ failFollow: true }) }).startThread({
        destination: 'C0ENG',
        markdown: 'Hi',
      }),
    ).rejects.toThrow('database unavailable');
  });

  it("lists a message's files when reading a thread", async () => {
    fakeSlackApi({
      'conversations.replies': () => ({
        ok: true,
        messages: [
          {
            ts: THREAD_TS,
            user: 'U0HARY',
            text: 'see this',
            files: [{ id: 'F1', name: 'shot.png', mimetype: 'image/png', size: 9 }],
          },
        ],
      }),
      'users.info': () => ({ ok: true, user: { name: 'hary.a', profile: { display_name: 'hary' } } }),
    });
    expect(await adapter().fetchMessages({ thread_ref: THREAD_REF, limit: 10 })).toEqual({
      messages: [
        {
          id: THREAD_TS,
          author: 'hary',
          mention: '<@U0HARY>',
          text: 'see this',
          from_agent: false,
          files: [{ id: 'F1', name: 'shot.png', mime: 'image/png', size: 9 }],
        },
      ],
      before: undefined,
    });
  });

  it("downloads a thread's files by id with the bot token", async () => {
    const calls = fakeSlackApi({
      'files.info': () => ({
        ok: true,
        file: {
          id: 'F1',
          name: 'shot.png',
          mimetype: 'image/png',
          size: 9,
          url_private: 'https://files.slack.com/files-pri/T0-F1/shot.png',
          channels: ['C0ENG'],
          shares: { public: { C0ENG: [{ ts: '1765371300.000100', thread_ts: THREAD_TS }] } },
        },
      }),
    });

    expect(await downloads(adapter(), { thread_ref: THREAD_REF, file_ids: ['F1'] })).toEqual([
      {
        id: 'F1',
        filename: 'shot.png',
        mime: 'image/png',
        content: Buffer.from('png-bytes'),
      },
    ]);
    expect(calls.map(call => call.method)).toEqual(['files.info', 'files.fetch']);
  });

  it('downloads a DM file that Slack shared in that conversation', async () => {
    fakeSlackApi({
      'files.info': () => ({
        ok: true,
        file: {
          id: 'F1',
          name: 'shot.png',
          mimetype: 'image/png',
          size: 9,
          url_private_download: 'https://files.slack.com/files-pri/T0-F1/download/shot.png',
          ims: ['D0DM'],
        },
      }),
    });

    expect(await downloads(adapter(), { thread_ref: DM_REF, file_ids: ['F1'] })).toEqual([
      {
        id: 'F1',
        filename: 'shot.png',
        mime: 'image/png',
        content: Buffer.from('png-bytes'),
      },
    ]);
  });

  it('refuses a file in the channel when Slack does not say which thread it is in', async () => {
    const calls = fakeSlackApi({
      'files.info': () => ({
        ok: true,
        file: {
          id: 'F1',
          name: 'shot.png',
          url_private: 'https://files.slack.com/files-pri/T0-F1/shot.png',
          channels: ['C0ENG'],
        },
      }),
    });
    expect(await downloads(adapter(), { thread_ref: THREAD_REF, file_ids: ['F1'] })).toEqual([
      { id: 'F1', error: 'Slack file F1 is not in this thread.' },
    ]);
    expect(calls.map(call => call.method)).toEqual(['files.info']);
  });

  it('downloads files at the same time, giving each as soon as it arrives', async () => {
    fakeSlackApi({
      'files.info': params => {
        const id = params.get('file') ?? '';
        return {
          ok: true,
          file: { id, name: id, url_private: `https://files.slack.com/${id}`, ims: ['D0DM'] },
        };
      },
    });
    let finishFirst = () => {};
    const first = new Promise<void>(resolve => {
      finishFirst = resolve;
    });
    jest.spyOn(globalThis, 'fetch').mockImplementation(async input => {
      if (String(input).endsWith('/F1')) {
        await first;
      } else {
        // F1 can finish only once F2 is requested, so downloading in turn would hang.
        setImmediate(finishFirst);
      }
      return new Response('bytes');
    });
    const results = await downloads(adapter(), { thread_ref: DM_REF, file_ids: ['F1', 'F2'] });
    expect(results.map(result => result.id)).toEqual(['F2', 'F1']);
  });

  it('does not download from an internal host, directly or through a redirect', async () => {
    const internal = 'https://169.254.169.254/latest/meta-data';
    const remoteFile = (url_private: string) => ({
      'files.info': () => ({ ok: true, file: { id: 'F1', name: 'doc', url_private, ims: ['D0DM'] } }),
    });

    const calls = fakeSlackApi(remoteFile(internal));
    expect(await downloads(adapter(), { thread_ref: DM_REF, file_ids: ['F1'] })).toEqual([
      { id: 'F1', error: 'Outbound URL blocked for host "169.254.169.254"' },
    ]);
    expect(calls.map(call => call.method)).toEqual(['files.info']);

    fakeSlackApi(remoteFile('https://files.example.com/doc'));
    const fetched = jest
      .spyOn(globalThis, 'fetch')
      .mockImplementation(() => Promise.resolve(new Response(null, { status: 302, headers: { location: internal } })));
    fetched.mockClear();
    expect(await downloads(adapter(), { thread_ref: DM_REF, file_ids: ['F1'] })).toEqual([
      { id: 'F1', error: 'Outbound URL blocked for host "169.254.169.254"' },
    ]);
    expect(fetched.mock.calls.map(([url]) => url)).toEqual(['https://files.example.com/doc']);
  });

  it('stops downloading at the size limit when Slack reports no size', async () => {
    fakeSlackApi({
      'files.info': () => ({
        ok: true,
        file: {
          id: 'F1',
          name: 'big.bin',
          url_private: 'https://files.slack.com/files-pri/T0-F1/big.bin',
          ims: ['D0DM'],
        },
      }),
    });
    const chunk = new Uint8Array(1024 * 1024);
    let sent = 0;
    const cancel = jest.fn();
    // Never ends by itself, and carries no content-length.
    const body = new ReadableStream<Uint8Array>({
      pull: controller => {
        sent += 1;
        if (sent > 100) {
          controller.error(new Error('read far past the limit'));
          return;
        }
        controller.enqueue(chunk);
      },
      cancel,
    });
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(body));

    expect(await downloads(adapter(), { thread_ref: DM_REF, file_ids: ['F1'] })).toEqual([
      { id: 'F1', error: 'Slack file big.bin is too large (max 20971520 bytes).' },
    ]);
    expect(cancel).toHaveBeenCalled();
    expect(sent).toBeLessThan(25);
  });

  it('fails when the named file is not in the thread', async () => {
    fakeSlackApi({
      'files.info': () => ({
        ok: true,
        file: {
          id: 'F1',
          name: 'shot.png',
          mimetype: 'image/png',
          size: 9,
          url_private: 'https://files.slack.com/files-pri/T0-F1/shot.png',
          channels: ['C0ENG'],
          shares: { public: { C0ENG: [{ ts: '1765371999.000100', thread_ts: '1765371999.000100' }] } },
        },
      }),
    });
    expect(await downloads(adapter(), { thread_ref: THREAD_REF, file_ids: ['F1'] })).toEqual([
      { id: 'F1', error: 'Slack file F1 is not in this thread.' },
    ]);
  });
});
