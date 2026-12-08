import { formatSandboxId } from '@truefoundry/trueforge-core/core';
import {
  deleteSessionSandboxes,
  listSandboxIdsToDelete,
  type SandboxDeleter,
} from '../../../src/sandbox/sessionSandboxCleanup';

const E2B_A = formatSandboxId({ providerType: 'e2b', rawId: 'sbx-a' });
const E2B_B = formatSandboxId({ providerType: 'e2b', rawId: 'sbx-b' });
const DAYTONA = formatSandboxId({ providerType: 'daytona', rawId: 'acme.123' });

describe('listSandboxIdsToDelete', () => {
  const sessionStore = { listSessionSandboxIds: jest.fn().mockResolvedValue([E2B_A, E2B_B]) };

  beforeEach(() => {
    sessionStore.listSessionSandboxIds.mockClear();
  });

  it('reads the session ids, scoped to the tenant, when the provider can delete', async () => {
    const provider: SandboxDeleter = { type: 'e2b', deleteSandbox: jest.fn() };

    await expect(
      listSandboxIdsToDelete({ sessionStore, provider, tenant_id: 'acme', session_id: 's1' }),
    ).resolves.toEqual([E2B_A, E2B_B]);
    expect(sessionStore.listSessionSandboxIds).toHaveBeenCalledWith({ tenant_id: 'acme', session_id: 's1' });
  });

  it('skips the read for providers that expire their own sandboxes', async () => {
    await expect(
      listSandboxIdsToDelete({
        sessionStore,
        provider: { type: 'daytona' },
        tenant_id: 'acme',
        session_id: 's1',
      }),
    ).resolves.toEqual([]);
    await expect(
      listSandboxIdsToDelete({ sessionStore, provider: undefined, tenant_id: 'acme', session_id: 's1' }),
    ).resolves.toEqual([]);
    expect(sessionStore.listSessionSandboxIds).not.toHaveBeenCalled();
  });
});

describe('deleteSessionSandboxes', () => {
  const logger = { warn: jest.fn() };

  beforeEach(() => {
    logger.warn.mockReset();
  });

  it('deletes only sandboxes made by the current provider, by raw id', async () => {
    const deleteSandbox = jest.fn().mockResolvedValue(undefined);
    const provider: SandboxDeleter = { type: 'e2b', deleteSandbox };

    await deleteSessionSandboxes({
      sandboxIds: [E2B_A, E2B_B, DAYTONA, 'legacy-id'],
      provider,
      logger,
    });

    expect(deleteSandbox.mock.calls).toEqual([['sbx-a'], ['sbx-b']]);
  });

  it('logs and continues when one deletion fails', async () => {
    const deleteSandbox = jest.fn().mockRejectedValueOnce(new Error('boom')).mockResolvedValue(undefined);

    await deleteSessionSandboxes({
      sandboxIds: [E2B_A, E2B_B],
      provider: { type: 'e2b', deleteSandbox },
      logger,
    });

    expect(deleteSandbox).toHaveBeenCalledTimes(2);
    expect(logger.warn).toHaveBeenCalledWith(
      'Failed to delete a sandbox of a deleted session',
      expect.objectContaining({ sandbox_id: E2B_A }),
    );
  });

  it('limits how many sandboxes are deleted at once across sessions', async () => {
    let inFlight = 0;
    let peak = 0;
    const deleteSandbox = jest.fn().mockImplementation(async () => {
      inFlight++;
      peak = Math.max(peak, inFlight);
      await new Promise(resolve => setTimeout(resolve, 5));
      inFlight--;
    });
    const provider: SandboxDeleter = { type: 'e2b', deleteSandbox };
    const ids = (prefix: string) =>
      Array.from({ length: 8 }, (_, index) =>
        formatSandboxId({ providerType: 'e2b', rawId: `${prefix}-${String(index)}` }),
      );

    await Promise.all([
      deleteSessionSandboxes({ sandboxIds: ids('a'), provider, logger }),
      deleteSessionSandboxes({ sandboxIds: ids('b'), provider, logger }),
    ]);

    expect(deleteSandbox).toHaveBeenCalledTimes(16);
    expect(peak).toBe(5);
  });

  it('does nothing for providers that expire their own sandboxes', async () => {
    await expect(
      deleteSessionSandboxes({ sandboxIds: [DAYTONA], provider: { type: 'daytona' }, logger }),
    ).resolves.toBeUndefined();
    await expect(deleteSessionSandboxes({ sandboxIds: [E2B_A], provider: undefined, logger })).resolves.toBeUndefined();
    expect(logger.warn).not.toHaveBeenCalled();
  });
});
