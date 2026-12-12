import { Client } from 'pg';

import { DEFAULT_MOVE_DOWN_CONFIDENCE, DEFAULT_ROUTING_QUESTION } from '@truefoundry/trueforge-core/core';
import type { ServerConfiguration } from '../../../src/config';
import {
  artifactsCapabilityForTenant,
  artifactsEnabledForTenant,
  buildPostgresConnectionString,
  buildRedisStandaloneUrl,
  enabledTenantModelRouting,
  getPublicUiBasePath,
  globalModelLoggingEnabled,
  parseArtifactsConfig,
  parseS3Config,
  parseTrueFoundryModelRouting,
  withBareIPv6HostParam,
} from '../../../src/config';
import {
  hasTrueFoundrySandboxProviderConfig,
  resolveTrueFoundrySandboxProviderConfig,
} from '../../../src/truefoundry/resolveTrueFoundrySandboxProviderConfig';

/** Minimal distributed config slice for resolve tests (unused fields are irrelevant). */
function distributed(overrides: {
  TRUEFOUNDRY_SANDBOX_ENABLED?: boolean;
  TRUEFOUNDRY_SANDBOX_PROVIDER?: 'daytona' | 'truefoundry';
  TRUEFOUNDRY_SANDBOX_API_KEY?: string;
  TRUEFOUNDRY_SANDBOX_SERVER_URL?: string;
  TRUEFOUNDRY_SANDBOX_SETTINGS?: string;
}): ServerConfiguration {
  return {
    STANDALONE: false,
    TRUEFOUNDRY_SANDBOX_ENABLED: false,
    TRUEFOUNDRY_SANDBOX_PROVIDER: undefined,
    TRUEFOUNDRY_SANDBOX_API_KEY: undefined,
    TRUEFOUNDRY_SANDBOX_SERVER_URL: undefined,
    TRUEFOUNDRY_SANDBOX_SETTINGS: undefined,
    ...overrides,
  } as ServerConfiguration;
}

describe('resolveTrueFoundrySandboxProviderConfig', () => {
  it('returns undefined when sandbox is disabled', () => {
    expect(resolveTrueFoundrySandboxProviderConfig(distributed({}))).toBeUndefined();
  });

  it('returns daytona with parsed settings JSON', () => {
    expect(
      resolveTrueFoundrySandboxProviderConfig(
        distributed({
          TRUEFOUNDRY_SANDBOX_ENABLED: true,
          TRUEFOUNDRY_SANDBOX_PROVIDER: 'daytona',
          TRUEFOUNDRY_SANDBOX_API_KEY: 'dtn-key',
          TRUEFOUNDRY_SANDBOX_SETTINGS: JSON.stringify({
            snapshotName: 'snap-1',
            timeoutMs: 90_000,
            autoStopIntervalInMinutes: 10,
          }),
        }),
      ),
    ).toEqual({
      type: 'daytona',
      apiKey: 'dtn-key',
      settings: {
        snapshotName: 'snap-1',
        timeoutMs: 90_000,
        autoStopIntervalInMinutes: 10,
        autoArchiveIntervalInMinutes: 60,
        autoDeleteIntervalInMinutes: 43_200,
      },
    });
  });

  it('returns truefoundry with server URL and nats_bridge_url from settings', () => {
    expect(
      resolveTrueFoundrySandboxProviderConfig(
        distributed({
          TRUEFOUNDRY_SANDBOX_ENABLED: true,
          TRUEFOUNDRY_SANDBOX_PROVIDER: 'truefoundry',
          TRUEFOUNDRY_SANDBOX_SERVER_URL: 'http://sandbox-server',
          TRUEFOUNDRY_SANDBOX_SETTINGS: JSON.stringify({ nats_bridge_url: 'ws://nats-bridge' }),
        }),
      ),
    ).toEqual({
      type: 'truefoundry',
      serverUrl: 'http://sandbox-server',
      natsBridgeUrl: 'ws://nats-bridge',
    });
  });

  it('throws when daytona is enabled without API key', () => {
    expect(() =>
      resolveTrueFoundrySandboxProviderConfig(
        distributed({
          TRUEFOUNDRY_SANDBOX_ENABLED: true,
          TRUEFOUNDRY_SANDBOX_PROVIDER: 'daytona',
          TRUEFOUNDRY_SANDBOX_SETTINGS: JSON.stringify({ snapshotName: 'snap-1' }),
        }),
      ),
    ).toThrow(/TRUEFOUNDRY_SANDBOX_API_KEY/);
  });

  it('throws when truefoundry is enabled without server URL', () => {
    expect(() =>
      resolveTrueFoundrySandboxProviderConfig(
        distributed({
          TRUEFOUNDRY_SANDBOX_ENABLED: true,
          TRUEFOUNDRY_SANDBOX_PROVIDER: 'truefoundry',
          TRUEFOUNDRY_SANDBOX_SETTINGS: JSON.stringify({ nats_bridge_url: 'ws://nats-bridge' }),
        }),
      ),
    ).toThrow(/TRUEFOUNDRY_SANDBOX_SERVER_URL/);
  });

  it('throws when settings JSON is invalid', () => {
    expect(() =>
      resolveTrueFoundrySandboxProviderConfig(
        distributed({
          TRUEFOUNDRY_SANDBOX_ENABLED: true,
          TRUEFOUNDRY_SANDBOX_PROVIDER: 'daytona',
          TRUEFOUNDRY_SANDBOX_API_KEY: 'dtn-key',
          TRUEFOUNDRY_SANDBOX_SETTINGS: '{not-json',
        }),
      ),
    ).toThrow(/TRUEFOUNDRY_SANDBOX_SETTINGS must be valid JSON/);
  });
});

