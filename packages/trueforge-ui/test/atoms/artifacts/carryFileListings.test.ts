import { describe, expect, it } from 'vitest';

import { carryFileListings } from '@/atoms/artifacts/carryFileListings.js';
import { createServerQueryClient } from '@/server/queryClient.js';
import { queryKeys } from '@/server/queryKeys.js';
import type { ArtifactFile } from '@/server/types.js';

const file: ArtifactFile = { path: 'index.html', isDir: false, size: 10, lastModified: null };
const nested: ArtifactFile = { path: 'assets/app.js', isDir: false, size: 5, lastModified: null };

describe('carryFileListings', () => {
  it('moves every cached level of one artifact version to the new version key', () => {
    const queryClient = createServerQueryClient();
    queryClient.setQueryData(queryKeys.artifacts.files({ artifactKey: 'a1@v1', path: '' }), [file]);
    queryClient.setQueryData(queryKeys.artifacts.files({ artifactKey: 'a1@v1', path: 'assets/' }), [nested]);
    queryClient.setQueryData(queryKeys.artifacts.files({ artifactKey: 'a2@v1', path: '' }), [file]);

    carryFileListings({ queryClient, from: 'a1@v1', to: 'a1@v2' });

    expect(queryClient.getQueryData(queryKeys.artifacts.files({ artifactKey: 'a1@v2', path: '' }))).toEqual([file]);
    expect(queryClient.getQueryData(queryKeys.artifacts.files({ artifactKey: 'a1@v2', path: 'assets/' }))).toEqual([
      nested,
    ]);
    expect(queryClient.getQueryData(queryKeys.artifacts.files({ artifactKey: 'a2@v2', path: '' }))).toBeUndefined();
  });

  it('does nothing when the key did not change', () => {
    const queryClient = createServerQueryClient();
    queryClient.setQueryData(queryKeys.artifacts.files({ artifactKey: 'a1@v1', path: '' }), [file]);

    carryFileListings({ queryClient, from: 'a1@v1', to: 'a1@v1' });

    expect(queryClient.getQueryCache().getAll()).toHaveLength(1);
  });
});
