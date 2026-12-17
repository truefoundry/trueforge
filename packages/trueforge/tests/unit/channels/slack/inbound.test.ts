import { createHmac } from 'node:crypto';
import { isSignedSlackRequest, slackInboundEvent } from '../../../../src/channels/slack/inbound';

const BOT_USER_ID = 'U0BOT';

function payload(event: Record<string, unknown>) {
  return {
    type: 'event_callback',
    api_app_id: 'A0APP',
    authorizations: [{ user_id: BOT_USER_ID, is_bot: true }],
    event: { channel: 'C0ENG', user: 'U0HUMAN', ts: '1765371300.000100', ...event },
  };
}

function signatureHeaders({ body, secret }: { body: string; secret: string }): Headers {
  const timestamp = String(Math.floor(Date.now() / 1000));
  return new Headers({
    'x-slack-request-timestamp': timestamp,
    'x-slack-signature': `v0=${createHmac('sha256', secret).update(`v0:${timestamp}:${body}`).digest('hex')}`,
  });
}

describe('isSignedSlackRequest', () => {
  it('accepts the signing secret the request was signed with and nothing else', async () => {
    const body = JSON.stringify(payload({ type: 'app_mention' }));
    const headers = signatureHeaders({ body, secret: 'test-signing-secret' });
    await expect(isSignedSlackRequest({ body, headers, signingSecret: 'test-signing-secret' })).resolves.toBe(true);
    await expect(isSignedSlackRequest({ body, headers, signingSecret: 'other-secret' })).resolves.toBe(false);
    await expect(
      isSignedSlackRequest({ body, headers: new Headers(), signingSecret: 'test-signing-secret' }),
    ).resolves.toBe(false);
  });
});

describe('slackInboundEvent', () => {
  it('keys an app mention by its own ts, starting a thread', () => {
    expect(slackInboundEvent(payload({ type: 'app_mention', text: `<@${BOT_USER_ID}> hi` }))).toEqual({
      message: { route: 'app_mention', mentionsBot: true, fromBot: false, isThreadReply: false },
      messageId: '1765371300.000100',
      threadId: 'slack:C0ENG:1765371300.000100',
    });
  });

  it('marks the plain-message twin of a mention as mentioning the bot, so the gate can drop it', () => {
    const twin = slackInboundEvent(payload({ type: 'message', channel_type: 'channel', text: `<@${BOT_USER_ID}> hi` }));
    expect(twin?.message).toMatchObject({ route: 'message', mentionsBot: true });
  });

  it('keeps a DM a DM, the whole DM being one thread', () => {
    const dm = slackInboundEvent(
      payload({ type: 'message', channel: 'D0DM', channel_type: 'im', text: `<@${BOT_USER_ID}> hi` }),
    );
    expect(dm).toMatchObject({ message: { route: 'direct_message' }, threadId: 'slack:D0DM:' });
  });

  it('marks a plain thread reply as such, keyed by its thread', () => {
    const reply = slackInboundEvent(
      payload({ type: 'message', channel_type: 'channel', thread_ts: '1765371234.000100', text: 'and then?' }),
    );
    expect(reply).toMatchObject({
      message: { route: 'message', mentionsBot: false, isThreadReply: true },
      threadId: 'slack:C0ENG:1765371234.000100',
    });
  });

  it("marks other bots' messages and drops the bot's own, edits and non-message events", () => {
    expect(slackInboundEvent(payload({ type: 'message', bot_id: 'B0OTHER', text: 'hello' }))?.message.fromBot).toBe(
      true,
    );
    expect(slackInboundEvent(payload({ type: 'message', user: BOT_USER_ID, text: 'done' }))).toBeUndefined();
    expect(slackInboundEvent(payload({ type: 'message', subtype: 'message_changed' }))).toBeUndefined();
    expect(slackInboundEvent(payload({ type: 'reaction_added' }))).toBeUndefined();
    expect(slackInboundEvent({ type: 'url_verification', challenge: 'c' })).toBeUndefined();
  });
});
