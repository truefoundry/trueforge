import { formatSandboxId } from '@truefoundry/trueforge-core/core';
import {
  deleteSessionSandboxes,
  listSessionSandboxIds,
  type SandboxDeleter,
  type SessionTurnReader,
} from '../../../src/sandbox/sessionSandboxCleanup';

type TurnSandbox = { turn_id: string; sandbox_id: string | undefined };

/** Only the two turn reads the helper uses; pages hold one turn each to exercise pagination. */
function storeWithTurns(turns: TurnSandbox[]): SessionTurnReader {
  return {
    listTurns: ({ page_token }) => {
      const index = page_token === undefined ? 0 : Number(page_token);
      const row = turns[index];
      return Promise.resolve({
        data: row === undefined ? [] : [{ turn_id: row.turn_id }],
        pagination: { limit: 1, ...(index + 1 < turns.length ? { next_page_token: String(index + 1) } : {}) },
      });
    },
    getTurn: ({ turn_id }) => {
      const turn = turns.find(candidate => candidate.turn_id === turn_id);
      return Promise.resolve({
        snapshot: { sandbox_info: turn?.sandbox_id === undefined ? null : { sandbox_id: turn.sandbox_id } },
      });
    },
  };
}

const E2B_A = formatSandboxId({ providerType: 'e2b', rawId: 'sbx-a' });
const E2B_B = formatSandboxId({ providerType: 'e2b', rawId: 'sbx-b' });
const DAYTONA = formatSandboxId({ providerType: 'daytona', rawId: 'acme.123' });

describe('listSessionSandboxIds', () => {
  it('returns each distinct sandbox once across pages, ignoring turns without one', async () => {
    const sessionStore = storeWithTurns([
      { turn_id: 't1', sandbox_id: E2B_A },
      { turn_id: 't2', sandbox_id: E2B_A },
      { turn_id: 't3', sandbox_id: undefined },
      { turn_id: 't4', sandbox_id: E2B_B },
    ]);

    await expect(listSessionSandboxIds({ sessionStore, session_id: 's1' })).resolves.toEqual([E2B_A, E2B_B]);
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

  it('does nothing for providers that expire their own sandboxes', async () => {
    await expect(
      deleteSessionSandboxes({ sandboxIds: [DAYTONA], provider: { type: 'daytona' }, logger }),
    ).resolves.toBeUndefined();
    await expect(deleteSessionSandboxes({ sandboxIds: [E2B_A], provider: undefined, logger })).resolves.toBeUndefined();
    expect(logger.warn).not.toHaveBeenCalled();
  });
});
