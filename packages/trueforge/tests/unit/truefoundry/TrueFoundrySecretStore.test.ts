import type { RequestContext } from '../../../src/auth/identity';
import { SecretRejectedError } from '../../../src/db/secretStore';
import { TrueFoundrySecretStore } from '../../../src/truefoundry/TrueFoundrySecretStore';

const REF = 'tfy-secret://acme:slack:bot-token';

const context: RequestContext = {
  tenant_id: 'acme',
  subject: { id: 'alice', type: 'user', display_name: 'alice' },
  roles: [],
  user_credential: 'alice-token',
};

function setup({ fqns = [] }: { fqns?: string[] } = {}) {
  const client = {
    listSecretFqns: jest.fn(() => Promise.resolve(fqns)),
    canReadSecrets: jest.fn(() => Promise.resolve(true)),
    getSecretValues: jest.fn((input: { refs: readonly string[] }): Promise<string[] | undefined> =>
      Promise.resolve(input.refs.map(() => 'xoxb-value')),
    ),
  };
  return { client, store: new TrueFoundrySecretStore(client) };
}

describe('TrueFoundrySecretStore', () => {
  it('searches secret names case-insensitively, sorts them, then pages', async () => {
    const { client, store } = setup({ fqns: ['acme:slack:Token-b', 'acme:github:key', 'acme:slack:token-a'] });

    await expect(store.listSecrets({ context, query: 'TOKEN', limit: 1, offset: 1 })).resolves.toEqual({
      data: [{ ref: 'tfy-secret://acme:slack:Token-b', name: 'slack:Token-b', provider: { type: 'truefoundry' } }],
      total: 2,
    });
    expect(client.listSecretFqns).toHaveBeenCalledWith({ accessToken: 'alice-token' });
  });

  it('refuses a secret the caller cannot read, without reading its value', async () => {
    const { client, store } = setup();
    client.canReadSecrets.mockResolvedValue(false);

    await expect(store.getSecret({ context, field: REF })).rejects.toThrow(SecretRejectedError);
    expect(client.getSecretValues).not.toHaveBeenCalled();
  });

  it('takes no raw values from a caller, but passes through ones already stored', async () => {
    const { client, store } = setup();

    await expect(store.getSecret({ context, field: 'xoxb-raw' })).rejects.toThrow(SecretRejectedError);
    await expect(store.getSecretValue({ tenant_id: 'acme', field: 'xoxb-raw' })).resolves.toBe('xoxb-raw');
    expect(client.getSecretValues).not.toHaveBeenCalled();
  });

  it('reads the value again after the caller picks the secret, so a rotation is seen', async () => {
    const { client, store } = setup();
    await store.getSecretValue({ tenant_id: 'acme', field: REF });
    client.getSecretValues.mockResolvedValue(['xoxb-rotated']);

    await expect(store.getSecret({ context, field: REF })).resolves.toMatchObject({ name: 'slack:bot-token' });
    await expect(store.getSecretValue({ tenant_id: 'acme', field: REF })).resolves.toBe('xoxb-rotated');
  });

  it('shares one lookup between concurrent reads and caches it per tenant', async () => {
    const { client, store } = setup();

    await Promise.all([
      store.getSecretValue({ tenant_id: 'acme', field: REF }),
      store.getSecretValue({ tenant_id: 'acme', field: REF }),
    ]);
    await store.getSecretValue({ tenant_id: 'acme', field: REF });
    expect(client.getSecretValues).toHaveBeenCalledTimes(1);

    await store.getSecretValue({ tenant_id: 'other', field: REF });
    expect(client.getSecretValues).toHaveBeenLastCalledWith({ tenantName: 'other', refs: [REF] });
  });

  it('does not cache a failed lookup', async () => {
    const { client, store } = setup();
    client.getSecretValues.mockResolvedValueOnce(undefined);

    await expect(store.getSecretValue({ tenant_id: 'acme', field: REF })).rejects.toThrow(
      'does not exist or has no value',
    );
    await expect(store.getSecretValue({ tenant_id: 'acme', field: REF })).resolves.toBe('xoxb-value');
  });
});
