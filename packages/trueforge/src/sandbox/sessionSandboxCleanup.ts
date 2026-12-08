import { extractErrorLogFields, parseSandboxId } from '@truefoundry/trueforge-core/core';
import type { Logger } from 'winston';

/** A provider that can delete a sandbox on request; others expire their sandboxes themselves. */
export interface SandboxDeleter {
  type: string;
  deleteSandbox?: (sandboxId: string) => Promise<void>;
}

/** The one session-store read the cleanup needs. */
export interface SessionSandboxLister {
  listSessionSandboxIds(input: { tenant_id: string; session_id: string }): Promise<string[]>;
}

/**
 * Sandbox ids to delete with a session: carried turns and branches repeat one id while a new root
 * turn starts another, so a session can own several. Providers that expire their own sandboxes need no read.
 */
export function listSandboxIdsToDelete({
  sessionStore,
  provider,
  tenant_id,
  session_id,
}: {
  sessionStore: SessionSandboxLister;
  provider: SandboxDeleter | undefined;
  tenant_id: string;
  session_id: string;
}): Promise<string[]> {
  if (provider?.deleteSandbox === undefined) {
    return Promise.resolve([]);
  }
  return sessionStore.listSessionSandboxIds({ tenant_id, session_id });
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
