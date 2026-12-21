import { createLogger } from 'winston';
import { SlackChannelAdapter } from '../../../../src/channels/slack/slackChannelAdapter';

const THREAD_TS = '1765371234.000100';
const THREAD_REF = `slack:C0ENG:${THREAD_TS}`;
const DM_REF = 'slack:D0DM:';
const BOT_USER_ID = 'U0BOT';

type SlackHandler = (params: URLSearchParams) => Record<string, unknown>;

/** Stands in for the Slack Web API, which names the bot user `BOT_USER_ID`; records each call's method and form parameters. */
function fakeSlackApi(handlers: Record<string, SlackHandler>) {
  const calls: { method: string; params: URLSearchParams }[] = [];
  const all: Record<string, SlackHandler> = {
    'auth.test': () => ({ ok: true, team_id: 'T0TEAM', bot_id: 'B0BOT', user_id: BOT_USER_ID }),
    ...handlers,
  };
  jest.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
    const method = new URL(input instanceof Request ? input.url : input).pathname.split('/').pop() ?? '';
    const params = new URLSearchParams(typeof init?.body === 'string' ? init.body : '');
    calls.push({ method, params });
    const body = all[method]?.(params) ?? { ok: false, error: 'unknown_method' };
    return Promise.resolve(Response.json(body));
  });
  return calls;
}

function adapter() {
  const logger = createLogger({ silent: true });
  return new SlackChannelAdapter({ botToken: 'xoxb-test', logger });
}

afterEach(() => {
  jest.restoreAllMocks();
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
        { id: '1765371300.000100', author: 'support', mention: '<@U0BOT>', text: 'Looking.', from_agent: true },
        { id: '1765371400.000100', author: 'hary', mention: '<@U0HARY>', text: 'any luck?', from_agent: false },
        {
          id: '1765371500.000100',
          author: 'deploy-bot',
          mention: undefined,
          text: 'Deploy rolled back.',
          from_agent: false,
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
        { id: '1765371300.000100', author: 'deploy-bot', text: 'first', from_agent: false },
        { id: '1765371400.000100', author: 'deploy-bot', text: 'second', from_agent: false },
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

  it('starts a new thread with a top-level message and returns its thread ref', async () => {
    const calls = fakeSlackApi({
      'chat.postMessage': () => ({ ok: true, channel: 'C0ENG', ts: '1765371600.000100' }),
    });
    expect(await adapter().startThread({ destination: 'C0ENG', markdown: 'Daily **summary**' })).toEqual({
      thread_ref: 'slack:C0ENG:1765371600.000100',
    });
    expect(calls.map(({ method, params }) => [method, Object.fromEntries(params)])).toEqual([
      ['chat.postMessage', { channel: 'C0ENG', markdown_text: 'Daily **summary**' }],
    ]);
  });
});
