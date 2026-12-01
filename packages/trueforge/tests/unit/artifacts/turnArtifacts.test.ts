import type { Subject } from '@truefoundry/trueforge-core/agent-session';
import type { IObjectStore } from '@truefoundry/trueforge-core/core';
import { resolveTurnArtifactsProvider } from '../../../src/artifacts/turnArtifacts';
import type { ArtifactsConfig } from '../../../src/config';
import type { ArtifactRecord, ArtifactVersionRecord, CreateArtifactInput } from '../../../src/db/artifactStore';

const SUBJECT: Subject = { subject_id: 'u1', subject_type: 'user', subject_display_name: 'User' };
const OBJECT_STORE: IObjectStore = {
  presignPut: () => Promise.resolve({ url: 'https://s3.test/a', headers: {} }),
  listObjects: () => Promise.resolve([]),
};
const FILES_METADATA = { entry_point: 'index.html', total_bytes: 5, root_path: 'artifacts/t1/art-new/p1' };
const ARTIFACTS_CONFIG: ArtifactsConfig = { tenants: { t1: { enabled: 'on' } }, max_files: 5, max_total_bytes: 100 };

function artifactRecord(overrides: Partial<ArtifactRecord> = {}): ArtifactRecord {
  return {
    id: 'art-1',
    tenant_id: 't1',
    name: 'Report',
    latest_version: 1,
    latest_entry_point: 'index.html',
    created_by_subject: SUBJECT,
    created_by_session_id: 's1',
    created_by_agent_id: null,
    created_at: '2026-11-26T00:00:00.000Z',
    updated_at: '2026-11-26T00:00:00.000Z',
    ...overrides,
  };
}

function setup(
  options: {
    existing?: ArtifactRecord;
    objectStore?: IObjectStore | undefined;
    overrides?: Partial<Parameters<typeof resolveTurnArtifactsProvider>[0]>;
  } = {},
) {
  const version: ArtifactVersionRecord = {
    artifact_id: 'art-new',
    version: 1,
    files_metadata: FILES_METADATA,
    created_by_subject: SUBJECT,
    created_by_session_id: 's1',
    created_by_agent_id: 'agent-1',
    created_at: '2026-11-26T00:00:00.000Z',
  };
  const createArtifact = jest.fn((input: CreateArtifactInput) =>
    Promise.resolve(artifactRecord({ ...input, latest_version: 0, latest_entry_point: null })),
  );
  const createVersion = jest.fn((): Promise<ArtifactVersionRecord | undefined> => Promise.resolve(version));
  const provider = resolveTurnArtifactsProvider({
    tenant_id: 't1',
    session_id: 's1',
    agent_id: 'agent-1',
    subject: SUBJECT,
    artifactStore: {
      getArtifact: ({ id }) => Promise.resolve(options.existing?.id === id ? options.existing : undefined),
      createArtifact,
      createVersion,
    },
    resolveObjectStore: () => ('objectStore' in options ? options.objectStore : OBJECT_STORE),
    artifactsConfig: ARTIFACTS_CONFIG,
    ...options.overrides,
  });
  return { provider, createArtifact, createVersion };
}

const CREATED_BY = { created_by_subject: SUBJECT, created_by_session_id: 's1', created_by_agent_id: 'agent-1' };

describe('resolveTurnArtifactsProvider', () => {
  it('is undefined when the tenant has no object store', () => {
    expect(setup({ objectStore: undefined }).provider).toBeUndefined();
  });

  it.each([
    ['artifact store', { artifactStore: undefined }],
    ['object store resolver', { resolveObjectStore: undefined }],
    ['artifacts config', { artifactsConfig: undefined }],
  ])('is undefined without an %s', (_name, overrides) => {
    expect(setup({ overrides }).provider).toBeUndefined();
  });

  it('uses the configured limits', () => {
    expect(setup().provider?.limits).toEqual({ max_files: 5, max_total_bytes: 100 });
  });

  it.each([
    ['a missing artifact', undefined, undefined],
    [
      "another user's artifact",
      artifactRecord({ created_by_subject: { ...SUBJECT, subject_id: 'u2' } }),
      { name: 'Report', access: 'none' },
    ],
    ["the user's own artifact", artifactRecord(), { name: 'Report', access: 'write' }],
  ])('returns the access to %s', async (_name, existing, expected) => {
    const { provider } = setup(existing === undefined ? {} : { existing });
    await expect(provider?.getArtifactAccess({ artifact_id: 'art-1' })).resolves.toEqual(expected);
  });

  it('creates a missing artifact, then its first version, bound to the session', async () => {
    const { provider, createArtifact, createVersion } = setup();

    await expect(
      provider?.createVersion({ artifact_id: 'art-new', name: 'Q3 report', files_metadata: FILES_METADATA }),
    ).resolves.toMatchObject({ version: 1 });

    expect(createArtifact).toHaveBeenCalledWith({ id: 'art-new', tenant_id: 't1', name: 'Q3 report', ...CREATED_BY });
    expect(createVersion).toHaveBeenCalledWith({
      tenant_id: 't1',
      artifact_id: 'art-new',
      files_metadata: FILES_METADATA,
      ...CREATED_BY,
    });
    expect(createArtifact.mock.invocationCallOrder[0]).toBeLessThan(createVersion.mock.invocationCallOrder[0] ?? 0);
  });

  it('adds a version to an existing artifact', async () => {
    const { provider, createArtifact, createVersion } = setup({ existing: artifactRecord() });

    await expect(
      provider?.createVersion({ artifact_id: 'art-1', name: null, files_metadata: FILES_METADATA }),
    ).resolves.toMatchObject({ version: 1 });

    expect(createArtifact).not.toHaveBeenCalled();
    expect(createVersion).toHaveBeenCalledWith({
      tenant_id: 't1',
      artifact_id: 'art-1',
      files_metadata: FILES_METADATA,
      ...CREATED_BY,
    });
  });

  it('is undefined for a missing artifact without a name', async () => {
    const { provider, createArtifact, createVersion } = setup();

    await expect(
      provider?.createVersion({ artifact_id: 'art-1', name: null, files_metadata: FILES_METADATA }),
    ).resolves.toBeUndefined();

    expect(createArtifact).not.toHaveBeenCalled();
    expect(createVersion).not.toHaveBeenCalled();
  });
});
