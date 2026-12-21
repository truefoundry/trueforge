import { DaytonaError } from '@daytona/sdk';
import { DAYTONA_SNAPSHOT_NOT_STARTED_REASON } from '@truefoundry/trueforge-core/core';
import { HTTPException } from 'hono/http-exception';
import { createLogger } from 'winston';
import type { ISandboxEnvironmentStore } from '../../../../src/db/sandboxEnvironmentStore';
import type { ISandboxProviderStore } from '../../../../src/db/sandboxProviderStore';
import { progressSandboxEnvironmentVersion } from '../../../../src/sandbox/environment/progressVersion';
import * as providerUtils from '../../../../src/sandbox/providerUtils';

jest.mock('../../../../src/sandbox/providerUtils', () => {
  const actual = jest.requireActual<typeof import('../../../../src/sandbox/providerUtils')>(
    '../../../../src/sandbox/providerUtils',
  );
  return { ...actual, toDaytonaSandboxProvider: jest.fn() };
});

const logger = createLogger({ silent: true });

const PENDING = {
  id: 'ver-1',
  tenant_id: 'tenant-1',
  environment_id: 'env-1',
  environment_name: 'pyjokes-env',
  version: 1,
  external_ref: 'trueforge-abc',
  manifest: {
    name: 'pyjokes-env',
    resources: { cpu: 1, memory: 1, disk: 3 },
    type: 'daytona' as const,
    sandbox_provider: 'daytona' as const,
    image: { type: 'build' as const, build_script: 'pip install pyjokes' },
  },
  internal_metadata: { secrets: [] as { key: string; id: string }[] },
  environment_deleted_at: null as string | null,
};

const PROVIDER_RECORD = {
  tenant_id: 'tenant-1',
  manifest: {
    type: 'daytona' as const,
    auth: { api_key: 'dtn-test' },
    exec_timeout_ms: 60_000,
    auto_stop_interval_in_minutes: 5,
    auto_archive_interval_in_minutes: 60,
    auto_delete_interval_in_minutes: 7200,
  },
  created_at: '2026-01-01T00:00:00.000Z',
  updated_at: '2026-01-01T00:00:00.000Z',
};

function makeStores(options?: { pending?: typeof PENDING | null; provider?: typeof PROVIDER_RECORD | null }) {
  const pending = options?.pending === null ? undefined : (options?.pending ?? PENDING);
  const provider = options?.provider === null ? undefined : (options?.provider ?? PROVIDER_RECORD);
  const sandboxEnvironmentStore = {
    getSandboxEnvironmentVersion: jest.fn().mockResolvedValue(pending),
    getActiveEnvironment: jest.fn().mockResolvedValue(undefined),
    markVersionReady: jest.fn().mockResolvedValue(undefined),
    listVersionExternalRefs: jest.fn().mockResolvedValue([]),
    listExternalRefsInUse: jest.fn().mockResolvedValue([]),
    markVersionFailed: jest.fn().mockResolvedValue(undefined),
    listSecretsByEnvironment: jest.fn().mockResolvedValue([]),
  };
  return {
    sandboxEnvironmentStore: sandboxEnvironmentStore as unknown as ISandboxEnvironmentStore,
    sandboxProviderStore: {
      getSandboxProvider: jest.fn().mockResolvedValue(provider),
    } as unknown as ISandboxProviderStore,
    envStore: sandboxEnvironmentStore,
  };
}

function mockProvider(methods: Record<string, jest.Mock>): void {
  jest.mocked(providerUtils.toDaytonaSandboxProvider).mockReturnValue(methods as never);
}

