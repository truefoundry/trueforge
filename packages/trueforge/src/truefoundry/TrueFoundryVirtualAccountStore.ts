import type { RequestContext } from '../auth/identity';
import type { IVirtualAccountStore, VirtualAccount } from '../db/virtualAccountStore';
import { callerAccessToken } from './accessToken';
import {
  PEEK_IDS_CHUNK_SIZE,
  type TrueFoundryServiceFoundryServerClient,
} from './TrueFoundryServiceFoundryServerClient';

/** Tenant virtual accounts from ServiceFoundry, looked up with the caller's token. */
export class TrueFoundryVirtualAccountStore implements IVirtualAccountStore {
  readonly #client: Pick<TrueFoundryServiceFoundryServerClient, 'peekVirtualAccounts'>;

  constructor(client: Pick<TrueFoundryServiceFoundryServerClient, 'peekVirtualAccounts'>) {
    this.#client = client;
  }

  async getVirtualAccountsByIds(input: { context: RequestContext; ids: readonly string[] }): Promise<VirtualAccount[]> {
    const ids = [...new Set(input.ids)];
    if (ids.length === 0) {
      return [];
    }
    const accessToken = await callerAccessToken(input.context)();
    const found: VirtualAccount[] = [];
    for (let i = 0; i < ids.length; i += PEEK_IDS_CHUNK_SIZE) {
      const accounts = await this.#client.peekVirtualAccounts({
        accessToken,
        ids: ids.slice(i, i + PEEK_IDS_CHUNK_SIZE),
      });
      found.push(...accounts.map(account => ({ id: account.id, display_name: account.name })));
    }
    return found;
  }
}
