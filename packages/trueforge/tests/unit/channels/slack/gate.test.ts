import { parseSlackWebhookBody } from '@chat-adapter/slack/webhook';
import { decideInbound, type SlackInboundMessage } from '../../../../src/channels/slack/gate';

const BOT = 'U0BOT';

/** Runs a raw Slack event through the SDK parser, as the webhook does. */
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
  if (payload.kind !== 'app_mention' && payload.kind !== 'direct_message') {
    throw new Error(`expected an inbound message, got ${payload.kind}`);
  }
  return payload;
}

describe('decideInbound', () => {
  it('responds to an app_mention, keyed by the thread root', () => {
    expect(
      decideInbound({
        message: inbound({
          type: 'app_mention',
          user: 'U0HUMAN',
          text: `<@${BOT}> hi`,
          thread_ts: '1765370000.000100',
        }),
        botUserId: BOT,
        respondTo: 'mention_and_dm',
      }),
    ).toEqual({ action: 'respond', reason: 'mention', thread_ref: 'slack:T0TEAM:C0ENG:1765370000.000100' });
  });

  it('uses the message ts as the thread root for a top-level mention', () => {
    expect(
      decideInbound({
        message: inbound({ type: 'app_mention', user: 'U0HUMAN', text: `<@${BOT}> hi` }),
        botUserId: BOT,
        respondTo: 'mention',
      }),
    ).toEqual({ action: 'respond', reason: 'mention', thread_ref: 'slack:T0TEAM:C0ENG:1765371234.000100' });
  });

  it('ignores an app_mention whose handle only appears inside code', () => {
    expect(
      decideInbound({
        message: inbound({ type: 'app_mention', user: 'U0HUMAN', text: `try \`<@${BOT}>\` in the config` }),
        botUserId: BOT,
        respondTo: 'mention_and_dm',
      }),
    ).toEqual({ action: 'ignore', reason: 'not_addressed' });
  });

  it('responds to a DM unless DMs are disabled', () => {
    const dm = inbound({ channel_type: 'im', channel: 'D0DM', user: 'U0HUMAN', text: 'hi' });
    expect(decideInbound({ message: dm, botUserId: BOT, respondTo: 'dm_only' })).toMatchObject({
      action: 'respond',
      reason: 'dm',
    });
    expect(decideInbound({ message: dm, botUserId: BOT, respondTo: 'mention' })).toEqual({
      action: 'ignore',
      reason: 'dms_disabled',
    });
  });

  it('ignores mentions when only DMs are enabled', () => {
    expect(
      decideInbound({
        message: inbound({ type: 'app_mention', user: 'U0HUMAN', text: `<@${BOT}> hi` }),
        botUserId: BOT,
        respondTo: 'dm_only',
      }),
    ).toEqual({ action: 'ignore', reason: 'mentions_disabled' });
  });

  it('ignores its own messages', () => {
    expect(
      decideInbound({
        message: inbound({ channel_type: 'im', user: BOT, bot_id: 'B0BOT', text: 'done' }),
        botUserId: BOT,
        respondTo: 'mention_and_dm',
      }),
    ).toEqual({ action: 'ignore', reason: 'own_message' });
  });

  it('ignores other bots unless they mention this bot', () => {
    expect(
      decideInbound({
        message: inbound({ channel_type: 'im', user: 'U0OTHER', bot_id: 'B0OTHER', text: 'hello' }),
        botUserId: BOT,
        respondTo: 'mention_and_dm',
      }),
    ).toEqual({ action: 'ignore', reason: 'other_bot' });
    expect(
      decideInbound({
        message: inbound({ type: 'app_mention', user: 'U0OTHER', bot_id: 'B0OTHER', text: `<@${BOT}> ping` }),
        botUserId: BOT,
        respondTo: 'mention_and_dm',
      }),
    ).toMatchObject({ action: 'respond', reason: 'mention' });
  });

  it('ignores edits and deletions', () => {
    expect(
      decideInbound({
        message: inbound({ subtype: 'message_changed', channel_type: 'im' }),
        botUserId: BOT,
        respondTo: 'mention_and_dm',
      }),
    ).toEqual({ action: 'ignore', reason: 'ignored_subtype' });
  });
});
