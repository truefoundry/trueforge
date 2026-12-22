import { InstructionBuilder } from '../../../../src/core/InstructionBuilder';
import {
  CHANNEL_FETCH_MESSAGES_TOOL_NAME,
  CHANNEL_LIST_DESTINATIONS_TOOL_NAME,
  CHANNEL_REACT_TOOL_NAME,
  CHANNEL_REPLY_TOOL_NAME,
  CHANNEL_START_THREAD_TOOL_NAME,
  channelTools,
} from '../../../../src/core/capabilities/builtins/ChannelTools';
import type { IChannelAdapter } from '../../../../src/core/channels/ChannelAdapter';
import { isCallToolResponseResult } from '../../../../src/core/mcp/IMCPServer';
import { NOOP_AGENT_TRACING } from '../../../../src/core/tracing/NoopAgentTracing';

const THREAD_REF = 'slack:C1:100.0';
const MESSAGE_ID = '105.0';

function makeChannel({ selfSubscribe = true }: { selfSubscribe?: boolean } = {}) {
  const reply = jest.fn((_input: Parameters<IChannelAdapter['reply']>[0]) => Promise.resolve());
  const react = jest.fn((_input: Parameters<IChannelAdapter['react']>[0]) => Promise.resolve());
  const fetchMessages = jest.fn((_input: Parameters<IChannelAdapter['fetchMessages']>[0]) =>
    Promise.resolve({
      messages: [
        { id: '100.0', author: 'hary', mention: '<@U0HARY>', text: 'deploy is failing', from_agent: false },
        { id: '101.0', author: 'support', mention: '<@U0BOT>', text: 'Looking', from_agent: true },
        { id: MESSAGE_ID, author: 'hary', mention: '<@U0HARY>', text: '@support any update?', from_agent: false },
      ],
      before: 'cursor-1',
    }),
  );
  const listDestinations = jest.fn(() => Promise.resolve([{ id: 'C1', name: '#eng' }]));
  const startThread = jest.fn((_input: Parameters<IChannelAdapter['startThread']>[0]) =>
    Promise.resolve({ thread_ref: 'slack:C1:200.0' }),
  );
  const channel: IChannelAdapter = { selfSubscribe, reply, react, fetchMessages, listDestinations, startThread };
  return { channel, reply, react, fetchMessages, startThread };
}

function toolSetFor(channel: IChannelAdapter) {
  const capability = channelTools({ adapter: channel, tracing: NOOP_AGENT_TRACING });
  const toolSet = capability.systemToolSets?.[0];
  if (toolSet === undefined) {
    throw new Error('expected a channel tool set');
  }
  return { capability, toolSet };
}

async function call(channel: IChannelAdapter, name: string, args: Record<string, unknown>): Promise<unknown> {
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
      CHANNEL_FETCH_MESSAGES_TOOL_NAME,
      CHANNEL_LIST_DESTINATIONS_TOOL_NAME,
      CHANNEL_START_THREAD_TOOL_NAME,
    ]);
    const builder = new InstructionBuilder('capabilities');
    capability.instructionBuilders?.[0]?.(builder);
    expect(builder.build()).toContain(`post there with ${CHANNEL_REPLY_TOOL_NAME}`);
  });

  it('replies in and reacts on the thread and message the model names', async () => {
    const { channel, reply, react } = makeChannel();
    expect(await call(channel, CHANNEL_REPLY_TOOL_NAME, { thread: THREAD_REF, text: 'Rolled back.' })).toEqual({
      posted: true,
    });
    expect(reply).toHaveBeenCalledWith({ thread_ref: THREAD_REF, markdown: 'Rolled back.' });

    await call(channel, CHANNEL_REACT_TOOL_NAME, { thread: THREAD_REF, message: MESSAGE_ID, emoji: ':eyes:' });
    expect(react).toHaveBeenCalledWith({ thread_ref: THREAD_REF, message_id: MESSAGE_ID, emoji: 'eyes' });
  });

  it('reads a thread with how to mention each author, marking its own posts', async () => {
    const { channel, fetchMessages } = makeChannel();
    expect(await call(channel, CHANNEL_FETCH_MESSAGES_TOOL_NAME, { thread: THREAD_REF, before: 'cursor-0' })).toEqual({
      messages: [
        { id: '100.0', author: 'hary', mention: '<@U0HARY>', text: 'deploy is failing', from_agent: false },
        { id: '101.0', author: 'support', mention: '<@U0BOT>', text: 'Looking', from_agent: true },
        { id: MESSAGE_ID, author: 'hary', mention: '<@U0HARY>', text: '@support any update?', from_agent: false },
      ],
      before: 'cursor-1',
    });
    expect(fetchMessages).toHaveBeenCalledWith({ thread_ref: THREAD_REF, before: 'cursor-0', limit: 30 });
  });

  it('lists destinations and starts a new thread, returning it', async () => {
    const { channel, startThread } = makeChannel();
    expect(await call(channel, CHANNEL_LIST_DESTINATIONS_TOOL_NAME, {})).toEqual({
      destinations: [{ id: 'C1', name: '#eng' }],
    });
    expect(await call(channel, CHANNEL_START_THREAD_TOOL_NAME, { destination: 'C1', text: 'Daily summary' })).toEqual({
      posted: true,
      thread: 'slack:C1:200.0',
    });
    expect(startThread).toHaveBeenCalledWith({ destination: 'C1', markdown: 'Daily summary' });
  });

  it.each([
    { selfSubscribe: true, instruction: 'You follow every thread you start.', description: 'You follow it' },
    { selfSubscribe: false, instruction: 'You do not follow threads you start', description: undefined },
  ])(
    'tells the agent whether it follows threads it starts (selfSubscribe: $selfSubscribe)',
    async ({ selfSubscribe, instruction, description }) => {
      const { capability, toolSet } = toolSetFor(makeChannel({ selfSubscribe }).channel);
      const builder = new InstructionBuilder('capabilities');
      capability.instructionBuilders?.[0]?.(builder);
      expect(builder.build()).toContain(instruction);

      const listed = await toolSet.listTools();
      if ('authRequired' in listed) {
        throw new Error('expected listTools result');
      }
      const startThreadTool = listed.result.tools.find(tool => tool.name === CHANNEL_START_THREAD_TOOL_NAME);
      if (description === undefined) {
        expect(startThreadTool?.description).toBe('Start a new thread with a message.');
      } else {
        expect(startThreadTool?.description).toContain(description);
      }
    },
  );
});
