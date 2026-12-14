import { beforeEach, describe, expect, it } from 'vitest';

import { createMockArtifactAccessServer, resetMockArtifactAccessGrants } from '@/server/mockArtifactAccessServer.js';

describe('createMockArtifactAccessServer', () => {
  beforeEach(() => {
    resetMockArtifactAccessGrants();
  });

  it('keeps collaborator order when a role is changed via revoke+grant', async () => {
    const server = createMockArtifactAccessServer();
    await server.updateAccess({
      artifactId: 'art1',
      grant: [
        { subjectType: 'user', subjectId: 'user-bob', role: 'artifact-manager' },
        { subjectType: 'user', subjectId: 'user-alice', role: 'artifact-viewer' },
        { subjectType: 'user', subjectId: 'user-cara', role: 'artifact-viewer' },
        { subjectType: 'user', subjectId: 'user-devon', role: 'artifact-editor' },
      ],
    });

    await server.updateAccess({
      artifactId: 'art1',
      revoke: [{ subjectId: 'user-alice' }],
      grant: [{ subjectType: 'user', subjectId: 'user-alice', role: 'artifact-manager' }],
    });

    const listed = await server.listAccess({ artifactId: 'art1' });
    expect(listed.data.map(grant => grant.subjectId)).toEqual(['user-bob', 'user-alice', 'user-cara', 'user-devon']);
    expect(listed.data.find(grant => grant.subjectId === 'user-alice')?.role).toBe('artifact-manager');
  });
});
