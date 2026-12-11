import type {
  ArtifactAccessGrant,
  ArtifactAccessRole,
  ArtifactAccessServer,
  ArtifactAccessSubject,
  ArtifactAccessSubjectType,
  DirectoryUser,
  ListResult,
} from './types.js';

const MOCK_USERS: DirectoryUser[] = [
  { id: 'user-alice', displayName: 'Alice Chen', email: 'alice@example.com' },
  { id: 'user-bob', displayName: 'Bob Martinez', email: 'bob@example.com' },
  { id: 'user-cara', displayName: 'Cara Nguyen', email: 'cara@example.com' },
  { id: 'user-devon', displayName: 'Devon Patel', email: 'devon@example.com' },
  { id: 'user-elena', displayName: 'Elena Rossi', email: 'elena@example.com' },
];

/** In-memory grants keyed by artifact id; survive dialog open/close in the same page session. */
const grantsByArtifact = new Map<string, ArtifactAccessGrant[]>();

function nowIso(): string {
  return new Date().toISOString();
}

function cloneGrants(grants: ArtifactAccessGrant[]): ArtifactAccessGrant[] {
  return grants.map(grant => ({ ...grant }));
}

function matchesUser(user: DirectoryUser, query: string): boolean {
  const term = query.trim().toLowerCase();
  if (term.length === 0) return false;
  return (
    user.displayName.toLowerCase().includes(term) || (user.email != null && user.email.toLowerCase().includes(term))
  );
}

function resolveDirectoryUser(subjectId: string): Pick<DirectoryUser, 'displayName' | 'email'> {
  const user = MOCK_USERS.find(entry => entry.id === subjectId);
  return { displayName: user?.displayName ?? subjectId, email: user?.email ?? null };
}

function toGrant(subject: ArtifactAccessSubject): ArtifactAccessGrant {
  if (subject.subjectType === 'tenant') {
    return {
      ...subject,
      displayName: null,
      email: null,
      createdAt: nowIso(),
    };
  }
  const directory = resolveDirectoryUser(subject.subjectId);
  return {
    ...subject,
    displayName: directory.displayName,
    email: directory.email,
    createdAt: nowIso(),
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

/** Drop-in ArtifactAccessServer used until the host wires a real backend port. */
export function createMockArtifactAccessServer(options?: {
  searchUsers?: ArtifactAccessServer['searchUsers'];
  seedUsers?: DirectoryUser[];
}): ArtifactAccessServer {
  const directory = options?.seedUsers ?? MOCK_USERS;

  const searchUsers: ArtifactAccessServer['searchUsers'] = async req => {
    if (options?.searchUsers != null) return options.searchUsers(req);
    const query = req.query ?? '';
    const limit = req.limit ?? 25;
    const matched = directory.filter(user => matchesUser(user, query));
    const offset = req.pageToken == null || req.pageToken === '' ? 0 : Number.parseInt(req.pageToken, 10) || 0;
    const page = matched.slice(offset, offset + limit);
    const nextOffset = offset + page.length;
    const result: ListResult<DirectoryUser> = {
      data: page,
      ...(nextOffset < matched.length ? { nextPageToken: String(nextOffset) } : {}),
    };
    return result;
  };

  return {
    async listAccess({ artifactId, limit = 25, pageToken }) {
      const grants = grantsByArtifact.get(artifactId) ?? [];
      const offset = pageToken == null || pageToken === '' ? 0 : Number.parseInt(pageToken, 10) || 0;
      const page = cloneGrants(grants.slice(offset, offset + limit));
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
    searchUsers,
  };
}

/** Clears every mock grant. Used by tests so cases do not leak into each other. */
export function resetMockArtifactAccessGrants(): void {
  grantsByArtifact.clear();
}

export type { ArtifactAccessRole, ArtifactAccessSubjectType };
