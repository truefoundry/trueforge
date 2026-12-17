import { createLogger } from 'winston';
import { SlackChannelClient } from '../../../../src/channels/slack/slackChannelClient';
import { parseSlackThreadRef, slackThreadRef } from '../../../../src/channels/slack/slackThreadRef';

const THREAD_TS = '1765371234.000100';
const THREAD_REF = `slack:T0TEAM:C0ENG:${THREAD_TS}`;
const DM_REF = 'slack:T0TEAM:D0DM:';
const BOT_USER_ID = 'U0BOT';

type SlackHandler = (params: URLSearchParams) => Record<string, unknown>;

/** Stands in for the Slack Web API; records each call's method and form parameters. */
function fakeSlackApi(handlers: Record<string, SlackHandler>) {
  const calls: { method: string; params: URLSearchParams }[] = [];
  jest.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
    const method = new URL(input instanceof Request ? input.url : input).pathname.split('/').pop() ?? '';
    const params = new URLSearchParams(typeof init?.body === 'string' ? init.body : '');
    calls.push({ method, params });
    const body = handlers[method]?.(params) ?? { ok: false, error: 'unknown_method' };
    return Promise.resolve(Response.json(body));
  });
  return calls;
}

function client() {
  const logger = createLogger({ silent: true });
  const warn = jest.spyOn(logger, 'warn');
  return {
    warn,
    client: new SlackChannelClient({ name: 'slack', botToken: 'xoxb-test', botUserId: BOT_USER_ID, logger }),
  };
}

afterEach(() => {
  jest.restoreAllMocks();
});

describe('slackThreadRef', () => {
  it('names a thread by workspace, channel and parent ts, and reads it back', () => {
    expect(slackThreadRef({ teamId: 'T0TEAM', channel: 'C0ENG', threadTs: THREAD_TS })).toBe(THREAD_REF);
    expect(parseSlackThreadRef(THREAD_REF)).toEqual({ teamId: 'T0TEAM', channel: 'C0ENG', threadTs: THREAD_TS });
    expect(parseSlackThreadRef(DM_REF)).toEqual({ teamId: 'T0TEAM', channel: 'D0DM', threadTs: '' });
    expect(() => parseSlackThreadRef('teams:abc')).toThrow('Not a Slack thread ref');
  });
});

describe('SlackChannelClient', () => {
  it('posts, reacts and sets status in the thread, remembering where it posted', async () => {
    const calls = fakeSlackApi({
      'chat.postMessage': () => ({ ok: true, ts: '1765371400.000100' }),
      'reactions.add': () => ({ ok: true }),
      'assistant.threads.setStatus': () => ({ ok: true }),
    });
    const { client: slack } = client();
    expect(slack.postedIn(THREAD_REF)).toBe(false);

    await slack.postInThread({ thread_ref: THREAD_REF, markdown: 'Rolled **back**.' });
    await slack.react({ thread_ref: THREAD_REF, message_id: '1765371300.000100', emoji: 'eyes' });
    await slack.setStatus({ thread_ref: THREAD_REF, text: 'Checking…' });

    expect(calls.map(({ method, params }) => [method, Object.fromEntries(params)])).toEqual([
      ['chat.postMessage', { channel: 'C0ENG', markdown_text: 'Rolled **back**.', thread_ts: THREAD_TS }],
      ['reactions.add', { channel: 'C0ENG', timestamp: '1765371300.000100', name: 'eyes' }],
      ['assistant.threads.setStatus', { channel_id: 'C0ENG', thread_ts: THREAD_TS, status: 'Checking…' }],
    ]);
    expect(slack.postedIn(THREAD_REF)).toBe(true);
  });

  it('answers a DM outside a thread at the top level, with no status line', async () => {
    const calls = fakeSlackApi({ 'chat.postMessage': () => ({ ok: true, ts: '1765371400.000100' }) });
    const { client: slack } = client();
    await slack.postInThread({ thread_ref: DM_REF, markdown: 'Hi.' });
    await slack.setStatus({ thread_ref: DM_REF, text: 'Checking…' });
    expect(calls.map(({ method, params }) => [method, Object.fromEntries(params)])).toEqual([
      ['chat.postMessage', { channel: 'D0DM', markdown_text: 'Hi.' }],
    ]);
  });

  it('logs a status Slack refuses instead of failing the tool', async () => {
    fakeSlackApi({ 'assistant.threads.setStatus': () => ({ ok: false, error: 'not_allowed' }) });
    const { client: slack, warn } = client();
    await expect(slack.setStatus({ thread_ref: THREAD_REF, text: 'Checking…' })).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith('Slack: could not set the thread status', expect.anything());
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
    const { client: slack } = client();

    expect(await slack.fetchThread({ thread_ref: THREAD_REF, limit: 3 })).toEqual({
      messages: [
        { id: '1765371300.000100', author: 'support', text: 'Looking.', from_agent: true },
        { id: '1765371400.000100', author: 'hary', text: 'any luck?', from_agent: false },
        { id: '1765371500.000100', author: 'deploy-bot', text: 'Deploy rolled back.', from_agent: false },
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
    const { client: slack } = client();
    expect(await slack.fetchThread({ thread_ref: DM_REF, limit: 2 })).toEqual({
      messages: [
        { id: '1765371300.000100', author: 'deploy-bot', text: 'first', from_agent: false },
        { id: '1765371400.000100', author: 'deploy-bot', text: 'second', from_agent: false },
      ],
      before: '1765371300.000100',
    });
  });
});
