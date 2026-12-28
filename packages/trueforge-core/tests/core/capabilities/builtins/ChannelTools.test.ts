import { InstructionBuilder } from '../../../../src/core/InstructionBuilder';
import {
  CHANNEL_DOWNLOAD_ATTACHMENTS_TOOL_NAME,
  CHANNEL_FETCH_MESSAGES_TOOL_NAME,
  CHANNEL_LIST_DESTINATIONS_TOOL_NAME,
  CHANNEL_REACT_TOOL_NAME,
  CHANNEL_REPLY_TOOL_NAME,
  CHANNEL_START_THREAD_TOOL_NAME,
  channelTools,
} from '../../../../src/core/capabilities/builtins/ChannelTools';
import type { ChannelDownload, IChannelAdapter } from '../../../../src/core/channels/ChannelAdapter';
import { isCallToolResponseResult } from '../../../../src/core/mcp/IMCPServer';
import type { HarnessSandbox } from '../../../../src/core/sandbox/Sandbox';
import { NOOP_AGENT_TRACING } from '../../../../src/core/tracing/NoopAgentTracing';

const THREAD_REF = 'slack:C1:100.0';
const MESSAGE_ID = '105.0';

function makeChannel() {
  const reply = jest.fn((_input: Parameters<IChannelAdapter['reply']>[0]) => Promise.resolve());
  const react = jest.fn((_input: Parameters<IChannelAdapter['react']>[0]) => Promise.resolve());
  const fetchMessages = jest.fn((_input: Parameters<IChannelAdapter['fetchMessages']>[0]) =>
    Promise.resolve({
      messages: [
        {
          id: '100.0',
          author: 'hary',
          mention: '<@U0HARY>',
          text: 'deploy is failing',
          from_agent: false,
          files: [],
        },
        { id: '101.0', author: 'support', mention: '<@U0BOT>', text: 'Looking', from_agent: true, files: [] },
        {
          id: MESSAGE_ID,
          author: 'hary',
          mention: '<@U0HARY>',
          text: '@support any update?',
          from_agent: false,
          files: [{ id: 'F1', name: 'shot.png', mime: 'image/png', size: 12 }],
        },
      ],
      before: 'cursor-1',
    }),
  );
  const listDestinations = jest.fn(() => Promise.resolve([{ id: 'C1', name: '#eng' }]));
  const startThread = jest.fn((_input: Parameters<IChannelAdapter['startThread']>[0]) =>
    Promise.resolve({ thread_ref: 'slack:C1:200.0' }),
  );
  const downloadAttachments = jest.fn(async function* ({
    file_ids,
  }: Parameters<IChannelAdapter['downloadAttachments']>[0]): AsyncIterable<ChannelDownload> {
    for (const id of file_ids) {
      yield { id, filename: 'shot.png', mime: 'image/png', content: Buffer.from('png') };
    }
  });
  const channel: IChannelAdapter = {
    reply,
    react,
    fetchMessages,
    listDestinations,
    startThread,
    downloadAttachments,
  };
  return { channel, reply, react, fetchMessages, startThread, downloadAttachments };
}

function makeSandbox() {
  const uploadUserFile = jest.fn(
    (_input: Parameters<HarnessSandbox['uploadUserFile']>[0]): ReturnType<HarnessSandbox['uploadUserFile']> =>
      Promise.resolve({ filePath: `/tmp/uploads/${_input.fileName}` }),
  );
  return { sandbox: { uploadUserFile }, uploadUserFile };
}

function toolSetFor(channel: IChannelAdapter, sandbox?: Pick<HarnessSandbox, 'uploadUserFile'>) {
  const capability = channelTools({ adapter: channel, sandbox, tracing: NOOP_AGENT_TRACING });
  const toolSet = capability.systemToolSets?.[0];
  if (toolSet === undefined) {
    throw new Error('expected a channel tool set');
  }
  return { capability, toolSet };
}

async function call(
  channel: IChannelAdapter,
  name: string,
  args: Record<string, unknown>,
  sandbox?: Pick<HarnessSandbox, 'uploadUserFile'>,
): Promise<unknown> {
  const response = await toolSetFor(channel, sandbox).toolSet.callTool({ name, arguments: args });
  if (!isCallToolResponseResult(response)) {
    throw new Error('expected a tool result');
  }
  const [content] = response.result.content;
  return content?.type === 'text' ? JSON.parse(content.text) : undefined;
}

