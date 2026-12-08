import { E2BSandboxProvider, SANDBOX_IMAGE_URI } from '@truefoundry/trueforge-core/core';
import { AuthenticationError } from 'e2b';
import { HTTPException } from 'hono/http-exception';
import { createLogger } from 'winston';
import type { ISandboxEnvironmentStore } from '../../../src/db/sandboxEnvironmentStore';
import { resolveSandboxEnvironment } from '../../../src/runtime/sessionResources';
import {
  getSandboxBuildFailureMessage,
  getSandboxProviderAuthorizationErrorMessage,
  isSandboxProviderAuthError,
  toE2BSandboxEnvironment,
  toE2BSandboxProvider,
  toSandboxProviderFromRecord,
} from '../../../src/sandbox/providerUtils';
import type { StoredSandboxEnvironmentManifest } from '../../../src/schemas/sandboxEnvironment';
import type { StoredSandboxProviderManifest } from '../../../src/schemas/sandboxProvider';

const logger = createLogger({ silent: true });

const e2bManifest: StoredSandboxProviderManifest = {
  type: 'e2b',
  auth: { api_key: 'e2b-test' },
  domain: 'e2b.example.com',
  exec_timeout_ms: 60_000,
  sandbox_timeout_ms: 600_000,
};

function storedEnvironment(
  overrides: Partial<StoredSandboxEnvironmentManifest> = {},
): StoredSandboxEnvironmentManifest {
  return {
    name: 'my-env',
    resources: { cpu: 2, memory: 4, disk: 10 },
    type: 'e2b',
    sandbox_provider: 'e2b',
    ...overrides,
  };
}

describe('toE2BSandboxEnvironment', () => {
  it('defaults to the release sandbox image and maps resources and the template ref', () => {
    expect(toE2BSandboxEnvironment({ external_ref: 'trueforge-abc', manifest: storedEnvironment() })).toEqual({
      template_ref: 'trueforge-abc',
      image_uri: SANDBOX_IMAGE_URI,
      resources: { cpu: 2, memory: 4, disk: 10 },
    });
  });

  it('carries the build script, env vars and the domain allow list', () => {
    const environment = toE2BSandboxEnvironment({
      external_ref: 'trueforge-abc',
      manifest: storedEnvironment({
        image: { type: 'build', build_script: 'pip install httpx' },
        environment_variables: { FOO: 'bar' },
        networking: { domain_allow_list: 'a.com,b.com' },
      }),
    });

    expect(environment).toMatchObject({
      image: { type: 'build', build_script: 'pip install httpx' },
      environment_variables: { FOO: 'bar' },
      networking: { domain_allow_list: 'a.com,b.com' },
    });
    expect(environment.networking).not.toHaveProperty('secrets');
  });

  it('maps each secret onto its E2B secret name, hosts and header injection', () => {
    const environment = toE2BSandboxEnvironment({
      external_ref: 'trueforge-abc',
      mounted_secrets: { TOKEN: 'trueforge-secret-1' },
      manifest: storedEnvironment({
        networking: {
          secrets: [
            { env: 'TOKEN', value: 'x', hosts: ['a.com'], injection: { header: 'Authorization', prefix: 'Bearer ' } },
            { env: 'UNMOUNTED', value: 'y', hosts: ['b.com'], injection: { header: 'X-Key' } },
          ],
        },
      }),
    });

    expect(environment.networking?.secrets).toEqual([
      { secret_name: 'trueforge-secret-1', hosts: ['a.com'], header: 'Authorization', prefix: 'Bearer ' },
    ]);
  });
});

describe('E2B provider construction', () => {
  it('builds an env-capable E2B provider from a stored E2B record', () => {
    const provider = toSandboxProviderFromRecord({
      record: { tenant_id: 'acme', manifest: e2bManifest, created_at: '', updated_at: '' },
      tenant_id: 'acme',
      logger,
    });

    expect(provider).toBeInstanceOf(E2BSandboxProvider);
    expect(provider.type).toBe('e2b');
    expect(provider.envSupported).toBe(true);
  });

  it('refuses a non-E2B manifest', () => {
    expect(() =>
      toE2BSandboxProvider({
        manifest: {
          type: 'truefoundry',
          server_url: 'http://s',
          nats_bridge_url: 'ws://n',
          exec_timeout_ms: 1,
        },
        tenant_id: 'acme',
        logger,
      }),
    ).toThrow('E2B sandbox provider required');
  });
});

describe('provider-neutral error helpers', () => {
  it('recognises E2B authentication failures', () => {
    const error = new AuthenticationError('bad key');

    expect(isSandboxProviderAuthError(error)).toBe(true);
    expect(getSandboxProviderAuthorizationErrorMessage(error)).toMatch(/rejected the API key/);
    expect(getSandboxBuildFailureMessage(error)).toMatch(/rejected the API key/);
  });

  it('ignores unrelated errors so transient failures keep retrying', () => {
    const error = new Error('socket hang up');

    expect(isSandboxProviderAuthError(error)).toBe(false);
    expect(getSandboxProviderAuthorizationErrorMessage(error)).toBeUndefined();
    expect(getSandboxBuildFailureMessage(error)).toBeUndefined();
  });
});

describe('resolveSandboxEnvironment provider guard', () => {
  function storeWith(manifest: StoredSandboxEnvironmentManifest): ISandboxEnvironmentStore {
    return Object.assign(Object.create(null), {
      getActiveEnvironment: jest.fn().mockResolvedValue({
        environment: { name: 'my-env', enabled: true },
        version: { status: 'ready', status_reason: null, external_ref: 'ref-1', manifest },
      }),
    });
  }

  it('returns the stored input when the environment was built for the active provider', async () => {
    const resolved = await resolveSandboxEnvironment({
      tenant_id: 'acme',
      name: 'my-env',
      provider_type: 'e2b',
      sandboxEnvironmentStore: storeWith(storedEnvironment()),
    });

    expect(resolved).toMatchObject({ external_ref: 'ref-1' });
  });

  it('rejects an environment that was built for another provider', async () => {
    const result = resolveSandboxEnvironment({
      tenant_id: 'acme',
      name: 'my-env',
      provider_type: 'e2b',
      sandboxEnvironmentStore: storeWith(storedEnvironment({ type: 'daytona', sandbox_provider: 'daytona' })),
    });

    await expect(result).rejects.toBeInstanceOf(HTTPException);
    await expect(result).rejects.toThrow(/created for the daytona provider — recreate it for e2b/);
  });
});
