import type { RequestContext } from '../auth/identity';
import type { ITeamStore, Team } from '../db/teamStore';
import { callerAccessToken } from './accessToken';
import {
  PEEK_IDS_CHUNK_SIZE,
  type TrueFoundryServiceFoundryServerClient,
} from './TrueFoundryServiceFoundryServerClient';

/** Tenant teams from ServiceFoundry, looked up with the caller's token. */
export class TrueFoundryTeamStore implements ITeamStore {
  readonly #client: Pick<TrueFoundryServiceFoundryServerClient, 'getSession' | 'peekTeams'>;

  constructor(client: Pick<TrueFoundryServiceFoundryServerClient, 'getSession' | 'peekTeams'>) {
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

  async getTeamsByIds(input: { context: RequestContext; ids: readonly string[] }): Promise<Team[]> {
    const ids = [...new Set(input.ids)];
    if (ids.length === 0) {
      return [];
    }
    const accessToken = await callerAccessToken(input.context)();
    const found: Team[] = [];
    for (let i = 0; i < ids.length; i += PEEK_IDS_CHUNK_SIZE) {
      const teams = await this.#client.peekTeams({ accessToken, ids: ids.slice(i, i + PEEK_IDS_CHUNK_SIZE) });
      found.push(...teams.map(team => ({ id: team.id, display_name: team.name })));
    }
    return found;
  }
}