describe('progressSandboxEnvironmentVersion', () => {
  beforeEach(() => {
    jest.mocked(providerUtils.toDaytonaSandboxProvider).mockReset();
  });

  it('throws 404 when the version is missing', async () => {
    const { sandboxEnvironmentStore, sandboxProviderStore } = makeStores({ pending: null });
    const warn = jest.spyOn(logger, 'warn');
    await expect(
      progressSandboxEnvironmentVersion({
        sandboxEnvironmentStore,
        sandboxProviderStore,
        environment_version_id: 'missing',
        logger,
      }),
    ).rejects.toMatchObject({ status: 404 } satisfies Partial<HTTPException>);
    expect(warn).toHaveBeenCalledWith('Sandbox environment version not found', {
      environment_version_id: 'missing',
    });
  });

  it('marks ready when getBuildStatus reports ready', async () => {
    const { sandboxEnvironmentStore, sandboxProviderStore, envStore } = makeStores();
    mockProvider({
      getBuildStatus: jest.fn().mockResolvedValue({ status: 'ready', reason: null, metadata: null }),
      build: jest.fn(),
    });

    await progressSandboxEnvironmentVersion({
      sandboxEnvironmentStore,
      sandboxProviderStore,
      environment_version_id: 'ver-1',
      logger,
    });

    expect(envStore.markVersionReady).toHaveBeenCalledWith({
      environment_version_id: 'ver-1',
    });
  });

  it('calls build when snapshot has not started, then marks ready', async () => {
    const { sandboxEnvironmentStore, sandboxProviderStore, envStore } = makeStores();
    const build = jest.fn().mockResolvedValue({ status: 'ready', reason: null, metadata: null });
    mockProvider({
      getBuildStatus: jest.fn().mockResolvedValue({
        status: 'pending',
        reason: DAYTONA_SNAPSHOT_NOT_STARTED_REASON,
        metadata: null,
      }),
      build,
    });

    await progressSandboxEnvironmentVersion({
      sandboxEnvironmentStore,
      sandboxProviderStore,
      environment_version_id: 'ver-1',
      logger,
    });

    expect(build).toHaveBeenCalledTimes(1);
    expect(envStore.markVersionReady).toHaveBeenCalled();
  });

  it('marks failed when build status is failed', async () => {
    const { sandboxEnvironmentStore, sandboxProviderStore, envStore } = makeStores();
    mockProvider({
      getBuildStatus: jest.fn().mockResolvedValue({
        status: 'failed',
        reason: 'pip blew up',
        metadata: null,
      }),
      build: jest.fn(),
    });

    await progressSandboxEnvironmentVersion({
      sandboxEnvironmentStore,
      sandboxProviderStore,
      environment_version_id: 'ver-1',
      logger,
    });

    expect(envStore.markVersionFailed).toHaveBeenCalledWith({
      environment_version_id: 'ver-1',
      status_reason: 'pip blew up',
    });
  });

  describe('superseded snapshot cleanup', () => {
    const READY = { status: 'ready', reason: null, metadata: null };

    function activeVersion({ id, external_ref }: { id: string; external_ref: string }) {
      return { environment: { id: 'env-1' }, version: { id, external_ref } };
    }

    function rebuild({
      previous,
      activated,
    }: {
      previous: ReturnType<typeof activeVersion> | undefined;
      activated: ReturnType<typeof activeVersion> | undefined;
    }) {
      const stores = makeStores({ pending: { ...PENDING, id: 'ver-2', version: 2, external_ref: 'trueforge-new' } });
      stores.envStore.getActiveEnvironment.mockResolvedValue(previous);
      stores.envStore.markVersionReady.mockResolvedValue(activated);
      const deleteSnapshot = jest.fn().mockResolvedValue(undefined);
      mockProvider({ getBuildStatus: jest.fn().mockResolvedValue(READY), build: jest.fn(), deleteSnapshot });
      const run = () =>
        progressSandboxEnvironmentVersion({
          sandboxEnvironmentStore: stores.sandboxEnvironmentStore,
          sandboxProviderStore: stores.sandboxProviderStore,
          environment_version_id: 'ver-2',
          logger,
        });
      return { ...stores, deleteSnapshot, run };
    }

    it('keeps the snapshot it replaced for turns that resolved it, and deletes older ones', async () => {
      const { run, deleteSnapshot, envStore } = rebuild({
        previous: activeVersion({ id: 'ver-1', external_ref: 'trueforge-old' }),
        activated: activeVersion({ id: 'ver-2', external_ref: 'trueforge-new' }),
      });
      envStore.listVersionExternalRefs.mockResolvedValue(['trueforge-oldest', 'trueforge-old', 'trueforge-new']);

      await run();

      expect(envStore.listVersionExternalRefs).toHaveBeenCalledWith({ environment_id: 'env-1' });
      expect(envStore.listExternalRefsInUse).toHaveBeenCalledWith({ external_refs: ['trueforge-oldest'] });
      expect(deleteSnapshot).toHaveBeenCalledTimes(1);
      expect(deleteSnapshot).toHaveBeenCalledWith({ snapshotRef: 'trueforge-oldest' });
      expect(deleteSnapshot.mock.invocationCallOrder[0]).toBeGreaterThan(
        envStore.markVersionReady.mock.invocationCallOrder[0] ?? Infinity,
      );
    });

    it('keeps an older snapshot that another active environment still uses', async () => {
      const { run, deleteSnapshot, envStore } = rebuild({
        previous: activeVersion({ id: 'ver-1', external_ref: 'trueforge-old' }),
        activated: activeVersion({ id: 'ver-2', external_ref: 'trueforge-new' }),
      });
      envStore.listVersionExternalRefs.mockResolvedValue(['trueforge-oldest', 'trueforge-old', 'trueforge-new']);
      envStore.listExternalRefsInUse.mockResolvedValue(['trueforge-oldest']);

      await run();

      expect(deleteSnapshot).not.toHaveBeenCalled();
    });

    it('deletes nothing for the first version of an environment', async () => {
      const first = activeVersion({ id: 'ver-2', external_ref: 'trueforge-new' });
      const { run, deleteSnapshot, envStore } = rebuild({ previous: first, activated: first });
      envStore.listVersionExternalRefs.mockResolvedValue(['trueforge-new']);

      await run();

      expect(deleteSnapshot).not.toHaveBeenCalled();
    });

    it('deletes nothing when a newer version is already active', async () => {
      const { run, deleteSnapshot, envStore } = rebuild({
        previous: activeVersion({ id: 'ver-3', external_ref: 'trueforge-newer' }),
        activated: activeVersion({ id: 'ver-3', external_ref: 'trueforge-newer' }),
      });
      envStore.listVersionExternalRefs.mockResolvedValue(['trueforge-oldest', 'trueforge-new', 'trueforge-newer']);

      await run();

      expect(deleteSnapshot).not.toHaveBeenCalled();
    });

    it('only logs a snapshot delete failure and leaves the version ready', async () => {
      const { run, deleteSnapshot, envStore } = rebuild({
        previous: activeVersion({ id: 'ver-1', external_ref: 'trueforge-old' }),
        activated: activeVersion({ id: 'ver-2', external_ref: 'trueforge-new' }),
      });
      envStore.listVersionExternalRefs.mockResolvedValue(['trueforge-oldest', 'trueforge-old', 'trueforge-new']);
      deleteSnapshot.mockRejectedValue(Object.assign(new Error('Access denied'), { statusCode: 403 }));
      const warn = jest.spyOn(logger, 'warn');

      await expect(run()).resolves.toBeUndefined();

      expect(envStore.markVersionFailed).not.toHaveBeenCalled();
      expect(warn).toHaveBeenCalledWith(
        'Sandbox environment snapshot delete failed',
        expect.objectContaining({ snapshot_ref: 'trueforge-oldest' }),
      );
    });
  });

  describe('pending version of a deleted environment', () => {
    const NOT_FOUND = { status: 'pending', reason: DAYTONA_SNAPSHOT_NOT_STARTED_REASON };
    const JUST_NOW = () => new Date().toISOString();
    const LONG_AGO = '2026-01-01T00:00:00.000Z';

    function deletedEnvironment({
      status,
      deleted_at,
    }: {
      status: { status: string; reason: string | null };
      deleted_at: string;
    }) {
      const stores = makeStores({ pending: { ...PENDING, environment_deleted_at: deleted_at } });
      const build = jest.fn();
      const deleteSnapshot = jest.fn().mockResolvedValue(undefined);
      mockProvider({
        getBuildStatus: jest.fn().mockResolvedValue({ ...status, metadata: null }),
        build,
        deleteSnapshot,
      });
      const run = () =>
        progressSandboxEnvironmentVersion({
          sandboxEnvironmentStore: stores.sandboxEnvironmentStore,
          sandboxProviderStore: stores.sandboxProviderStore,
          environment_version_id: 'ver-1',
          logger,
        });
      return { ...stores, build, deleteSnapshot, run };
    }

    it.each([
      ['still building', { status: 'pending', reason: 'Sandbox image build in progress (building).' }],
      ['inactive', { status: 'pending', reason: 'Sandbox image build in progress (inactive).' }],
      ['ready', { status: 'ready', reason: null }],
      ['failed', { status: 'failed', reason: 'pip blew up' }],
    ])('deletes a snapshot that exists (%s) and keeps the version queued', async (_label, status) => {
      const { run, build, deleteSnapshot, envStore } = deletedEnvironment({ status, deleted_at: JUST_NOW() });

      await run();

      expect(build).not.toHaveBeenCalled();
      expect(envStore.markVersionReady).not.toHaveBeenCalled();
      expect(deleteSnapshot).toHaveBeenCalledWith({ snapshotRef: 'trueforge-abc' });
      expect(envStore.markVersionFailed).not.toHaveBeenCalled();
    });

    // Only an answer that retrying cannot change ends the cleanup: no time limit cuts off a long build.
    it('keeps retrying a delete that fails for a transient reason, however long ago the delete was', async () => {
      const { run, deleteSnapshot, envStore } = deletedEnvironment({
        status: { status: 'ready', reason: null },
        deleted_at: LONG_AGO,
      });
      deleteSnapshot.mockRejectedValue(new DaytonaError('Bad gateway', 502));
      const warn = jest.spyOn(logger, 'warn');

      await run();

      expect(warn).toHaveBeenCalledWith(
        'Sandbox environment snapshot delete failed',
        expect.objectContaining({ snapshot_ref: 'trueforge-abc' }),
      );
      expect(envStore.markVersionFailed).not.toHaveBeenCalled();
    });

    it('keeps waiting on a build that is still running, however long ago the delete was', async () => {
      const { run, envStore } = deletedEnvironment({
        status: { status: 'pending', reason: 'Sandbox image build in progress (building).' },
        deleted_at: LONG_AGO,
      });

      await run();

      expect(envStore.markVersionFailed).not.toHaveBeenCalled();
    });

    it.each([
      ['rejects the API key', 401],
      ['denies the delete', 403],
    ])('gives up at once when Daytona %s', async (_label, statusCode) => {
      const { run, deleteSnapshot, envStore } = deletedEnvironment({
        status: { status: 'ready', reason: null },
        deleted_at: JUST_NOW(),
      });
      deleteSnapshot.mockRejectedValue(new DaytonaError('Denied', statusCode));
      const warn = jest.spyOn(logger, 'warn');

      await run();

      expect(warn).toHaveBeenCalledWith(
        'Sandbox environment snapshot cleanup gave up',
        expect.objectContaining({ snapshot_ref: 'trueforge-abc' }),
      );
      expect(envStore.markVersionFailed).toHaveBeenCalledWith({
        environment_version_id: 'ver-1',
        status_reason: 'Sandbox environment deleted',
      });
    });

    it('gives up at once when Daytona rejects the status read for good', async () => {
      const { run, envStore } = deletedEnvironment({ status: NOT_FOUND, deleted_at: JUST_NOW() });
      mockProvider({
        getBuildStatus: jest.fn().mockRejectedValue(new DaytonaError('Unauthorized', 401)),
        build: jest.fn(),
        deleteSnapshot: jest.fn(),
      });

      await run();

      expect(envStore.markVersionFailed).toHaveBeenCalledWith({
        environment_version_id: 'ver-1',
        status_reason: 'Sandbox environment deleted',
      });
    });

    it('retries a status read that fails for a transient reason', async () => {
      const { run, envStore } = deletedEnvironment({ status: NOT_FOUND, deleted_at: LONG_AGO });
      mockProvider({
        getBuildStatus: jest.fn().mockRejectedValue(new DaytonaError('Bad gateway', 502)),
        build: jest.fn(),
        deleteSnapshot: jest.fn(),
      });

      await expect(run()).rejects.toThrow('Bad gateway');

      expect(envStore.markVersionFailed).not.toHaveBeenCalled();
    });

    // A registration whose call timed out can still land after the delete.
    it('keeps a missing snapshot queued for a while after the delete, and never builds it', async () => {
      const { run, build, envStore } = deletedEnvironment({ status: NOT_FOUND, deleted_at: JUST_NOW() });

      await run();

      expect(build).not.toHaveBeenCalled();
      expect(envStore.markVersionFailed).not.toHaveBeenCalled();
    });

    it('takes the version out of the queue once the snapshot stayed gone long enough', async () => {
      const { run, build, envStore } = deletedEnvironment({ status: NOT_FOUND, deleted_at: LONG_AGO });

      await run();

      expect(build).not.toHaveBeenCalled();
      expect(envStore.markVersionFailed).toHaveBeenCalledWith({
        environment_version_id: 'ver-1',
        status_reason: 'Sandbox environment deleted',
      });
    });

    it('takes the version out of the queue when an active environment uses the same snapshot', async () => {
      const { run, deleteSnapshot, envStore } = deletedEnvironment({
        status: { status: 'ready', reason: null },
        deleted_at: JUST_NOW(),
      });
      envStore.listExternalRefsInUse.mockResolvedValue(['trueforge-abc']);

      await run();

      expect(deleteSnapshot).not.toHaveBeenCalled();
      expect(envStore.markVersionFailed).toHaveBeenCalledWith({
        environment_version_id: 'ver-1',
        status_reason: 'Sandbox environment deleted',
      });
    });
  });
});