describe('hasTrueFoundrySandboxProviderConfig', () => {
  it('returns true when shared provider config resolves', () => {
    expect(
      hasTrueFoundrySandboxProviderConfig(
        distributed({
          TRUEFOUNDRY_SANDBOX_ENABLED: true,
          TRUEFOUNDRY_SANDBOX_PROVIDER: 'truefoundry',
          TRUEFOUNDRY_SANDBOX_SERVER_URL: 'http://sandbox-server',
          TRUEFOUNDRY_SANDBOX_SETTINGS: JSON.stringify({ nats_bridge_url: 'ws://nats-bridge' }),
        }),
      ),
    ).toBe(true);
  });

  it('returns false when sandbox is disabled', () => {
    expect(hasTrueFoundrySandboxProviderConfig(distributed({}))).toBe(false);
  });

  it('returns false instead of throwing when settings are incomplete', () => {
    expect(
      hasTrueFoundrySandboxProviderConfig(
        distributed({
          TRUEFOUNDRY_SANDBOX_ENABLED: true,
          TRUEFOUNDRY_SANDBOX_PROVIDER: 'truefoundry',
          TRUEFOUNDRY_SANDBOX_SETTINGS: JSON.stringify({ nats_bridge_url: 'ws://nats-bridge' }),
        }),
      ),
    ).toBe(false);
  });

  it('returns false instead of throwing when settings JSON is invalid', () => {
    expect(
      hasTrueFoundrySandboxProviderConfig(
        distributed({
          TRUEFOUNDRY_SANDBOX_ENABLED: true,
          TRUEFOUNDRY_SANDBOX_PROVIDER: 'daytona',
          TRUEFOUNDRY_SANDBOX_API_KEY: 'dtn-key',
          TRUEFOUNDRY_SANDBOX_SETTINGS: '{not-json',
        }),
      ),
    ).toBe(false);
  });
});

describe('globalModelLoggingEnabled', () => {
  it('follows the flag', () => {
    expect(
      globalModelLoggingEnabled({
        STANDALONE: false,
        TRUEFOUNDRY_GLOBAL_MODEL_LOGGING_ENABLED: true,
      } as ServerConfiguration),
    ).toBe(true);
    expect(
      globalModelLoggingEnabled({
        STANDALONE: false,
        TRUEFOUNDRY_GLOBAL_MODEL_LOGGING_ENABLED: false,
      } as ServerConfiguration),
    ).toBe(false);
  });

  it('is off in standalone mode', () => {
    expect(globalModelLoggingEnabled({ STANDALONE: true } as ServerConfiguration)).toBe(false);
  });
});

