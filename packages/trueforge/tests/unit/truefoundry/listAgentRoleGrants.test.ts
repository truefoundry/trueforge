import { createLogger, transports } from 'winston';
import { TrueFoundryServiceFoundryServerClient } from '../../../src/truefoundry/TrueFoundryServiceFoundryServerClient';

const fetchMock = jest.fn();

jest.mock('undici', () => ({
  Agent: class Agent {},
  fetch: (...args: unknown[]) => fetchMock(...args),
}));

describe('TrueFoundryServiceFoundryServerClient.listAgentRoleGrants', () => {
  it('sends the ids as a JSON agentIds query with the service API key and parses the response', async () => {
    const body = {
      agents: [
        {
          agentId: 'ag_1',
          tenantName: 'acme',
          grants: [{ subjectType: 'user', subjectId: 'u_9', roleId: 'agent-manager', source: 'AUTH_API' }],
        },
      ],
      notFoundAgentIds: ['ag_2'],
    };
    fetchMock.mockResolvedValue({ ok: true, status: 200, text: async () => JSON.stringify(body) });
    const client = new TrueFoundryServiceFoundryServerClient({
      serviceFoundryServerUrl: 'https://sfy.example',
      logger: createLogger({ transports: [new transports.Console({ silent: true })] }),
      tls: { enabled: false, dir: '' },
      httpTimeoutMs: 5_000,
      httpAgentTimeoutMs: 5_000,
      apiKey: 'service-key',
    });

    const result = await client.listAgentRoleGrants({ externalIds: ['ag_1', 'ag_2'] });

    const [url, init] = fetchMock.mock.calls[0] as [URL, { headers: Record<string, string> }];
    expect(url.pathname).toBe('/internal/tfg/agent-role-grants');
    expect(url.searchParams.get('agentIds')).toBe('["ag_1","ag_2"]');
    expect(init.headers['authorization']).toBe('Bearer service-key');
    expect(result).toEqual({
      agents: [
        {
          agentId: 'ag_1',
          tenantName: 'acme',
          grants: [{ subjectType: 'user', subjectId: 'u_9', roleId: 'agent-manager' }],
        },
      ],
      notFoundAgentIds: ['ag_2'],
    });
  });
});
