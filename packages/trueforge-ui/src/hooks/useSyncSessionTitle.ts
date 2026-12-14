'use client';

import { useEffect, useRef } from 'react';

import { useAui, useAuiState } from '../assistant-ui.js';
import { useServerQueryClient } from '../server/queryClient.js';
import { useOptionalServer } from '../server/ServerContext.js';
import { fetchSessionDetail, invalidateSessionLists } from '../server/sessionQueries.js';

const TITLE_POLL_INTERVAL_MS = 3_000;
const TITLE_POLL_MAX_ATTEMPTS = 20;
// A history row this fresh most likely lost its title poll to a runtime remount.
const RECENT_UNTITLED_ROW_MS = 2 * 60_000;

function isBlankTitle(title: string | undefined | null): boolean {
  return title == null || title.trim() === '';
}

function delay(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function isRecent(lastMessageAt: Date | undefined): boolean {
  return lastMessageAt != null && Date.now() - lastMessageAt.getTime() < RECENT_UNTITLED_ROW_MS;
}

/**
 * The server writes the session title when the first turn is created, before the
 * model replies, but the sidebar row can still be blank. Two cases are polled until
 * the title lands:
 * - A row that began as this runtime's new chat: `generateTitle` fills it, even after
 *   the user opens another chat before the turn is accepted.
 * - A recent untitled history row: New Chat remounts the whole runtime, which drops the
 *   local row and its poll, and the re-listed session arrives with a blank title. Its
 *   thread has no live runtime for `generateTitle`, so the list is reloaded instead.
 */
export function useSyncSessionTitle(): void {
  const aui = useAui();
  const server = useOptionalServer();
  const queryClient = useServerQueryClient();
  const threadItems = useAuiState(s => s.threads.threadItems);
  const newThreadId = useAuiState(s => s.threads.newThreadId);
  const localItemIdsRef = useRef(new Set<string>());
  const trackedSessionIdsRef = useRef(new Set<string>());
  const unmountedRef = useRef(false);

  // Strict Mode runs mount cleanup once; the flag must flip back on the remount.
  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
    };
  }, []);

  useEffect(() => {
    // The unsent chat can go straight to "has a session id" in one render, so remember it up front.
    if (newThreadId != null) {
      localItemIdsRef.current.add(newThreadId);
    }
    for (const row of threadItems) {
      const { id: itemId, remoteId, status, title, lastMessageAt } = row;
      if (remoteId == null || status === 'new') {
        localItemIdsRef.current.add(itemId);
        continue;
      }
      // Rows with a title are done; one poll per session so it never restarts after succeeding or giving up.
      if (!isBlankTitle(title) || trackedSessionIdsRef.current.has(remoteId)) {
        continue;
      }
      const isLocal = localItemIdsRef.current.has(itemId);
      if (!isLocal && (server == null || !isRecent(lastMessageAt))) {
        continue;
      }
      trackedSessionIdsRef.current.add(remoteId);

      const item = aui.threads().item({ id: itemId });
      const sessionId = remoteId;

      const syncOnce = async (): Promise<boolean> => {
        // createSession can leave an untitled detail in the query cache; force a fresh
        // read so neither path acts on that snapshot.
        const session =
          server == null ? undefined : await fetchSessionDetail({ queryClient, server, sessionId, fresh: true });
        if (isLocal) {
          // The scope types `generateTitle` as void, but the runtime returns a promise.
          await Promise.resolve(item.generateTitle());
          if (isBlankTitle(item.getState().title)) {
            return false;
          }
          await invalidateSessionLists(queryClient);
          return true;
        }
        if (isBlankTitle(session?.title)) {
          return false;
        }
        await invalidateSessionLists(queryClient);
        await aui.threads().reload();
        return true;
      };

      const pollTitle = async () => {
        for (let attempt = 0; attempt < TITLE_POLL_MAX_ATTEMPTS; attempt += 1) {
          if (attempt > 0) {
            await delay(TITLE_POLL_INTERVAL_MS);
          }
          if (unmountedRef.current) {
            return;
          }
          try {
            if (await syncOnce()) {
              return;
            }
          } catch {
            // The row may not be initialized yet or the read may fail; the next tick retries.
          }
        }
      };
      void pollTitle();
    }
  }, [aui, newThreadId, queryClient, server, threadItems]);
}
