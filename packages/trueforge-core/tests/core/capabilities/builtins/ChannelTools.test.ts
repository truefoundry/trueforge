import { InstructionBuilder } from '../../../../src/core/InstructionBuilder';
import {
  CHANNEL_FETCH_THREAD_TOOL_NAME,
  CHANNEL_REACT_TOOL_NAME,
  CHANNEL_REPLY_TOOL_NAME,
  channelTools,
} from '../../../../src/core/capabilities/builtins/ChannelTools';
import type { IChannelClient } from '../../../../src/core/channels/ChannelClient';
import { isCallToolResponseResult } from '../../../../src/core/mcp/IMCPServer';
import { NOOP_AGENT_TRACING } from '../../../../src/core/tracing/NoopAgentTracing';

const THREAD_REF = 'slack:T1:C1:100.0';
const MESSAGE_ID = '105.0';

function makeChannel() {
  const postInThread = jest.fn((_input: Parameters<IChannelClient['postInThread']>[0]) => Promise.resolve());
  const react = jest.fn((_input: Parameters<IChannelClient['react']>[0]) => Promise.resolve());
  const fetchThread = jest.fn((_input: Parameters<IChannelClient['fetchThread']>[0]) =>
    Promise.resolve({
      messages: [
        { id: '100.0', author: 'hary', mention: '<@U0HARY>', text: 'deploy is failing', from_agent: false },
        { id: '101.0', author: 'support', mention: '<@U0BOT>', text: 'Looking', from_agent: true },
        { id: MESSAGE_ID, author: 'hary', mention: '<@U0HARY>', text: '@support any update?', from_agent: false },
      ],
      before: 'cursor-1',
    }),
  );
  const channel: IChannelClient = { name: 'support', postInThread, react, fetchThread };
  return { channel, postInThread, react, fetchThread };
}

function toolSetFor(channel: IChannelClient) {
  const capability = channelTools({
    context: { channels: [channel], origin: { channel, thread_ref: THREAD_REF, message_id: MESSAGE_ID } },
    tracing: NOOP_AGENT_TRACING,
  });
  const toolSet = capability.systemToolSets?.[0];
  if (toolSet === undefined) {
    throw new Error('expected a channel tool set');
  }
  return { capability, toolSet };
}

async function call(channel: IChannelClient, name: string, args: Record<string, unknown>): Promise<unknown> {
  const response = await toolSetFor(channel).toolSet.callTool({ name, arguments: args });
  if (!isCallToolResponseResult(response)) {
    throw new Error('expected a tool result');
  }
  const [content] = response.result.content;
  return content?.type === 'text' ? JSON.parse(content.text) : undefined;
}

describe('channelTools', () => {
  it('lists the thread tools and tells the agent to answer through them', async () => {
    const { channel } = makeChannel();
    const { capability, toolSet } = toolSetFor(channel);
    const listed = await toolSet.listTools();
    if ('authRequired' in listed) {
      throw new Error('expected listTools result');
    }
    expect(listed.result.tools.map(tool => tool.name)).toEqual([
      CHANNEL_REPLY_TOOL_NAME,
      CHANNEL_REACT_TOOL_NAME,
      CHANNEL_FETCH_THREAD_TOOL_NAME,
    ]);
    const builder = new InstructionBuilder('capabilities');
    capability.instructionBuilders?.[0]?.(builder);
    expect(builder.build()).toContain(`post with ${CHANNEL_REPLY_TOOL_NAME}`);
  });

  it('replies and reacts on the answered thread and message', async () => {
    const { channel, postInThread, react } = makeChannel();
    expect(await call(channel, CHANNEL_REPLY_TOOL_NAME, { text: 'Rolled back.' })).toEqual({ posted: true });
    expect(postInThread).toHaveBeenCalledWith({ thread_ref: THREAD_REF, markdown: 'Rolled back.' });

    await call(channel, CHANNEL_REACT_TOOL_NAME, { emoji: ':eyes:' });
    expect(react).toHaveBeenCalledWith({ thread_ref: THREAD_REF, message_id: MESSAGE_ID, emoji: 'eyes' });
  });

  it('reads the thread up to the answered message, with how to mention each author and its own posts as you', async () => {
    const { channel, fetchThread } = makeChannel();
    expect(await call(channel, CHANNEL_FETCH_THREAD_TOOL_NAME, { before: 'cursor-0' })).toEqual({
      messages: [
        { from: 'hary', mention: '<@U0HARY>', text: 'deploy is failing' },
        { from: 'you', text: 'Looking' },
        { from: 'hary', mention: '<@U0HARY>', text: '@support any update?' },
      ],
      before: 'cursor-1',
    });
    expect(fetchThread).toHaveBeenCalledWith({ thread_ref: THREAD_REF, before: 'cursor-0', limit: 30 });
  });
});
