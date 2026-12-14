import { HTTPException } from 'hono/http-exception';
import { createLogger, transports } from 'winston';
import { TrueFoundryServiceFoundryServerClient } from '../../../src/truefoundry/TrueFoundryServiceFoundryServerClient';

const fetchMock = jest.fn();

jest.mock('undici', () => ({
  Agent: class Agent {},
  fetch: (...args: unknown[]) => fetchMock(...args),
}));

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

function response(input: { status: number; body?: unknown; setCookies?: string[] }) {
  return {
    ok: input.status >= 200 && input.status < 300,
    status: input.status,
    headers: { getSetCookie: () => input.setCookies ?? [] },
    text: async () => (input.body === undefined ? '' : JSON.stringify(input.body)),
    json: async () => input.body,
  };
}

type RequestInit = { method: string; headers: Record<string, string>; body?: string };

describe('TrueFoundryServiceFoundryServerClient.refreshSession', () => {
  beforeEach(() => {
    fetchMock.mockReset();
  });

  it('posts the refresh grant with the refresh cookie and forwarded headers, returning Set-Cookie values', async () => {
    fetchMock.mockResolvedValue(
      response({ status: 201, setCookies: ['accessToken=new; Path=/; HttpOnly', 'refreshToken=r2; Path=/; HttpOnly'] }),
    );

    await expect(
      createClient().refreshSession({
        refreshToken: 'r1',
        tenantName: 'acme',
        forwardedHeaders: { 'CF-Connecting-IP': '203.0.113.7' },
      }),
    ).resolves.toEqual(['accessToken=new; Path=/; HttpOnly', 'refreshToken=r2; Path=/; HttpOnly']);

    const [url, init] = fetchMock.mock.calls[0] as [URL, RequestInit];
    expect(url.toString()).toBe('https://sfy.example/v1/oauth2/token');
    expect(init.method).toBe('POST');
    expect(init.headers['cookie']).toBe('refreshToken=r1');
    expect(init.headers['CF-Connecting-IP']).toBe('203.0.113.7');
    expect(init.headers['authorization']).toBeUndefined();
    expect(JSON.parse(init.body ?? '')).toEqual({ grantType: 'refresh_token', tenantName: 'acme' });
  });

  it.each([401, 404])('maps a ServiceFoundry %s to 401', async status => {
    fetchMock.mockResolvedValue(response({ status, body: { message: 'Refresh token not found' } }));

    const error: unknown = await createClient()
      .refreshSession({ refreshToken: 'r1', tenantName: 'acme', forwardedHeaders: {} })
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(HTTPException);
    expect(error).toMatchObject({ status: 401 });
  });
});

describe('TrueFoundryServiceFoundryServerClient.getTenantNameForHost', () => {
  beforeEach(() => {
    fetchMock.mockReset();
  });

  it('resolves the tenant from the public tenant config without auth and caches per host', async () => {
    fetchMock.mockResolvedValue(response({ status: 200, body: { tenantName: 'acme' } }));
    const client = createClient();

    await expect(client.getTenantNameForHost('acme.truefoundry.cloud')).resolves.toBe('acme');
    await expect(client.getTenantNameForHost('acme.truefoundry.cloud')).resolves.toBe('acme');

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [URL, RequestInit];
    expect(url.toString()).toBe('https://sfy.example/v1/tenants/config/public?hostName=acme.truefoundry.cloud');
    expect(init.headers['authorization']).toBeUndefined();
  });
});
