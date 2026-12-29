import { createLogger, transports } from 'winston';
import { TrueFoundryServiceFoundryServerClient } from '../../../src/truefoundry/TrueFoundryServiceFoundryServerClient';

const fetchMock = jest.fn();

jest.mock('undici', () => {
  const actual = jest.requireActual<typeof import('undici')>('undici');
  return {
    ...actual,
    fetch: (...args: unknown[]) => fetchMock(...args),
  };
});

function createClient(): TrueFoundryServiceFoundryServerClient {
  return new TrueFoundryServiceFoundryServerClient({
    serviceFoundryServerUrl: 'https://sfy.example',
    logger: createLogger({ transports: [new transports.Console({ silent: true })] }),
    tls: { enabled: false, dir: '' },
    httpTimeoutMs: 5_000,
    httpAgentTimeoutMs: 5_000,
    apiKey: 'service-key',
  });
}

function requestedUrl(): URL {
  const [url] = fetchMock.mock.calls[0] as [URL];
  return url;
}

describe('TrueFoundryServiceFoundryServerClient.listProviderIntegrations', () => {
  beforeEach(() => {
    fetchMock.mockReset();
    fetchMock.mockResolvedValue({ ok: true, status: 200, text: async () => JSON.stringify({ data: [] }) });
  });

  it('asks for several accounts in one request', async () => {
    await createClient().listProviderIntegrations({
      accessToken: 'caller-token',
      filter: { provider_account_names: ['openai-main', 'anthropic-main'] },
    });

    const url = requestedUrl();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(url.searchParams.get('type')).toBe('model');
    expect(url.searchParams.get('mergeParams')).toBe('true');
    expect(JSON.parse(url.searchParams.get('newFilters') ?? '')).toEqual([
      { name: 'providerAccountName', operator: 'IN', value: ['openai-main', 'anthropic-main'] },
    ]);
    expect(url.searchParams.has('provider_account_name')).toBe(false);
  });

  it('looks up one model by account and model name', async () => {
    await createClient().listProviderIntegrations({
      accessToken: 'caller-token',
      filter: { provider_account_name: 'openai-main', name: 'gpt-4' },
    });

    const url = requestedUrl();
    expect(url.searchParams.get('provider_account_name')).toBe('openai-main');
    expect(url.searchParams.get('name')).toBe('gpt-4');
    expect(url.searchParams.has('newFilters')).toBe(false);
  });
});
