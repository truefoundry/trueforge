import { createSecretsRouter } from '../../../src/apis/secrets';
import { STANDALONE_REQUEST_CONTEXT } from '../../../src/auth/identity';
import { PlainSecretStore, type ISecretStore } from '../../../src/db/secretStore';
import { TrueFoundrySecretStore } from '../../../src/truefoundry/TrueFoundrySecretStore';
import { mountWithErrorHandler } from '../mountWithErrorHandler';

function makeRouter(secretStore: ISecretStore) {
  return mountWithErrorHandler(
    createSecretsRouter({
      secretStore,
      resolveRequestContext: () => ({ ...STANDALONE_REQUEST_CONTEXT, user_credential: 'caller-token' }),
    }),
  );
}

describe('secrets router', () => {
  it('answers 501 where there is no secret store', async () => {
    const response = await makeRouter(new PlainSecretStore()).request('/');
    expect(response.status).toBe(501);
  });

  it('pages through matching secrets', async () => {
    const router = makeRouter(
      new TrueFoundrySecretStore({
        listSecretFqns: () => Promise.resolve(['acme:slack:a', 'acme:slack:b']),
        canReadSecrets: () => Promise.reject(new Error('not used')),
        getSecretValues: () => Promise.reject(new Error('not used')),
      }),
    );

    const first = (await (await router.request('/?limit=1')).json()) as {
      data: unknown[];
      pagination: { next_page_token?: string };
    };
    expect(first.data).toEqual([
      { ref: 'tfy-secret://acme:slack:a', name: 'slack:a', provider: { type: 'truefoundry' } },
    ]);
    const token = first.pagination.next_page_token ?? '';
    const second = await router.request(`/?limit=1&page_token=${encodeURIComponent(token)}`);
    expect(await second.json()).toMatchObject({ data: [{ name: 'slack:b' }] });
  });
});
