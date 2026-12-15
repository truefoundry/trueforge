import type { RequestContext } from '../auth/identity';
import type { ITeamStore } from '../db/teamStore';
import type { TrueFoundryServiceFoundryServerClient } from './TrueFoundryServiceFoundryServerClient';

/** Tenant teams from ServiceFoundry, looked up with the caller's token. */
export class TrueFoundryTeamStore implements ITeamStore {
  readonly #client: Pick<TrueFoundryServiceFoundryServerClient, 'getSession'>;

  constructor(client: Pick<TrueFoundryServiceFoundryServerClient, 'getSession'>) {
    this.#client = client;
  }

  /** Callers without a token (e.g. assumed users) resolve to no teams. */
  async getCallerTeamIds(input: { context: RequestContext }): Promise<string[]> {
    if (input.context.user_credential === null) {
      return [];
    }
    const session = await this.#client.getSession(input.context.user_credential);
    return (session.user.teams ?? []).map(team => team.id);
  }
}
