import type { RequestContext } from '../auth/identity';

export interface Team {
  id: string;
  display_name: string;
}

/** Tenant teams that artifacts can be shared with. */
export interface ITeamStore {
  /** Ids of the teams the caller belongs to. */
  getCallerTeamIds(input: { context: RequestContext }): Promise<string[]>;
  /** Teams among `ids`; unknown ids are absent. */
  getTeamsByIds(input: { context: RequestContext; ids: readonly string[] }): Promise<Team[]>;
}

/** Standalone and OIDC have no team source, so callers belong to no teams. */
export class EmptyTeamStore implements ITeamStore {
  getCallerTeamIds(): Promise<string[]> {
    return Promise.resolve([]);
  }

  getTeamsByIds(): Promise<Team[]> {
    return Promise.resolve([]);
  }
}
