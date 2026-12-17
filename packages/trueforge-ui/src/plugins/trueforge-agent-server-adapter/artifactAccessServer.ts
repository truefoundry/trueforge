import type { TrueForge, TrueForgeApi } from '@truefoundry/trueforge-sdk';

import {
  ARTIFACT_ACCESS_TENANT_SUBJECT_ID,
  type ArtifactAccessGrant,
  type ArtifactAccessRole,
  type ArtifactAccessServer,
  type ArtifactAccessSubjectType,
} from '../../server/types.js';
import { toListResult } from './chatServer.js';
import { createTrueForgeClient, type CreateTrueForgeClientOptions } from './client.js';
import { searchDirectoryUsers, usersById } from './directoryUsers.js';

export type CreateHarnessArtifactAccessServerOptions = CreateTrueForgeClientOptions & {
  client?: TrueForge;
};

function isArtifactAccessSubjectType(value: string): value is ArtifactAccessSubjectType {
  return value === 'user' || value === 'team' || value === 'virtual_account';
}

function isArtifactAccessRole(value: string): value is ArtifactAccessRole {
  return value === 'artifact-viewer' || value === 'artifact-editor' || value === 'artifact-manager';
}

async function toAccessGrants({
  client,
  assignments,
}: {
  client: TrueForge;
  assignments: TrueForgeApi.ListRoleAssignmentsResponseItem[];
}): Promise<ArtifactAccessGrant[]> {
  const userIds = assignments
    .filter(({ subject }) => subject.subjectType === 'user' && subject.subjectId !== ARTIFACT_ACCESS_TENANT_SUBJECT_ID)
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
      displayName: user?.displayName ?? subjectDisplayName,
      email: user?.email ?? null,
      createdAt: assignment.createdAt.toISOString(),
    });
  }
  return grants;
}

/**
 * Maps `ArtifactAccessServer` to `POST|GET /api/v1/role-assignments` for artifacts.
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
                resource: { resourceType: 'artifact', resourceId: artifactId },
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
    searchUsers: req => searchDirectoryUsers({ client, req }),
  };
}
