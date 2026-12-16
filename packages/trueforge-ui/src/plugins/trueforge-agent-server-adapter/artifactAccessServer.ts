import type { TrueForge, TrueForgeApi } from '@truefoundry/trueforge-sdk';

import type {
  ArtifactAccessGrant,
  ArtifactAccessRole,
  ArtifactAccessServer,
  ArtifactAccessSubjectType,
  DirectoryUser,
  ListResult,
} from '../../server/types.js';
import { toListResult } from './chatServer.js';
import { createTrueForgeClient, type CreateTrueForgeClientOptions } from './client.js';

/** `GET /users?ids=` rejects more than 100 ids. */
const USER_LOOKUP_CHUNK = 100;

export type CreateHarnessArtifactAccessServerOptions = CreateTrueForgeClientOptions & {
  client?: TrueForge;
};

function toDirectoryUser(user: TrueForgeApi.User): DirectoryUser {
  return { id: user.id, displayName: user.displayName, email: user.email };
}

function isArtifactAccessSubjectType(value: string): value is ArtifactAccessSubjectType {
  return value === 'user' || value === 'tenant';
}

function isArtifactAccessRole(value: string): value is ArtifactAccessRole {
  return value === 'artifact-viewer' || value === 'artifact-editor' || value === 'artifact-manager';
}

function isoCreatedAt(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : value;
}

async function usersById({
  client,
  ids,
}: {
  client: TrueForge;
  ids: string[];
}): Promise<Map<string, TrueForgeApi.User>> {
  const byId = new Map<string, TrueForgeApi.User>();
  for (let start = 0; start < ids.length; start += USER_LOOKUP_CHUNK) {
    const page = await client.users.list({ ids: ids.slice(start, start + USER_LOOKUP_CHUNK).join(',') });
    for (const user of page.data) byId.set(user.id, user);
  }
  return byId;
}

async function toAccessGrants({
  client,
  assignments,
}: {
  client: TrueForge;
  assignments: TrueForgeApi.ListRoleAssignmentsResponseItem[];
}): Promise<ArtifactAccessGrant[]> {
  const userIds = assignments
    .filter(assignment => assignment.subject.subjectType === 'user')
    .map(assignment => assignment.subject.subjectId);
  const users = await usersById({ client, ids: userIds });
  const grants: ArtifactAccessGrant[] = [];
  for (const assignment of assignments) {
    const { subjectType, subjectId, subjectDisplayName } = assignment.subject;
    if (!isArtifactAccessSubjectType(subjectType) || !isArtifactAccessRole(assignment.role)) continue;
    const user = subjectType === 'user' ? users.get(subjectId) : undefined;
    grants.push({
      subjectType,
      subjectId,
      role: assignment.role,
      displayName: user?.displayName ?? (subjectType === 'user' ? subjectDisplayName : null),
      email: user?.email ?? null,
      createdAt: isoCreatedAt(assignment.createdAt),
    });
  }
  return grants;
}

/**
 * Maps `ArtifactAccessServer` to `POST|GET /api/v1/role-assignments` for artifacts.
 * Needs the regenerated SDK (`client.roleAssignments`) from the AGE-2901 backend merge.
 */
export function createHarnessArtifactAccessServer(
  options: CreateHarnessArtifactAccessServerOptions = {},
): ArtifactAccessServer {
  const client = options.client ?? createTrueForgeClient(options);
  return {
    async listAccess({ artifactId, limit, pageToken }) {
      const page = await client.roleAssignments.list({
        resourceType: 'artifact',
        resourceId: artifactId,
        ...(limit === undefined ? {} : { limit }),
        ...(pageToken === undefined || pageToken.length === 0 ? {} : { pageToken }),
      });
      const grants = await toAccessGrants({ client, assignments: page.data });
      return toListResult({ data: grants, response: page.response }, grant => grant);
    },
    async updateAccess({ artifactId, grant = [], revoke = [] }) {
      await client.roleAssignments.update({
        ...(grant.length === 0
          ? {}
          : {
              grant: grant.map(subject => ({
                resource: { resourceType: 'artifact' as const, resourceId: artifactId },
                role: subject.role,
                subject: { subjectType: subject.subjectType, subjectId: subject.subjectId },
              })),
            }),
        ...(revoke.length === 0
          ? {}
          : {
              revoke: revoke.map(({ subjectId }) => ({ subjectId, resourceId: artifactId })),
            }),
      });
    },
    async searchUsers(req): Promise<ListResult<DirectoryUser>> {
      const page = await client.users.list({
        ...(req.query === undefined || req.query.length === 0 ? {} : { query: req.query }),
        ...(req.limit === undefined ? {} : { limit: req.limit }),
        ...(req.pageToken === undefined || req.pageToken.length === 0 ? {} : { pageToken: req.pageToken }),
      });
      return toListResult(page, toDirectoryUser);
    },
  };
}
