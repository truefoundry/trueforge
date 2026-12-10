import { parseSlackWebhookBody } from '@chat-adapter/slack/webhook';
import { decideInbound, parseSlackThreadReply, type SlackInboundMessage } from '../../../../src/channels/slack/gate';
import type { TriggerRespondTo } from '../../../../src/schemas/trigger';

const BOT = 'U0BOT';

/** Runs a raw Slack event through the SDK parser and thread-reply reader, as the webhook does. */
function inbound(event: Record<string, unknown>): SlackInboundMessage {
  const payload = parseSlackWebhookBody(
    JSON.stringify({
      type: 'event_callback',
      api_app_id: 'A0APP',
      team_id: 'T0TEAM',
      event_id: 'Ev0001',
      event: { type: 'message', ts: '1765371234.000100', channel: 'C0ENG', ...event },
    }),
    { contentType: 'application/json' },
  );
  const message =
    payload.kind === 'app_mention' || payload.kind === 'direct_message'
      ? payload
      : payload.kind === 'unsupported'
        ? parseSlackThreadReply(payload)
        : undefined;
  if (message === undefined) {
    throw new Error(`expected an inbound message, got ${payload.kind}`);
  }
  return message;
}

function decide(
  message: SlackInboundMessage,
  {
    respondTo = 'mention_and_dm',
    subscribedThread = false,
  }: { respondTo?: TriggerRespondTo; subscribedThread?: boolean } = {},
) {
  return decideInbound({ message, botUserId: BOT, respondTo, subscribedThread });
}

describe('decideInbound', () => {
  it('responds to an app_mention, keyed by the thread root', () => {
    expect(
      decide(inbound({ type: 'app_mention', user: 'U0HUMAN', text: `<@${BOT}> hi`, thread_ts: '1765370000.000100' })),
    ).toEqual({ action: 'respond', reason: 'mention', thread_ref: 'slack:T0TEAM:C0ENG:1765370000.000100' });
  });

  it('uses the message ts as the thread root for a top-level mention', () => {
    expect(
      decide(inbound({ type: 'app_mention', user: 'U0HUMAN', text: `<@${BOT}> hi` }), { respondTo: 'mention' }),
    ).toEqual({
      action: 'respond',
      reason: 'mention',
      thread_ref: 'slack:T0TEAM:C0ENG:1765371234.000100',
    });
  });

  it('ignores an app_mention whose handle only appears inside code', () => {
    expect(decide(inbound({ type: 'app_mention', user: 'U0HUMAN', text: `try \`<@${BOT}>\` in the config` }))).toEqual({
      action: 'ignore',
      reason: 'not_addressed',
    });
  });

  it('responds to a DM unless DMs are disabled', () => {
    const dm = inbound({ channel_type: 'im', channel: 'D0DM', user: 'U0HUMAN', text: 'hi' });
    expect(decide(dm, { respondTo: 'dm_only' })).toMatchObject({ action: 'respond', reason: 'dm' });
    expect(decide(dm, { respondTo: 'mention' })).toEqual({ action: 'ignore', reason: 'dms_disabled' });
  });

  it('ignores mentions when only DMs are enabled', () => {
    expect(
      decide(inbound({ type: 'app_mention', user: 'U0HUMAN', text: `<@${BOT}> hi` }), { respondTo: 'dm_only' }),
    ).toEqual({
      action: 'ignore',
      reason: 'mentions_disabled',
    });
  });

  it('ignores its own messages', () => {
    expect(decide(inbound({ channel_type: 'im', user: BOT, bot_id: 'B0BOT', text: 'done' }))).toEqual({
      action: 'ignore',
      reason: 'own_message',
    });
  });

  it('ignores other bots unless they mention this bot', () => {
    expect(decide(inbound({ channel_type: 'im', user: 'U0OTHER', bot_id: 'B0OTHER', text: 'hello' }))).toEqual({
      action: 'ignore',
      reason: 'other_bot',
    });
    expect(
      decide(inbound({ type: 'app_mention', user: 'U0OTHER', bot_id: 'B0OTHER', text: `<@${BOT}> ping` })),
    ).toMatchObject({ action: 'respond', reason: 'mention' });
  });

  it('ignores edits and deletions', () => {
    expect(decide(inbound({ subtype: 'message_changed', channel_type: 'im' }))).toEqual({
      action: 'ignore',
      reason: 'ignored_subtype',
    });
  });

  describe('thread replies', () => {
    const reply = (event: Record<string, unknown> = {}) =>
      inbound({
        channel_type: 'channel',
        user: 'U0HUMAN',
        text: 'and the 2pm deploy?',
        ts: '1765371300.000100',
        thread_ts: '1765370000.000100',
        ...event,
      });

    it('continue a subscribed thread without a mention', () => {
      expect(decide(reply(), { subscribedThread: true })).toEqual({
        action: 'respond',
        reason: 'thread_reply',
        thread_ref: 'slack:T0TEAM:C0ENG:1765370000.000100',
      });
    });

    it('are ignored in threads the bot is not in', () => {
      expect(decide(reply())).toEqual({ action: 'ignore', reason: 'not_addressed' });
    });

    it('that mention the bot are left to the app_mention event', () => {
      expect(decide(reply({ text: `<@${BOT}> and the deploy?` }), { subscribedThread: true })).toEqual({
        action: 'ignore',
        reason: 'duplicate_of_app_mention',
      });
    });

    it('do not include top-level channel messages', () => {
      expect(() => inbound({ channel_type: 'channel', user: 'U0HUMAN', text: 'lunch?' })).toThrow('unsupported');
    });
  });
});
