import type { RequestContext } from '../../../src/auth/identity';
import { TrueFoundryTeamStore } from '../../../src/truefoundry/TrueFoundryTeamStore';

const context: RequestContext = {
  tenant_id: 'acme',
  subject: { id: 'caller', type: 'user', display_name: 'Caller' },
  roles: [],
  user_credential: 'caller-token',
};

function session(teams: { id: string; name: string }[] | null) {
  return {
    user: { tenantName: 'acme', roles: [], subject: { subjectId: 'caller', subjectType: 'user' }, teams },
  };
}

describe('TrueFoundryTeamStore.getCallerTeamIds', () => {
  it("returns the caller's team ids from the session", async () => {
    const getSession = jest.fn().mockResolvedValue(
      session([
        { id: 't1', name: 'eng' },
        { id: 't2', name: 'ops' },
      ]),
    );

    await expect(new TrueFoundryTeamStore({ getSession }).getCallerTeamIds({ context })).resolves.toEqual(['t1', 't2']);
    expect(getSession).toHaveBeenCalledWith('caller-token');
  });

  it('returns no teams for virtual accounts, whose session has null teams', async () => {
    const getSession = jest.fn().mockResolvedValue(session(null));

    await expect(new TrueFoundryTeamStore({ getSession }).getCallerTeamIds({ context })).resolves.toEqual([]);
  });

  it('returns no teams without a caller token', async () => {
    const getSession = jest.fn();

    await expect(
      new TrueFoundryTeamStore({ getSession }).getCallerTeamIds({ context: { ...context, user_credential: null } }),
    ).resolves.toEqual([]);
    expect(getSession).not.toHaveBeenCalled();
  });
});
