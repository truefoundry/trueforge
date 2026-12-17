import type { RequestContext } from '../../../src/auth/identity';
import { TrueFoundryVirtualAccountStore } from '../../../src/truefoundry/TrueFoundryVirtualAccountStore';

const context: RequestContext = {
  tenant_id: 'acme',
  subject: { id: 'caller', type: 'user', display_name: 'Caller' },
  roles: [],
  user_credential: 'caller-token',
};

describe('TrueFoundryVirtualAccountStore.getVirtualAccountsByIds', () => {
  it('maps de-duplicated, chunked virtual account lookups to display names', async () => {
    const peekVirtualAccounts = jest.fn(async ({ ids }: { ids: readonly string[] }) =>
      ids.includes('va1') ? [{ id: 'va1', name: 'build-bot' }] : [],
    );
    const ids = ['va1', 'va1', ...Array.from({ length: 60 }, (_, i) => `x${String(i)}`)];

    await expect(
      new TrueFoundryVirtualAccountStore({ peekVirtualAccounts }).getVirtualAccountsByIds({ context, ids }),
    ).resolves.toEqual([{ id: 'va1', display_name: 'build-bot' }]);
    expect(peekVirtualAccounts).toHaveBeenCalledTimes(2);
    expect(peekVirtualAccounts.mock.calls[0]?.[0]).toMatchObject({ accessToken: 'caller-token' });
  });

  it('skips the lookup when no ids are given', async () => {
    const peekVirtualAccounts = jest.fn();

    await expect(
      new TrueFoundryVirtualAccountStore({ peekVirtualAccounts }).getVirtualAccountsByIds({ context, ids: [] }),
    ).resolves.toEqual([]);
    expect(peekVirtualAccounts).not.toHaveBeenCalled();
  });
});
