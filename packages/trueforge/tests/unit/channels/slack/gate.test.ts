import { decideInbound, type InboundMessage } from '../../../../src/channels/slack/gate';

function message(overrides: Partial<InboundMessage> = {}): InboundMessage {
  return { route: 'app_mention', mentionsBot: true, fromBot: false, isThreadReply: false, ...overrides };
}

function decide({
  inbound,
  continuesConversation = true,
  subscribedThread = false,
}: {
  inbound: InboundMessage;
  continuesConversation?: boolean;
  subscribedThread?: boolean;
}) {
  return decideInbound({ message: inbound, continuesConversation, subscribedThread });
}

const dm = message({ route: 'direct_message', mentionsBot: false });
const threadReply = message({ route: 'message', mentionsBot: false, isThreadReply: true });

describe('decideInbound', () => {
  it('responds to an app mention and a direct message, whether or not the conversation continues', () => {
    expect(decide({ inbound: message() })).toEqual({ action: 'respond', reason: 'mention' });
    expect(decide({ inbound: dm })).toEqual({ action: 'respond', reason: 'dm' });
    expect(decide({ inbound: message(), continuesConversation: false })).toEqual({
      action: 'respond',
      reason: 'mention',
    });
    expect(decide({ inbound: dm, continuesConversation: false })).toEqual({ action: 'respond', reason: 'dm' });
  });

  it('leaves a mention delivered as a plain message to its app_mention twin', () => {
    expect(decide({ inbound: message({ route: 'message' }) })).toEqual({
      action: 'ignore',
      reason: 'duplicate_of_app_mention',
    });
  });

  it('ignores other bots unless they mention this bot', () => {
    expect(decide({ inbound: { ...dm, fromBot: true } })).toEqual({ action: 'ignore', reason: 'other_bot' });
    expect(decide({ inbound: message({ fromBot: true }) })).toEqual({ action: 'respond', reason: 'mention' });
  });

  it('continues a thread only when it is subscribed and the channel continues conversations', () => {
    expect(decide({ inbound: threadReply })).toEqual({ action: 'ignore', reason: 'thread_not_subscribed' });
    expect(decide({ inbound: threadReply, subscribedThread: true })).toEqual({
      action: 'respond',
      reason: 'thread_reply',
    });
    expect(decide({ inbound: threadReply, subscribedThread: true, continuesConversation: false })).toEqual({
      action: 'ignore',
      reason: 'conversation_not_continued',
    });
  });

  it('ignores top-level channel chatter', () => {
    expect(decide({ inbound: message({ route: 'message', mentionsBot: false }) })).toEqual({
      action: 'ignore',
      reason: 'not_addressed',
    });
  });
});
