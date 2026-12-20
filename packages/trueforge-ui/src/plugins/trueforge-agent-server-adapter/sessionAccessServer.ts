import type { TrueForge, TrueForgeApi } from '@truefoundry/trueforge-sdk';

import type { SessionAccessGrant, SessionAccessServer } from '../../server/types.js';
import { createTrueForgeClient, type CreateTrueForgeClientOptions } from './client.js';
import { searchDirectoryUsers, usersById } from './directoryUsers.js';

export type CreateHarnessSessionAccessServerOptions = CreateTrueForgeClientOptions & {
  client?: TrueForge;
};

async function toAccessGrants({
  client,
  grants,
}: {
  client: TrueForge;
  grants: TrueForgeApi.SessionGrant[];
}): Promise<SessionAccessGrant[]> {
  const userGrants = grants.filter(grant => grant.subject.subjectType === 'user');
  const users = await usersById({ client, ids: userGrants.map(grant => grant.subject.subjectId) });
  return grants.map(grant => {
    const user = grant.subject.subjectType === 'user' ? users.get(grant.subject.subjectId) : undefined;
    return {
      subjectType: grant.subject.subjectType,
      subjectId: grant.subject.subjectId,
      displayName: user?.displayName ?? null,
      email: user?.email ?? null,
      createdAt: grant.createdAt,
    };
  });
}

export function createHarnessSessionAccessServer(
  options: CreateHarnessSessionAccessServerOptions = {},
): SessionAccessServer {
  const client = options.client ?? createTrueForgeClient(options);
  return {
    async listAccess({ sessionId }) {
      const { data } = await client.sessions.listGrants(sessionId);
      return toAccessGrants({ client, grants: data });
    },
    async grantAccess({ sessionId, subjects }) {
      const { data } = await client.sessions.updateGrants(sessionId, { grant: subjects });
      return toAccessGrants({ client, grants: data });
    },
    async revokeAccess({ sessionId, subjectType, subjectId }) {
      await client.sessions.updateGrants(sessionId, { revoke: [{ subjectType, subjectId }] });
    },
    searchUsers: req => searchDirectoryUsers({ client, req }),
  };
}
