import { parseOutboundHostsEnv } from '../../../src/config';

const envKey = 'OUTBOUND_URL_ALLOWED_HOSTS';

describe('parseOutboundHostsEnv', () => {
  it('returns an empty list when unset or blank', () => {
    expect(parseOutboundHostsEnv({ envKey, raw: undefined })).toEqual([]);
    expect(parseOutboundHostsEnv({ envKey, raw: '  ' })).toEqual([]);
  });

  it('accepts hostnames and IPv4, IPv6 and bracketed IPv6 literals', () => {
    const hosts = ['localhost', '127.0.0.1', '::1', '[::1]', 'llm-gateway.internal', 'my_svc.ns.svc.cluster.local.'];
    expect(parseOutboundHostsEnv({ envKey, raw: JSON.stringify(hosts) })).toEqual(hosts);
  });

  it.each(['localhost:7466', 'http://127.0.0.1:3000', 'https://mcp.example.com/mcp', '*.internal', 'local host'])(
    'rejects %s, which the guard could never match',
    entry => {
      expect(() => parseOutboundHostsEnv({ envKey, raw: JSON.stringify(['localhost', entry]) })).toThrow(
        `Environment variable ${envKey} entry "${entry}" is not a hostname or IP address`,
      );
    },
  );

  it('still rejects values that are not a JSON string array', () => {
    expect(() => parseOutboundHostsEnv({ envKey, raw: 'localhost,127.0.0.1' })).toThrow(
      `Environment variable ${envKey} must be a JSON string array`,
    );
  });
});
