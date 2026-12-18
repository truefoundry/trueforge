import type { Snapshot } from '@daytona/sdk';
import { Daytona, DaytonaError } from '@daytona/sdk';
import { DaytonaSandboxProvider } from '../../../src/core/sandbox/provider/DaytonaProvider';
import { makeSilentLogger } from '../harnessMocks';

const NOT_FOUND_STATUS = 404;
const FORBIDDEN_STATUS = 403;
const SNAPSHOT_REF = 'trueforge-2f401db4';

function makeProvider(): { provider: DaytonaSandboxProvider; client: Daytona } {
  // useDeprecatedPolling keeps the constructor from opening the event-stream WebSocket.
  const client = new Daytona({ apiKey: 'dtn-test', useDeprecatedPolling: true, requestTimeoutMs: 1000 });
  const provider = new DaytonaSandboxProvider({
    client,
    apiKey: 'dtn-test',
    apiUrl: 'https://daytona.test/api',
    tenantName: 'test-tenant',
    timeoutMs: 1000,
    autoStopIntervalInMinutes: 5,
    autoArchiveIntervalInMinutes: 60,
    autoDeleteIntervalInMinutes: 7200,
    fileMaxBytesForDownload: 1024,
    logger: makeSilentLogger(),
  });
  return { provider, client };
}

function snapshotNamed(name: string): Snapshot {
  const createdAt = new Date('2026-12-01T00:00:00.000Z');
  return {
    __brand: 'Snapshot',
    id: 'snap-1',
    general: false,
    name,
    state: 'active',
    size: null,
    entrypoint: null,
    cpu: 1,
    gpu: 0,
    mem: 1,
    disk: 3,
    errorReason: null,
    createdAt,
    updatedAt: createdAt,
    lastUsedAt: null,
    sourceSandboxId: null,
  };
}

afterEach(() => {
  jest.restoreAllMocks();
});

describe('DaytonaSandboxProvider.deleteSnapshot', () => {
  it('deletes the snapshot that carries the ref', async () => {
    const { provider, client } = makeProvider();
    const snapshot = snapshotNamed(SNAPSHOT_REF);
    const get = jest.spyOn(client.snapshot, 'get').mockResolvedValue(snapshot);
    const remove = jest.spyOn(client.snapshot, 'delete').mockResolvedValue(undefined);

    await provider.deleteSnapshot({ snapshotRef: SNAPSHOT_REF });

    expect(get).toHaveBeenCalledWith(SNAPSHOT_REF);
    expect(remove).toHaveBeenCalledWith(snapshot);
  });

  it('treats a missing snapshot as already deleted', async () => {
    const { provider, client } = makeProvider();
    jest.spyOn(client.snapshot, 'get').mockRejectedValue(new DaytonaError('not found', NOT_FOUND_STATUS));
    const remove = jest.spyOn(client.snapshot, 'delete');

    await expect(provider.deleteSnapshot({ snapshotRef: SNAPSHOT_REF })).resolves.toBeUndefined();
    expect(remove).not.toHaveBeenCalled();
  });

  it('treats a snapshot removed between lookup and delete as already deleted', async () => {
    const { provider, client } = makeProvider();
    jest.spyOn(client.snapshot, 'get').mockResolvedValue(snapshotNamed(SNAPSHOT_REF));
    jest.spyOn(client.snapshot, 'delete').mockRejectedValue(new DaytonaError('not found', NOT_FOUND_STATUS));

    await expect(provider.deleteSnapshot({ snapshotRef: SNAPSHOT_REF })).resolves.toBeUndefined();
  });

  it('rethrows other provider errors so the caller can log them', async () => {
    const { provider, client } = makeProvider();
    jest.spyOn(client.snapshot, 'get').mockResolvedValue(snapshotNamed(SNAPSHOT_REF));
    jest.spyOn(client.snapshot, 'delete').mockRejectedValue(new DaytonaError('Access denied', FORBIDDEN_STATUS));

    await expect(provider.deleteSnapshot({ snapshotRef: SNAPSHOT_REF })).rejects.toMatchObject({
      statusCode: FORBIDDEN_STATUS,
    });
  });
});
