import { DEFAULT_MOVE_DOWN_CONFIDENCE, DEFAULT_ROUTING_QUESTION } from '@truefoundry/trueforge-core/core';
import type { ServerConfiguration } from '../../../src/config';
import configuration, {
  artifactsCapabilityForTenant,
  artifactsEnabledForTenant,
  buildRedisStandaloneUrl,
  enabledTenantModelRouting,
  getPublicUiBasePath,
  globalModelLoggingEnabled,
  parseAttachmentInlineMaxBytes,
  parseAttachmentObjectStoreWritesEnabled,
  parseObjectStoreConfig,
  parseTrueFoundryModelRouting,
} from '../../../src/config';
import {
  hasTrueFoundrySandboxProviderConfig,
  resolveTrueFoundrySandboxProviderConfig,
} from '../../../src/truefoundry/resolveTrueFoundrySandboxProviderConfig';

describe('attachment storage configuration', () => {
  it('keeps object-store writes off and up to 100 KiB inline by default', () => {
    expect(configuration.ATTACHMENT_OBJECT_STORE_WRITES_ENABLED).toBe(false);
    expect(configuration.ATTACHMENT_INLINE_MAX_BYTES).toBe(102_400);
    expect(parseAttachmentObjectStoreWritesEnabled(undefined)).toBe(false);
    expect(parseAttachmentInlineMaxBytes(undefined)).toBe(102_400);
  });

  it('parses explicit attachment storage settings', () => {
    expect(parseAttachmentObjectStoreWritesEnabled('TRUE')).toBe(true);
    expect(parseAttachmentInlineMaxBytes('204800')).toBe(204_800);
  });

  it('rejects invalid attachment storage settings', () => {
    expect(() => parseAttachmentObjectStoreWritesEnabled('yes')).toThrow('ATTACHMENT_OBJECT_STORE_WRITES_ENABLED');
    expect(() => parseAttachmentInlineMaxBytes('0')).toThrow('ATTACHMENT_INLINE_MAX_BYTES');
  });
});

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

describe('parseObjectStoreConfig', () => {
  const parse = (settings: unknown) =>
    parseObjectStoreConfig(settings === undefined ? undefined : JSON.stringify(settings));

  it('returns undefined when unset', () => {
    expect(parseObjectStoreConfig(undefined)).toBeUndefined();
    expect(parseObjectStoreConfig('  ')).toBeUndefined();
  });

  it('splits the uri into bucket and prefix, with defaults', () => {
    expect(parse({ type: 's3', uri: 's3://b' })).toEqual({
      type: 's3',
      bucket: 'b',
      prefix: 'trueforge',
      presign_ttl_seconds: 300,
    });
  });

  it('reads the prefix from the uri path, and keeps a lone slash as no prefix', () => {
    expect(parse({ type: 's3', uri: 's3://b/files/' })).toMatchObject({ bucket: 'b', prefix: 'files' });
    expect(parse({ type: 's3', uri: 's3://b/a/b' })).toMatchObject({ prefix: 'a/b' });
    expect(parse({ type: 's3', uri: 's3://b/' })).toMatchObject({ prefix: '' });
  });

  it('reads region and the presign TTL', () => {
    expect(parse({ type: 's3', uri: 's3://b', region: 'us-east-1', presign_ttl_seconds: 60 })).toMatchObject({
      region: 'us-east-1',
      presign_ttl_seconds: 60,
    });
  });

  it('rejects an unknown type and lists the supported ones', () => {
    expect(() => parse({ type: 'gcs', uri: 'gs://b' })).toThrow('OBJECT_STORE_SETTINGS "type" must be one of s3');
  });

  it('rejects invalid JSON', () => {
    expect(() => parseObjectStoreConfig('{')).toThrow('OBJECT_STORE_SETTINGS must be valid JSON');
  });

  it.each([
    ['a missing uri', { type: 's3' }],
    ['a uri that is not s3', { type: 's3', uri: 'https://b' }],
    ['a uri without a bucket', { type: 's3', uri: 's3:///files' }],
    ['an unknown key', { type: 's3', uri: 's3://b', extra: 1 }],
  ])('rejects %s', (_name, settings) => {
    expect(() => parse(settings)).toThrow('OBJECT_STORE_SETTINGS');
  });
});

describe('artifactsCapabilityForTenant', () => {
  const capability = (config: {
    STANDALONE: boolean;
    ARTIFACTS_ENABLED: boolean;
    ARTIFACTS_TENANT_ALLOWLIST: string[];
  }) => artifactsCapabilityForTenant('t1', config as never);

  it('reports not_supported in standalone even when the flag is on', () => {
    expect(capability({ STANDALONE: true, ARTIFACTS_ENABLED: true, ARTIFACTS_TENANT_ALLOWLIST: ['t1'] })).toEqual({
      status: 'not_supported',
    });
  });

  it('reports not_supported when the flag is off', () => {
    expect(capability({ STANDALONE: false, ARTIFACTS_ENABLED: false, ARTIFACTS_TENANT_ALLOWLIST: ['t1'] })).toEqual({
      status: 'not_supported',
    });
  });

  it('reports not_supported when the allowlist omits the tenant', () => {
    expect(capability({ STANDALONE: false, ARTIFACTS_ENABLED: true, ARTIFACTS_TENANT_ALLOWLIST: ['other'] })).toEqual({
      status: 'not_supported',
    });
  });

  it('reports enabled for a listed tenant, and for every tenant when the allowlist is empty', () => {
    expect(capability({ STANDALONE: false, ARTIFACTS_ENABLED: true, ARTIFACTS_TENANT_ALLOWLIST: ['t1'] })).toEqual({
      status: 'enabled',
    });
    expect(capability({ STANDALONE: false, ARTIFACTS_ENABLED: true, ARTIFACTS_TENANT_ALLOWLIST: [] })).toEqual({
      status: 'enabled',
    });
    expect(
      artifactsEnabledForTenant('t1', {
        STANDALONE: false,
        ARTIFACTS_ENABLED: true,
        ARTIFACTS_TENANT_ALLOWLIST: [],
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
