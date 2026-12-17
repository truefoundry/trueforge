import {
  ARTIFACT_ACCESS_TENANT_SUBJECT_ID,
  type ArtifactAccessGrant,
  type ArtifactAccessSubject,
  type Subject,
} from '../server/types.js';

export type ArtifactShareOwner = {
  id: string;
  displayName: string;
};

export function isUserGrantFor(subjectId: string) {
  return (grant: ArtifactAccessGrant) => grant.subjectType === 'user' && grant.subjectId === subjectId;
}

export function isTenantGrant(grant: ArtifactAccessGrant) {
  return isUserGrantFor(ARTIFACT_ACCESS_TENANT_SUBJECT_ID)(grant);
}

export function ownerFromSubject(subject: Subject | undefined): ArtifactShareOwner | undefined {
  if (subject == null) return undefined;
  return { id: subject.subjectId, displayName: subject.subjectDisplayName || subject.subjectId };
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
