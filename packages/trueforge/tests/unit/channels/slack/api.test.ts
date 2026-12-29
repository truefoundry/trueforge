import { ErrorCode, WebClient, type WebAPICallResult } from '@slack/web-api';
import { SlackUnavailableError, verifySlackManifest } from '../../../../src/channels/slack/api';

const MANIFEST = { app_id: 'A0APP', team_id: 'T0TEAM', bot_token: 'xoxb-test' };

let apiCall: jest.SpiedFunction<WebClient['apiCall']>;

/** The error the SDK throws when Slack answers `ok: false`. */
function refusal(error: string): Error {
  return Object.assign(new Error(`An API error occurred: ${error}`), {
    code: ErrorCode.PlatformError,
    data: { ok: false, error },
  });
}

function answer(body: Record<string, unknown>): WebAPICallResult {
  return { ...body, ok: true };
}

const authTest = (teamId = 'T0TEAM') => answer({ user_id: 'U0BOT', team_id: teamId, bot_id: 'B0BOT' });

function slackIdentity({ appId = 'A0APP', teamId = 'T0TEAM' }: { appId?: string; teamId?: string } = {}) {
  apiCall.mockResolvedValueOnce(authTest(teamId)).mockResolvedValueOnce(answer({ bot: { app_id: appId } }));
}

beforeEach(() => {
  apiCall = jest.spyOn(WebClient.prototype, 'apiCall').mockRejectedValue(new Error('unexpected Slack call'));
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('verifySlackManifest', () => {
  it('accepts a token of the named app and workspace, read from auth.test and bots.info', async () => {
    slackIdentity();
    await expect(verifySlackManifest(MANIFEST)).resolves.toBeUndefined();
    expect(apiCall.mock.calls).toEqual([['auth.test'], ['bots.info', { bot: 'B0BOT' }]]);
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

  it('rejects a token that is not a bot token', async () => {
    apiCall.mockResolvedValueOnce(answer({ user_id: 'U0HARY', team_id: 'T0TEAM' }));
    await expect(verifySlackManifest(MANIFEST)).rejects.toMatchObject({
      name: 'SlackManifestRejectedError',
      message: 'The token is not a bot token',
    });
  });

  it('rejects credentials Slack refuses, naming the missing scope', async () => {
    apiCall.mockRejectedValueOnce(refusal('invalid_auth'));
    await expect(verifySlackManifest(MANIFEST)).rejects.toMatchObject({
      name: 'SlackManifestRejectedError',
      message: 'Slack rejected the bot token: invalid_auth',
    });
    apiCall.mockResolvedValueOnce(authTest()).mockRejectedValueOnce(refusal('missing_scope'));
    await expect(verifySlackManifest(MANIFEST)).rejects.toMatchObject({
      name: 'SlackManifestRejectedError',
      message: 'Slack rejected the bot token: missing_scope (the bot needs the users:read scope)',
    });
  });

  it('reports other Slack failures as Slack being unavailable', async () => {
    apiCall.mockRejectedValueOnce(refusal('ratelimited'));
    await expect(verifySlackManifest(MANIFEST)).rejects.toBeInstanceOf(SlackUnavailableError);
    apiCall.mockRejectedValueOnce(Object.assign(new Error('socket hang up'), { code: ErrorCode.RequestError }));
    await expect(verifySlackManifest(MANIFEST)).rejects.toBeInstanceOf(SlackUnavailableError);
  });
});
