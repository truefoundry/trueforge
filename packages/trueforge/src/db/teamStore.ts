import type { RequestContext } from '../auth/identity';

/** Tenant teams that artifacts can be shared with. */
export interface ITeamStore {
  /** Ids of the teams the caller belongs to. */
  getCallerTeamIds(input: { context: RequestContext }): Promise<string[]>;
}

/** Standalone and OIDC have no team source, so callers belong to no teams. */
export class EmptyTeamStore implements ITeamStore {
  getCallerTeamIds(): Promise<string[]> {
    return Promise.resolve([]);
  }
}