describe('channelTools', () => {
  async function listedToolsAndInstruction(sandbox?: Pick<HarnessSandbox, 'uploadUserFile'>) {
    const { channel } = makeChannel();
    const { capability, toolSet } = toolSetFor(channel, sandbox);
    const listed = await toolSet.listTools();
    if ('authRequired' in listed) {
      throw new Error('expected listTools result');
    }
    const builder = new InstructionBuilder('capabilities');
    capability.instructionBuilders?.[0]?.(builder);
    return { tools: listed.result.tools.map(tool => tool.name), instruction: builder.build() };
  }

  it('lists the thread tools and tells the agent to answer through them', async () => {
    const { tools, instruction } = await listedToolsAndInstruction(makeSandbox().sandbox);
    expect(tools).toEqual([
      CHANNEL_REPLY_TOOL_NAME,
      CHANNEL_REACT_TOOL_NAME,
      CHANNEL_FETCH_MESSAGES_TOOL_NAME,
      CHANNEL_DOWNLOAD_ATTACHMENTS_TOOL_NAME,
      CHANNEL_LIST_DESTINATIONS_TOOL_NAME,
      CHANNEL_START_THREAD_TOOL_NAME,
    ]);
    expect(instruction).toContain(`post there with ${CHANNEL_REPLY_TOOL_NAME}`);
    expect(instruction).toContain(CHANNEL_DOWNLOAD_ATTACHMENTS_TOOL_NAME);
  });

  it('leaves out attachment downloads when the agent has no sandbox', async () => {
    const { tools, instruction } = await listedToolsAndInstruction();
    expect(tools).not.toContain(CHANNEL_DOWNLOAD_ATTACHMENTS_TOOL_NAME);
    expect(instruction).not.toContain(CHANNEL_DOWNLOAD_ATTACHMENTS_TOOL_NAME);
    expect(instruction).toContain(`post there with ${CHANNEL_REPLY_TOOL_NAME}`);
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
        {
          id: '100.0',
          author: 'hary',
          mention: '<@U0HARY>',
          text: 'deploy is failing',
          from_agent: false,
          files: [],
        },
        { id: '101.0', author: 'support', mention: '<@U0BOT>', text: 'Looking', from_agent: true, files: [] },
        {
          id: MESSAGE_ID,
          author: 'hary',
          mention: '<@U0HARY>',
          text: '@support any update?',
          from_agent: false,
          files: [{ id: 'F1', name: 'shot.png', mime: 'image/png', size: 12 }],
        },
      ],
      before: 'cursor-1',
    });
    expect(fetchMessages).toHaveBeenCalledWith({ thread_ref: THREAD_REF, before: 'cursor-0', limit: 30 });
  });

  it("downloads a message's files into the sandbox only when asked", async () => {
    const { channel, downloadAttachments } = makeChannel();
    const { sandbox, uploadUserFile } = makeSandbox();
    expect(
      await call(channel, CHANNEL_DOWNLOAD_ATTACHMENTS_TOOL_NAME, { thread: THREAD_REF, files: ['F1'] }, sandbox),
    ).toEqual({
      files: [{ id: 'F1', path: '/tmp/uploads/F1-shot.png' }],
    });
    expect(downloadAttachments).toHaveBeenCalledWith({ thread_ref: THREAD_REF, file_ids: ['F1'] });
    expect(uploadUserFile).toHaveBeenCalledWith({
      fileName: 'F1-shot.png',
      content: Buffer.from('png'),
      mime: 'image/png',
    });
  });

  it('uploads files while others download, reporting one that fails beside the saved ones', async () => {
    const { channel, downloadAttachments } = makeChannel();
    const { sandbox, uploadUserFile } = makeSandbox();
    let finishFirstUpload = () => {};
    const firstUpload = new Promise<void>(resolve => {
      finishFirstUpload = resolve;
    });
    downloadAttachments.mockImplementation(async function* () {
      const file = { filename: 'a.txt', mime: 'text/plain', content: Buffer.from('a') };
      yield { id: 'F1', ...file };
      yield { id: 'F2', error: 'F2 was deleted.' };
      // Reached only if F1's unfinished upload does not block the remaining downloads.
      finishFirstUpload();
      yield { id: 'F3', ...file };
    });
    uploadUserFile.mockImplementation(async ({ fileName }) => {
      if (fileName === 'F1-a.txt') {
        await firstUpload;
      }
      return { filePath: `/tmp/uploads/${fileName}` };
    });

    expect(
      await call(
        channel,
        CHANNEL_DOWNLOAD_ATTACHMENTS_TOOL_NAME,
        { thread: THREAD_REF, files: ['F1', 'F2', 'F1', 'F3'] },
        sandbox,
      ),
    ).toEqual({
      files: expect.arrayContaining([
        { id: 'F1', path: '/tmp/uploads/F1-a.txt' },
        { id: 'F3', path: '/tmp/uploads/F3-a.txt' },
      ]),
      failed: [{ id: 'F2', error: 'F2 was deleted.' }],
    });
    expect(downloadAttachments).toHaveBeenCalledWith({ thread_ref: THREAD_REF, file_ids: ['F1', 'F2', 'F3'] });
    expect(uploadUserFile).toHaveBeenCalledTimes(2);
  });

  it('downloads nothing when asked for more than ten files', async () => {
    const { channel, downloadAttachments } = makeChannel();
    const files = Array.from({ length: 11 }, (_, index) => `F${String(index)}`);
    await call(
      channel,
      CHANNEL_DOWNLOAD_ATTACHMENTS_TOOL_NAME,
      { thread: THREAD_REF, files },
      makeSandbox().sandbox,
    ).catch(() => undefined);
    expect(downloadAttachments).not.toHaveBeenCalled();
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
});
