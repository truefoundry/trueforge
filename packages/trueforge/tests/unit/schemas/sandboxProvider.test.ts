import {
  StoredSandboxProviderManifestSchema,
  UpdateSandboxProviderRequestSchema,
  toDaytonaSandboxProviderInput,
  toE2BSandboxProviderInput,
  type SandboxProviderManifest,
} from '../../../src/schemas/sandboxProvider';

describe('toDaytonaSandboxProviderInput', () => {
  it('maps a Daytona wire/DB manifest to apiKey plus provider settings', () => {
    const manifest: SandboxProviderManifest = {
      type: 'daytona',
      auth: { api_key: 'dtn-test' },
      exec_timeout_ms: 60_000,
      auto_stop_interval_in_minutes: 5,
      auto_archive_interval_in_minutes: 60,
      auto_delete_interval_in_minutes: 7200,
    };

    expect(toDaytonaSandboxProviderInput(manifest)).toEqual({
      apiKey: 'dtn-test',
      timeoutMs: 60_000,
      autoStopIntervalInMinutes: 5,
      autoArchiveIntervalInMinutes: 60,
      autoDeleteIntervalInMinutes: 7200,
    });
  });
});

describe('StoredSandboxProviderManifestSchema', () => {
  it('parses a truefoundry manifest for internal store use', () => {
    expect(
      StoredSandboxProviderManifestSchema.parse({
        type: 'truefoundry',
        server_url: 'http://sandbox-server',
        nats_bridge_url: 'ws://nats-bridge',
        exec_timeout_ms: 60_000,
      }),
    ).toEqual({
      type: 'truefoundry',
      server_url: 'http://sandbox-server',
      nats_bridge_url: 'ws://nats-bridge',
      exec_timeout_ms: 60_000,
    });
  });
});

describe('UpdateSandboxProviderRequestSchema', () => {
  it('rejects a truefoundry manifest (settings PUT is Daytona-only)', () => {
    expect(() =>
      UpdateSandboxProviderRequestSchema.parse({
        manifest: {
          type: 'truefoundry',
          server_url: 'http://sandbox-server',
          nats_bridge_url: 'ws://nats-bridge',
          exec_timeout_ms: 60_000,
        },
      }),
    ).toThrow();
  });
});

describe('E2B sandbox provider schema', () => {
  const e2b = {
    type: 'e2b' as const,
    auth: { api_key: 'e2b-test' },
    domain: 'e2b.example.com',
    exec_timeout_ms: 60_000,
    sandbox_timeout_ms: 600_000,
  };

  it('maps an E2B manifest to apiKey, domain and provider settings', () => {
    expect(toE2BSandboxProviderInput(e2b)).toEqual({
      apiKey: 'e2b-test',
      domain: 'e2b.example.com',
      timeoutMs: 60_000,
      sandboxTimeoutMs: 600_000,
    });
  });

  it('leaves the domain undefined for E2B cloud', () => {
    const { domain: _domain, ...cloud } = e2b;

    expect(toE2BSandboxProviderInput(cloud).domain).toBeUndefined();
  });

  it('accepts E2B on the settings PUT and in the stored union', () => {
    expect(UpdateSandboxProviderRequestSchema.parse({ manifest: e2b }).manifest).toEqual(e2b);
    expect(StoredSandboxProviderManifestSchema.parse(e2b)).toEqual(e2b);
  });

  it.each([
    ['unknown field', { ...e2b, auto_stop_interval_in_minutes: 5 }],
    ['non-positive sandbox timeout', { ...e2b, sandbox_timeout_ms: 0 }],
    ['empty domain', { ...e2b, domain: '' }],
    ['Daytona-only fields on an E2B type', { type: 'e2b', auth: e2b.auth, exec_timeout_ms: 1 }],
  ])('rejects %s', (_name, manifest) => {
    expect(() => UpdateSandboxProviderRequestSchema.parse({ manifest })).toThrow();
  });
});
