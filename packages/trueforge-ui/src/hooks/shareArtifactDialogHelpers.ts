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

export function resolveArtifactAccess({
  serverAccess,
}: {
  serverAccess: ArtifactAccessServer | undefined;
}): ArtifactAccessServer {
  // Until the host wires a real artifactAccess port, keep the full mock (including directory
  // search). Session user search must not replace it — that left invite results empty while
  // grants still used the mock.
  return serverAccess ?? fallbackArtifactAccess;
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