describe('getPublicUiBasePath', () => {
  it('ignores a path-bearing PUBLIC_BASE_URL in standalone non-development', () => {
    expect(
      getPublicUiBasePath({
        STANDALONE: true,
        NODE_ENV: 'production',
        PORT: 8790,
        PUBLIC_BASE_URL: 'https://host.example/custom/proxy/path',
      } as ServerConfiguration),
    ).toBe('/');
  });

  it('honors PUBLIC_BASE_URL pathname in standalone development', () => {
    expect(
      getPublicUiBasePath({
        STANDALONE: true,
        NODE_ENV: 'development',
        PUBLIC_BASE_URL: 'https://host.example/custom/proxy/path',
      } as ServerConfiguration),
    ).toBe('/custom/proxy/path/');
  });
});

describe('buildRedisStandaloneUrl', () => {
  const base = {
    port: 6379,
    database: 0,
    username: undefined,
    password: undefined,
    tls: false,
  };

  it('builds a hostname URL', () => {
    expect(buildRedisStandaloneUrl({ ...base, host: 'redis.internal' })).toBe('redis://redis.internal:6379/0');
  });

  it('brackets bare IPv6 hosts so the URL is parseable', () => {
    const url = buildRedisStandaloneUrl({ ...base, host: '::1' });
    expect(url).toBe('redis://[::1]:6379/0');
    expect(() => new URL(url)).not.toThrow();
  });

  it('keeps already-bracketed IPv6 hosts', () => {
    expect(buildRedisStandaloneUrl({ ...base, host: '[2001:db8::1]', port: 6380, database: 2 })).toBe(
      'redis://[2001:db8::1]:6380/2',
    );
  });

  it('leaves IPv4 hosts unbracketed', () => {
    expect(buildRedisStandaloneUrl({ ...base, host: '127.0.0.1' })).toBe('redis://127.0.0.1:6379/0');
  });
});

describe('buildPostgresConnectionString', () => {
  const base = { user: 'tf', password: 'p@ss', port: 5432, database: 'trueforge' };

  it('gives pg the bare IPv6 host and keeps the URL parseable', () => {
    const url = buildPostgresConnectionString({ ...base, host: ' fd00::5\n' });
    expect(url).toBe('postgres://tf:p%40ss@[fd00::5]:5432/trueforge?host=fd00%3A%3A5');
    expect(new URL(url).hostname).toBe('[fd00::5]');
    const client = new Client({ connectionString: url });
    expect([client.host, client.port, client.user, client.database]).toEqual(['fd00::5', 5432, 'tf', 'trueforge']);
  });

  it('accepts an already bracketed IPv6 host', () => {
    const url = buildPostgresConnectionString({ ...base, host: '[fd00::5]' });
    expect(new Client({ connectionString: url }).host).toBe('fd00::5');
  });

  it('leaves hostnames as they are', () => {
    expect(buildPostgresConnectionString({ ...base, host: 'db.internal' })).toBe(
      'postgres://tf:p%40ss@db.internal:5432/trueforge',
    );
  });
});

describe('withBareIPv6HostParam', () => {
  it('repeats a bracketed IPv6 host as the host parameter pg prefers', () => {
    const url = withBareIPv6HostParam('postgres://u:p@[fd00::5]:5432/db?sslmode=require');
    expect(new Client({ connectionString: url }).host).toBe('fd00::5');
    expect(new URL(url).searchParams.get('sslmode')).toBe('require');
  });

  it('fills an empty host parameter, which pg ignores', () => {
    const url = withBareIPv6HostParam('postgres://u:p@[fd00::5]:5432/db?host=');
    expect(new Client({ connectionString: url }).host).toBe('fd00::5');
  });

  it('leaves other URLs and an explicit host parameter untouched', () => {
    for (const url of [
      'postgres://u:p@db.internal:5432/db',
      'postgres://u:p@[fd00::5]:5432/db?host=/var/run/postgresql',
      'socket:/var/run/postgresql?db=db',
    ]) {
      expect(withBareIPv6HostParam(url)).toBe(url);
    }
  });
});

describe('parseS3Config', () => {
  it('returns undefined when unset', () => {
    expect(parseS3Config(undefined)).toBeUndefined();
    expect(parseS3Config('  ')).toBeUndefined();
  });

  it('reads the bucket with defaults', () => {
    expect(parseS3Config(JSON.stringify({ bucket: 'b' }))).toEqual({
      bucket: 'b',
      prefix: '',
      presign_ttl_seconds: 300,
    });
  });

  it('drops leading and trailing slashes from the prefix', () => {
    expect(parseS3Config(JSON.stringify({ bucket: 'b', prefix: '/trueforge/' }))?.prefix).toBe('trueforge');
  });

  it.each([
    ['missing bucket', {}],
    ['unknown key', { bucket: 'b', extra: 1 }],
  ])('rejects %s', (_name, value) => {
    expect(() => parseS3Config(JSON.stringify(value))).toThrow('S3_CONFIG');
  });
});

