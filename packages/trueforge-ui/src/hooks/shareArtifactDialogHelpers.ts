import { createMockArtifactAccessServer } from '../server/mockArtifactAccessServer.js';
import type { ArtifactAccessGrant, ArtifactAccessServer, ArtifactAccessSubject, Subject } from '../server/types.js';

export type ArtifactShareOwner = {
  id: string;
  displayName: string;
};

/** Shared singleton so every dialog sees the same mock grants until the host provides a real port. */
export const fallbackArtifactAccess = createMockArtifactAccessServer();

export function isUserGrantFor(subjectId: string) {
  return (grant: ArtifactAccessGrant) => grant.subjectType === 'user' && grant.subjectId === subjectId;
}

export function ownerFromSubject(subject: Subject | undefined): ArtifactShareOwner | undefined {
  if (subject == null) return undefined;
  return { id: subject.subjectId, displayName: subject.subjectDisplayName || subject.subjectId };
}

/** Takes only the invited users from an invite response, so the response cannot undo newer tenant or removal changes. */
export function mergeInvitedGrants({
  current,
  granted,
  invitedIds,
}: {
  current: ArtifactAccessGrant[];
  granted: ArtifactAccessGrant[];
  invitedIds: ReadonlySet<string>;
}): ArtifactAccessGrant[] {
  const isInvited = (grant: ArtifactAccessGrant) => grant.subjectType === 'user' && invitedIds.has(grant.subjectId);
  return [...current.filter(grant => !isInvited(grant)), ...granted.filter(isInvited)];
}

export function resolveArtifactAccess({
  serverAccess,
  sessionSearchUsers,
}: {
  serverAccess: ArtifactAccessServer | undefined;
  sessionSearchUsers: ArtifactAccessServer['searchUsers'] | undefined;
}): ArtifactAccessServer {
  if (serverAccess != null) return serverAccess;
  if (sessionSearchUsers == null) return fallbackArtifactAccess;
  return {
    ...fallbackArtifactAccess,
    searchUsers: sessionSearchUsers,
  };
}

export function toUserSubjects({
  users,
  role,
}: {
  users: { id: string }[];
  role: ArtifactAccessSubject['role'];
}): ArtifactAccessSubject[] {
  return users.map(user => ({ subjectType: 'user', subjectId: user.id, role }));
}
