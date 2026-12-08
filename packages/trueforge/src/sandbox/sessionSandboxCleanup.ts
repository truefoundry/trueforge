import { extractErrorLogFields, parseSandboxId } from '@truefoundry/trueforge-core/core';
import type { Logger } from 'winston';

const TURN_PAGE_SIZE = 100;

/** A provider that can delete a sandbox on request; others expire their sandboxes themselves. */
export interface SandboxDeleter {
  type: string;
  deleteSandbox?: (sandboxId: string) => Promise<void>;
}

/** The two session-store reads the cleanup needs. */
export interface SessionTurnReader {
  listTurns(input: {
    session_id: string;
    limit: number;
    page_token: string | undefined;
  }): Promise<{ data: { turn_id: string }[]; pagination: { next_page_token?: string | undefined } }>;
  getTurn(input: {
    session_id: string;
    turn_id: string;
  }): Promise<{ snapshot: { sandbox_info: { sandbox_id: string } | null } } | undefined>;
}

/**
 * Distinct sandbox ids used by a session's turns. Carried turns and branches repeat one id,
 * while a new root turn starts another, so a session can own several sandboxes.
 */
export async function listSessionSandboxIds({
  sessionStore,
  session_id,
}: {
  sessionStore: SessionTurnReader;
  session_id: string;
}): Promise<string[]> {
  const ids = new Set<string>();
  let page_token: string | undefined;
  do {
    const page = await sessionStore.listTurns({ session_id, limit: TURN_PAGE_SIZE, page_token });
    for (const row of page.data) {
      const turn = await sessionStore.getTurn({ session_id, turn_id: row.turn_id });
      const sandboxId = turn?.snapshot.sandbox_info?.sandbox_id;
      if (sandboxId !== undefined) {
        ids.add(sandboxId);
      }
    }
    page_token = page.pagination.next_page_token;
  } while (page_token !== undefined);
  return [...ids];
}

/**
 * Best effort: a provider failure is logged and never blocks deleting the session. Sandboxes
 * made by another provider than the current one are skipped, since this client cannot reach them.
 */
export async function deleteSessionSandboxes({
  sandboxIds,
  provider,
  logger,
}: {
  sandboxIds: string[];
  provider: SandboxDeleter | undefined;
  logger: Pick<Logger, 'warn'>;
}): Promise<void> {
  const deleteSandbox = provider?.deleteSandbox?.bind(provider);
  if (provider === undefined || deleteSandbox === undefined) {
    return;
  }
  await Promise.all(
    sandboxIds.map(async sandboxId => {
      const parsed = parseSandboxId(sandboxId);
      if (parsed.kind !== 'v1' || parsed.parts.providerType !== provider.type) {
        return;
      }
      try {
        await deleteSandbox(parsed.parts.rawId);
      } catch (error) {
        logger.warn('Failed to delete a sandbox of a deleted session', {
          ...extractErrorLogFields(error),
          sandbox_id: sandboxId,
        });
      }
    }),
  );
}