describe('parseArtifactsConfig', () => {
  it('returns undefined when unset', () => {
    expect(parseArtifactsConfig(undefined)).toBeUndefined();
    expect(parseArtifactsConfig('  ')).toBeUndefined();
  });

  it('reads the per-tenant flag with default limits', () => {
    expect(parseArtifactsConfig(JSON.stringify({ tenants: { internal: { enabled: 'on' }, other: {} } }))).toEqual({
      tenants: { internal: { enabled: 'on' }, other: { enabled: 'off' } },
      max_files: 25,
      max_total_bytes: 26_214_400,
    });
  });

  it('reads the limits', () => {
    expect(parseArtifactsConfig(JSON.stringify({ tenants: {}, max_files: 3, max_total_bytes: 100 }))).toMatchObject({
      max_files: 3,
      max_total_bytes: 100,
    });
  });

  it.each([
    ['a bad flag value', { tenants: { a: { enabled: 'yes' } } }],
    ['a non-positive limit', { tenants: {}, max_files: 0 }],
  ])('rejects %s', (_name, value) => {
    expect(() => parseArtifactsConfig(JSON.stringify(value))).toThrow('ARTIFACTS');
  });
});

describe('artifactsCapabilityForTenant', () => {
  it('reports not_supported in standalone even when ARTIFACTS lists the tenant', () => {
    expect(
      artifactsCapabilityForTenant('t1', {
        STANDALONE: true,
        ARTIFACTS: { tenants: { t1: { enabled: 'on' } }, max_files: 25, max_total_bytes: 100 },
      } as never),
    ).toEqual({ status: 'not_supported' });
  });

  it('reports not_supported when ARTIFACTS is unset or the tenant is missing', () => {
    expect(artifactsCapabilityForTenant('t1', { STANDALONE: false, ARTIFACTS: undefined } as never)).toEqual({
      status: 'not_supported',
    });
    expect(
      artifactsCapabilityForTenant('t1', {
        STANDALONE: false,
        ARTIFACTS: { tenants: { other: { enabled: 'on' } }, max_files: 25, max_total_bytes: 100 },
      } as never),
    ).toEqual({ status: 'not_supported' });
  });

  it('reports not_supported when the tenant flag is off and enabled when on', () => {
    expect(
      artifactsCapabilityForTenant('t1', {
        STANDALONE: false,
        ARTIFACTS: { tenants: { t1: { enabled: 'off' } }, max_files: 25, max_total_bytes: 100 },
      } as never),
    ).toEqual({ status: 'not_supported' });
    expect(
      artifactsCapabilityForTenant('t1', {
        STANDALONE: false,
        ARTIFACTS: { tenants: { t1: { enabled: 'on' } }, max_files: 25, max_total_bytes: 100 },
      } as never),
    ).toEqual({ status: 'enabled' });
    expect(
      artifactsEnabledForTenant('t1', {
        STANDALONE: false,
        ARTIFACTS: { tenants: { t1: { enabled: 'on' } }, max_files: 25, max_total_bytes: 100 },
      } as never),
    ).toBe(true);
  });
});

