import { describe, expect, it } from 'vitest';
import type { ModelMessageDeltaEvent, ModelMessageEvent } from '../../src/server/events.js';
import { mergeEventDelta } from '../../src/server/eventUtils.js';

describe('mergeEventDelta', () => {
  it('preserves the built-in server name from a streamed tool call', () => {
    const event: ModelMessageEvent = {
      type: 'model.message',
      id: 'message-1',
      threadId: 'main',
      createdAt: new Date(0).toISOString(),
      toolCalls: [],
    };
    const delta: ModelMessageDeltaEvent = {
      type: 'model.message.delta',
      id: event.id,
      threadId: event.threadId,
      toolCalls: [
        {
          index: 0,
          id: 'call-1',
          function: { name: 'update_current_session', arguments: '{}' },
          toolInfo: {
            type: 'trueforge-system',
            name: 'update_current_session',
            serverName: 'trueforge:mcp',
          },
        },
      ],
    };

    mergeEventDelta(event, delta);

    expect(event.toolCalls?.[0]?.toolInfo).toEqual({
      type: 'trueforge-system',
      name: 'update_current_session',
      serverName: 'trueforge:mcp',
    });
  });

  it('preserves the built-in server name when the server sends truefoundry-system', () => {
    const event: ModelMessageEvent = {
      type: 'model.message',
      id: 'message-3',
      threadId: 'main',
      createdAt: new Date(0).toISOString(),
      toolCalls: [],
    };
    const delta: ModelMessageDeltaEvent = {
      type: 'model.message.delta',
      id: event.id,
      threadId: event.threadId,
      toolCalls: [
        {
          index: 0,
          id: 'call-3',
          function: { name: 'update_current_session', arguments: '{}' },
          toolInfo: {
            type: 'truefoundry-system',
            name: 'update_current_session',
            serverName: 'trueforge:mcp',
          },
        },
      ],
    };

    mergeEventDelta(event, delta);

    expect(event.toolCalls?.[0]?.toolInfo).toEqual({
      type: 'truefoundry-system',
      name: 'update_current_session',
      serverName: 'trueforge:mcp',
    });
  });

  it('omits an empty built-in server name from a streamed tool call', () => {
    const event: ModelMessageEvent = {
      type: 'model.message',
      id: 'message-2',
      threadId: 'main',
      createdAt: new Date(0).toISOString(),
      toolCalls: [],
    };
    const delta: ModelMessageDeltaEvent = {
      type: 'model.message.delta',
      id: event.id,
      threadId: event.threadId,
      toolCalls: [
        {
          index: 0,
          id: 'call-2',
          function: { name: 'create_sub_agent', arguments: '{}' },
          toolInfo: {
            type: 'trueforge-system',
            name: 'create_sub_agent',
            serverName: '',
          },
        },
      ],
    };

    mergeEventDelta(event, delta);

    expect(event.toolCalls?.[0]?.toolInfo).toEqual({
      type: 'trueforge-system',
      name: 'create_sub_agent',
    });
  });
});
