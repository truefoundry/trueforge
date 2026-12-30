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

function jsonResponse(body: unknown): { ok: true; status: 200; text: () => Promise<string> } {
  return {
    ok: true,
    status: 200,
    text: async () => JSON.stringify(body),
  };
}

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

const REF = 'tfy-secret://acme:slack:prod/bot-token';

function sentRequest(): { url: URL; method: string; body: string | undefined; authorization: string | undefined } {
  const [url, init] = fetchMock.mock.calls[0] as [
    URL,
    { method: string; body?: string; headers: Record<string, string> },
  ];
  return { url, method: init.method, body: init.body, authorization: init.headers['authorization'] };
}

describe('TrueFoundryServiceFoundryServerClient secrets', () => {
  beforeEach(() => {
    fetchMock.mockReset();
  });

  it('lists the secrets of every group the caller sees', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({
        data: [
          { associatedSecrets: [{ fqn: 'acme:slack:a' }, { fqn: 'acme:slack:b' }] },
          { associatedSecrets: [{ fqn: 'acme:github:c' }] },
        ],
      }),
    );

    await expect(createClient().listSecretFqns({ accessToken: 'caller-token' })).resolves.toEqual([
      'acme:slack:a',
      'acme:slack:b',
      'acme:github:c',
    ]);
    expect(sentRequest().url.pathname).toBe('/v1/secret-groups');
    expect(sentRequest().authorization).toBe('Bearer caller-token');
  });

  it('reads values with the service key', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ secrets: [{ fqn: REF, value: 'xoxb-value' }] }));

    await expect(createClient().getSecretValues({ tenantName: 'acme', refs: [REF] })).resolves.toEqual(['xoxb-value']);
    const { url, method, body, authorization } = sentRequest();
    expect(method).toBe('POST');
    expect(url.pathname).toBe('/internal/tfg/secrets');
    expect(url.search).toBe('');
    expect(JSON.parse(body ?? '')).toEqual({ tenant_name: 'acme', fqns: [REF] });
    expect(authorization).toBe('Bearer service-key');
  });

  it('refuses a response for other secrets than the ones asked for', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ secrets: [{ fqn: 'tfy-secret://acme:other:key', value: 'x' }] }));

    await expect(createClient().getSecretValues({ tenantName: 'acme', refs: [REF] })).rejects.toMatchObject({
      status: 424,
    });
  });

  it('treats a 404 as a secret that is missing or not readable', async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 404, text: async () => '{}' });

    await expect(createClient().getSecretValues({ tenantName: 'acme', refs: [REF] })).resolves.toBeUndefined();
    await expect(
      createClient().canReadSecrets({ accessToken: 'caller-token', fqns: ['acme:slack:prod/bot-token'] }),
    ).resolves.toBe(false);
  });
});
