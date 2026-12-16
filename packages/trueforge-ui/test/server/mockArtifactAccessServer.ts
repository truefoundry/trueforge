import type { ArtifactAccessGrant, ArtifactAccessServer, ArtifactAccessSubject } from '@/server/types.js';

/** In-memory grants keyed by artifact id; survive dialog open/close within a test. */
const grantsByArtifact = new Map<string, ArtifactAccessGrant[]>();

function toGrant(subject: ArtifactAccessSubject): ArtifactAccessGrant {
  return {
    ...subject,
    displayName: subject.subjectType === 'tenant' ? null : subject.subjectId,
    email: null,
    createdAt: new Date().toISOString(),
  };
}

function upsertSubjects({
  current,
  subjects,
}: {
  current: ArtifactAccessGrant[];
  subjects: ArtifactAccessSubject[];
}): ArtifactAccessGrant[] {
  const next = [...current];
  for (const subject of subjects) {
    const index = next.findIndex(
      grant => grant.subjectType === subject.subjectType && grant.subjectId === subject.subjectId,
    );
    const grant = toGrant(subject);
    if (index >= 0) {
      next[index] = { ...grant, createdAt: next[index]?.createdAt ?? grant.createdAt };
    } else {
      next.push(grant);
    }
  }
  return next;
}

/** In-memory ArtifactAccessServer for unit tests; user search always returns no matches. */
export function createMockArtifactAccessServer(): ArtifactAccessServer {
  return {
    async listAccess({ artifactId, limit = 25, pageToken }) {
      const grants = grantsByArtifact.get(artifactId) ?? [];
      const offset = pageToken == null || pageToken === '' ? 0 : Number.parseInt(pageToken, 10) || 0;
      const page = grants.slice(offset, offset + limit).map(grant => ({ ...grant }));
      const nextOffset = offset + page.length;
      return {
        data: page,
        ...(nextOffset < grants.length ? { nextPageToken: String(nextOffset) } : {}),
      };
    },
    async updateAccess({ artifactId, grant = [], revoke = [] }) {
      const current = grantsByArtifact.get(artifactId) ?? [];
      const revokeIds = new Set(revoke.map(subject => subject.subjectId));
      const pendingGrants = [...grant];
      // Role changes send revoke+grant for the same subject; keep that row's position.
      const next: ArtifactAccessGrant[] = [];
      for (const existing of current) {
        if (!revokeIds.has(existing.subjectId)) {
          next.push(existing);
          continue;
        }
        const replacementIndex = pendingGrants.findIndex(
          subject => subject.subjectType === existing.subjectType && subject.subjectId === existing.subjectId,
        );
        if (replacementIndex < 0) continue;
        const replacement = pendingGrants[replacementIndex];
        if (replacement == null) continue;
        pendingGrants.splice(replacementIndex, 1);
        next.push({ ...toGrant(replacement), createdAt: existing.createdAt });
      }
      grantsByArtifact.set(artifactId, upsertSubjects({ current: next, subjects: pendingGrants }));
    },
    async searchUsers() {
      return { data: [] };
    },
  };
}

/** Clears every mock grant so cases do not leak into each other. */
export function resetMockArtifactAccessGrants(): void {
  grantsByArtifact.clear();
}