describe('parseTrueFoundryModelRouting', () => {
  it('returns undefined when unset', () => {
    expect(parseTrueFoundryModelRouting(undefined)).toBeUndefined();
    expect(parseTrueFoundryModelRouting('  ')).toBeUndefined();
  });

  it('reads the shared decision model and the per-tenant enabled flag', () => {
    const parsed = parseTrueFoundryModelRouting(
      JSON.stringify({
        decision_model: { name: 'typesafe/jev-1.13.0', api_key: 'test-routing-key' },
        tenants: { internal: { enabled: 'on' } },
      }),
    );
    expect(parsed?.decision_model).toEqual({
      name: 'typesafe/jev-1.13.0',
      api_key: 'test-routing-key',
    });
    expect(parsed?.tenants['internal']).toEqual({ enabled: 'on' });
    expect(parsed?.all_tenants).toBe('off');
  });

  it('keeps an optional decision model endpoint', () => {
    const parsed = parseTrueFoundryModelRouting(
      JSON.stringify({
        decision_model: {
          name: 'typesafe/jev-1.13.0',
          api_key: 'test-routing-key',
          base_url: 'https://llm.internal.example/v1',
        },
      }),
    );
    expect(parsed?.decision_model.base_url).toBe('https://llm.internal.example/v1');
    expect(() =>
      parseTrueFoundryModelRouting(
        JSON.stringify({
          decision_model: { name: 'typesafe/jev-1.13.0', api_key: 'test-routing-key', base_url: 'not-a-url' },
        }),
      ),
    ).toThrow('Environment variable TRUEFOUNDRY_MODEL_ROUTING must be a JSON object');
  });

  it('enables every tenant when all_tenants is on, and still honors an explicit off', () => {
    const parsed = parseTrueFoundryModelRouting(
      JSON.stringify({
        decision_model: { name: 'typesafe/jev-1.13.0', api_key: 'test-routing-key' },
        all_tenants: 'on',
        tenants: { held: { enabled: 'off' } },
      }),
    );
    expect(parsed?.all_tenants).toBe('on');
    expect(enabledTenantModelRouting(parsed, 'anyone')).toEqual({ enabled: 'on' });
    expect(enabledTenantModelRouting(parsed, 'held')).toBeUndefined();
  });

  it('leaves unlisted tenants off unless all_tenants is on', () => {
    const allowlist = parseTrueFoundryModelRouting(
      JSON.stringify({
        decision_model: { name: 'typesafe/jev-1.13.0', api_key: 'test-routing-key' },
        tenants: { internal: { enabled: 'on' } },
      }),
    );
    expect(enabledTenantModelRouting(allowlist, 'internal')).toEqual({ enabled: 'on' });
    expect(enabledTenantModelRouting(allowlist, 'other')).toBeUndefined();
    expect(enabledTenantModelRouting(undefined, 'internal')).toBeUndefined();
  });

  describe('prompts', () => {
    const routing = (overrides: Record<string, unknown> = {}) =>
      JSON.stringify({
        decision_model: { name: 'typesafe/jev-1.13.0', api_key: 'test-routing-key' },
        tenants: { internal: { enabled: 'on' } },
        ...overrides,
      });

    it('defaults both prompts and the move-down confidence when unset', () => {
      const parsed = parseTrueFoundryModelRouting(routing());
      expect(parsed?.conversation).toEqual(DEFAULT_ROUTING_QUESTION.conversation);
      expect(parsed?.task).toEqual(DEFAULT_ROUTING_QUESTION.task);
      expect(parsed?.move_down_confidence).toBe(DEFAULT_MOVE_DOWN_CONFIDENCE);
    });

    it('overrides single fields and keeps the defaults for the rest', () => {
      const parsed = parseTrueFoundryModelRouting(
        routing({ conversation: { instructions: 'c?' }, task: { categories: { basic: 'b' } } }),
      );
      expect(parsed?.conversation).toEqual({
        instructions: 'c?',
        categories: DEFAULT_ROUTING_QUESTION.conversation.categories,
      });
      expect(parsed?.task).toEqual({
        instructions: DEFAULT_ROUTING_QUESTION.task.instructions,
        categories: { ...DEFAULT_ROUTING_QUESTION.task.categories, basic: 'b' },
      });
    });

    it('rejects unknown fields and categories, empty text, and a confidence outside 0 to 1', () => {
      for (const overrides of [
        { task: { extra: 'x' } },
        { task: { categories: { frontier: 'f' } } },
        { conversation: { categories: { extra: 'x' } } },
        { task: { instructions: ' ' } },
        { move_down_confidence: 1.5 },
      ]) {
        expect(() => parseTrueFoundryModelRouting(routing(overrides))).toThrow(
          'Environment variable TRUEFOUNDRY_MODEL_ROUTING must be a JSON object',
        );
      }
    });
  });

  it('rejects a decision model without its api_key', () => {
    expect(() =>
      parseTrueFoundryModelRouting(
        JSON.stringify({
          decision_model: { name: 'typesafe/jev-1.13.0' },
          tenants: { internal: { enabled: 'on' } },
        }),
      ),
    ).toThrow('Environment variable TRUEFOUNDRY_MODEL_ROUTING must be a JSON object');
  });
});
