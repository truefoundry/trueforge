import { callSlackApi } from '@chat-adapter/slack/api';
import { SlackUnavailableError, verifySlackManifest } from '../../../../src/channels/slack/api';

jest.mock('@chat-adapter/slack/api', () => {
  const actual = jest.requireActual<typeof import('@chat-adapter/slack/api')>('@chat-adapter/slack/api');
  return { ...actual, callSlackApi: jest.fn() };
});

const mockedCall = jest.mocked(callSlackApi);

const MANIFEST = { app_id: 'A0APP', team_id: 'T0TEAM', bot_token: 'xoxb-test' };

function slackIdentity({ appId = 'A0APP', teamId = 'T0TEAM' }: { appId?: string; teamId?: string } = {}) {
  mockedCall
    .mockResolvedValueOnce({ ok: true, user_id: 'U0BOT', team_id: teamId, bot_id: 'B0BOT' })
    .mockResolvedValueOnce({ ok: true, bot: { id: 'B0BOT', app_id: appId } });
}

beforeEach(() => {
  mockedCall.mockReset();
});

describe('verifySlackManifest', () => {
  it('accepts a token of the named app and workspace, read from auth.test and bots.info', async () => {
    slackIdentity();
    await expect(verifySlackManifest(MANIFEST)).resolves.toBeUndefined();
    expect(mockedCall.mock.calls.map(([method, params]) => [method, params])).toEqual([
      ['auth.test', {}],
      ['bots.info', { bot: 'B0BOT' }],
    ]);
  });

  it('rejects a token of another app or workspace', async () => {
    slackIdentity({ appId: 'A0OTHER' });
    await expect(verifySlackManifest(MANIFEST)).rejects.toMatchObject({
      name: 'SlackManifestRejectedError',
      message: 'The bot token belongs to Slack app A0OTHER, not A0APP',
    });
    slackIdentity({ teamId: 'T0OTHER' });
    await expect(verifySlackManifest(MANIFEST)).rejects.toMatchObject({
      name: 'SlackManifestRejectedError',
      message: 'The bot token belongs to Slack workspace T0OTHER, not T0TEAM',
    });
  });

  it('rejects credentials Slack refuses, naming the missing scope', async () => {
    mockedCall.mockResolvedValueOnce({ ok: false, error: 'invalid_auth' });
    await expect(verifySlackManifest(MANIFEST)).rejects.toMatchObject({
      name: 'SlackManifestRejectedError',
      message: 'Slack rejected the bot token: invalid_auth',
    });
    mockedCall
      .mockResolvedValueOnce({ ok: true, user_id: 'U0BOT', team_id: 'T0TEAM', bot_id: 'B0BOT' })
      .mockResolvedValueOnce({ ok: false, error: 'missing_scope' });
    await expect(verifySlackManifest(MANIFEST)).rejects.toMatchObject({
      name: 'SlackManifestRejectedError',
      message: 'Slack rejected the bot token: missing_scope (the bot needs the users:read scope)',
    });
  });

  it('reports other Slack failures as Slack being unavailable', async () => {
    mockedCall.mockResolvedValueOnce({ ok: false, error: 'ratelimited' });
    await expect(verifySlackManifest(MANIFEST)).rejects.toBeInstanceOf(SlackUnavailableError);
  });
});
