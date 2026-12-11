import { callSlackApi, fetchSlackThreadReplies, postSlackMessage, uploadSlackFiles } from '@chat-adapter/slack/api';
import {
  addSlackReaction,
  fetchSlackThreadMessages,
  fetchSlackUserName,
  postSlackThreadReply,
} from '../../../../src/channels/slack/slackApi';

jest.mock('@chat-adapter/slack/api', () => {
  const actual = jest.requireActual<typeof import('@chat-adapter/slack/api')>('@chat-adapter/slack/api');
  return {
    ...actual,
    callSlackApi: jest.fn(),
    fetchSlackThreadReplies: jest.fn(),
    postSlackMessage: jest.fn(),
    uploadSlackFiles: jest.fn(),
  };
});

const mockedCall = callSlackApi as jest.MockedFunction<typeof callSlackApi>;
const mockedReplies = fetchSlackThreadReplies as jest.MockedFunction<typeof fetchSlackThreadReplies>;
const mockedPostMessage = postSlackMessage as jest.MockedFunction<typeof postSlackMessage>;
const mockedUpload = uploadSlackFiles as jest.MockedFunction<typeof uploadSlackFiles>;

beforeEach(() => {
  mockedCall.mockReset();
  mockedPostMessage.mockReset();
  mockedUpload.mockReset();
});

describe('fetchSlackUserName', () => {
  it('drops invisible characters Slack keeps in display names', async () => {
    mockedCall.mockResolvedValueOnce({
      ok: true,
      user: { name: 'hary', profile: { display_name: 'hary.\u200Bahuja', real_name: 'Hary Ahuja' } },
    });

    await expect(fetchSlackUserName({ botToken: 'xoxb-bot-token', userId: 'U0HARY' })).resolves.toBe('hary.ahuja');
  });

  it('falls back to the real name, then the handle', async () => {
    mockedCall.mockResolvedValueOnce({
      ok: true,
      user: { name: 'hary', profile: { display_name: '\u200B', real_name: '' } },
    });

    await expect(fetchSlackUserName({ botToken: 'xoxb-bot-token', userId: 'U0HARY' })).resolves.toBe('hary');
  });
});

function page({ ts, nextCursor }: { ts: string[]; nextCursor: string | undefined }) {
  return {
    messages: ts.map(value => ({ ts: value, user: 'U0HARY', text: `message ${value}` })),
    ...(nextCursor === undefined ? {} : { nextCursor }),
    raw: { ok: true },
  };
}

describe('fetchSlackThreadMessages', () => {
  beforeEach(() => {
    mockedReplies.mockReset();
  });

  it('reads every page and keeps the newest messages', async () => {
    mockedReplies
      .mockResolvedValueOnce(page({ ts: ['1', '2', '3'], nextCursor: 'page-2' }))
      .mockResolvedValueOnce(page({ ts: ['4', '5'], nextCursor: undefined }));

    const result = await fetchSlackThreadMessages({
      botToken: 'xoxb-bot-token',
      channel: 'C0ENG',
      threadTs: '1',
      before: '6',
      limit: 2,
    });

    expect(result.messages.map(message => message.ts)).toEqual(['4', '5']);
    expect(result.hasMore).toBe(true);
    expect(mockedReplies).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ channel: 'C0ENG', ts: '1', latest: '6', cursor: 'page-2' }),
    );
  });

  it('reports no more messages when the thread fits', async () => {
    mockedReplies.mockResolvedValueOnce(page({ ts: ['1', '2'], nextCursor: undefined }));

    const result = await fetchSlackThreadMessages({
      botToken: 'xoxb-bot-token',
      channel: 'C0ENG',
      threadTs: '1',
      before: undefined,
      limit: 5,
    });

    expect(result).toEqual({ messages: expect.any(Array), hasMore: false });
    expect(result.messages).toHaveLength(2);
    expect(mockedReplies.mock.calls[0]?.[0]).not.toHaveProperty('latest');
  });
});

describe('postSlackThreadReply', () => {
  it('uploads a reply past the markdown_text limit as a Markdown file', async () => {
    mockedUpload.mockResolvedValueOnce({ fileIds: ['F1'], raw: { ok: true } });

    await postSlackThreadReply({
      botToken: 'xoxb-bot-token',
      channel: 'C0ENG',
      threadTs: '1',
      markdown: 'x'.repeat(12_001),
    });

    expect(mockedPostMessage).not.toHaveBeenCalled();
    expect(mockedUpload).toHaveBeenCalledWith(
      [expect.objectContaining({ filename: 'reply.md' })],
      expect.objectContaining({
        channelId: 'C0ENG',
        threadTs: '1',
        initialComment: 'The full reply is in the attached file.',
      }),
    );
  });

  it('posts a normal reply as markdown_text', async () => {
    mockedPostMessage.mockResolvedValueOnce({ id: '2', raw: { ok: true } });

    await postSlackThreadReply({ botToken: 'xoxb-bot-token', channel: 'C0ENG', threadTs: '1', markdown: '**hi**' });

    expect(mockedPostMessage).toHaveBeenCalledWith(expect.objectContaining({ markdownText: '**hi**', threadTs: '1' }));
    expect(mockedUpload).not.toHaveBeenCalled();
  });
});

describe('addSlackReaction', () => {
  it('treats an existing reaction as done', async () => {
    mockedCall.mockResolvedValueOnce({ ok: false, error: 'already_reacted' });

    await expect(
      addSlackReaction({ botToken: 'xoxb-bot-token', channel: 'C0ENG', ts: '1', emoji: 'eyes' }),
    ).resolves.toBeUndefined();
  });

  it('fails on other Slack errors', async () => {
    mockedCall.mockResolvedValueOnce({ ok: false, error: 'missing_scope' });

    await expect(
      addSlackReaction({ botToken: 'xoxb-bot-token', channel: 'C0ENG', ts: '1', emoji: 'eyes' }),
    ).rejects.toThrow();
  });
});
