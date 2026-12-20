import type { RequestContext } from '../auth/identity';

export interface VirtualAccount {
  id: string;
  display_name: string;
}

/** Tenant virtual accounts that artifacts can be shared with. */
export interface IVirtualAccountStore {
  /** Virtual accounts among `ids`; unknown ids are absent. */
  getVirtualAccountsByIds(input: { context: RequestContext; ids: readonly string[] }): Promise<VirtualAccount[]>;
}

/** Standalone and OIDC have no virtual account source. */
export class EmptyVirtualAccountStore implements IVirtualAccountStore {
  getVirtualAccountsByIds(): Promise<VirtualAccount[]> {
    return Promise.resolve([]);
  }
}
