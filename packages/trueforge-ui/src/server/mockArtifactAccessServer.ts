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
    async listAccess({ artifactId }) {
      return cloneGrants(grantsByArtifact.get(artifactId) ?? []);
    },
    async grantAccess({ artifactId, subjects }) {
      const current = grantsByArtifact.get(artifactId) ?? [];
      const next = upsertSubjects({ current, subjects });
      grantsByArtifact.set(artifactId, next);
      return cloneGrants(next);
    },
    async updateAccess({ artifactId, subjectType, subjectId, role }) {
      const current = grantsByArtifact.get(artifactId) ?? [];
      const index = current.findIndex(grant => grant.subjectType === subjectType && grant.subjectId === subjectId);
      if (index < 0) {
        throw new Error('Access grant not found.');
      }
      const existing = current[index];
      if (existing == null) {
        throw new Error('Access grant not found.');
      }
      const updated: ArtifactAccessGrant = { ...existing, role };
      const next = [...current];
      next[index] = updated;
      grantsByArtifact.set(artifactId, next);
      return { ...updated };
    },
    async revokeAccess({ artifactId, subjectType, subjectId }) {
      const current = grantsByArtifact.get(artifactId) ?? [];
      grantsByArtifact.set(
        artifactId,
        current.filter(grant => !(grant.subjectType === subjectType && grant.subjectId === subjectId)),
      );
    },
    searchUsers,
  };
}

/** Clears every mock grant. Used by tests so cases do not leak into each other. */
export function resetMockArtifactAccessGrants(): void {
  grantsByArtifact.clear();
}

export type { ArtifactAccessRole, ArtifactAccessSubjectType };
