'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import type { AgentSpec } from '../server/types.js';
import { mergeAgentSpec, type AgentSpecUpdate } from './agentSpec.js';
import type { DraftSessionBridge } from './draftSessionBridge.js';

const SPEC_SYNC_DEBOUNCE_MS = 400;

export interface UseDraftAgentSpecOptions {
  draftSessionId: string | undefined;
  draftBridge: DraftSessionBridge | null;
  defaultAgentSpec: AgentSpec;
  onAgentSpecChange?: ((spec: AgentSpec) => void) | undefined;
  onError?: ((error: unknown) => void) | undefined;
}

export interface UseDraftAgentSpecResult {
  agentSpec: AgentSpec | null;
  draftSessionId: string | undefined;
  isSpecLoading: boolean;
  isSpecSyncing: boolean;
  specError: unknown;
  /** True when loading the stored spec for the current draft failed; the in-memory spec is then only the seed. */
  specLoadFailed: boolean;
  updateAgentSpec: (update: AgentSpecUpdate) => void;
  flushAgentSpec: () => Promise<void>;
  adoptAgentSpec: (request: { agentSpec: AgentSpec; updatedAt?: string }) => void;
  /** Re-read the stored spec after the backend changed it (e.g. the agent edited its own session). */
  reloadAgentSpec: () => Promise<void>;
  takeTurnHeaderTimestamp: () => Promise<string | undefined>;
}

export function useDraftAgentSpec({
  draftSessionId,
  draftBridge,
  defaultAgentSpec,
  onAgentSpecChange,
  onError,
}: UseDraftAgentSpecOptions): UseDraftAgentSpecResult {
  const enabled = draftBridge != null;
  const [agentSpec, setAgentSpec] = useState<AgentSpec>(defaultAgentSpec);
  const [isSpecLoading, setIsSpecLoading] = useState(false);
  const [isSpecSyncing, setIsSpecSyncing] = useState(false);
  const [specError, setSpecError] = useState<unknown>(null);
  const [specLoadFailed, setSpecLoadFailed] = useState(false);

  const agentSpecRef = useRef(agentSpec);
  agentSpecRef.current = agentSpec;

  const syncTimeoutRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const syncGenerationRef = useRef(0);
  const loadedDraftIdRef = useRef<string | undefined>(undefined);
  const lastUpdatedAtRef = useRef<string | undefined>(undefined);
  const pendingFlushRef = useRef<(() => Promise<void>) | undefined>(undefined);
  const inFlightFlushRef = useRef<Promise<void> | undefined>(undefined);
  const activeDraftIdRef = useRef(draftSessionId);

  // Invalidate sync state from the previous draft so a stale pending flush or
  // stored updatedAt can't update the wrong draft or leak into the next
  // turn's header. Bumping the generation makes any in-flight sync a no-op.
  useEffect(() => {
    const previousDraftId = activeDraftIdRef.current;
    if (previousDraftId === draftSessionId) {
      return;
    }
    activeDraftIdRef.current = draftSessionId;
    syncGenerationRef.current++;
    if (syncTimeoutRef.current != null) {
      clearTimeout(syncTimeoutRef.current);
      syncTimeoutRef.current = undefined;
    }
    pendingFlushRef.current = undefined;
    inFlightFlushRef.current = undefined;
    lastUpdatedAtRef.current = undefined;
    setIsSpecSyncing(false);
    setSpecLoadFailed(false);
  }, [draftSessionId]);

  useEffect(() => {
    if (draftBridge == null) {
      return;
    }
    if (draftSessionId == null) {
      loadedDraftIdRef.current = undefined;
      setAgentSpec(defaultAgentSpec);
      setSpecError(null);
      setSpecLoadFailed(false);
      setIsSpecLoading(false);
      return;
    }

    if (loadedDraftIdRef.current === draftSessionId) {
      return;
    }

    const abortController = new AbortController();
    setIsSpecLoading(true);
    void (async () => {
      try {
        const loaded = await draftBridge.getDraftAgentSpec(draftSessionId);
        if (abortController.signal.aborted) {
          return;
        }
        loadedDraftIdRef.current = draftSessionId;

        // Adopt the stored session spec; drop any New Chat seed that raced in during load.
        if (syncTimeoutRef.current != null) {
          clearTimeout(syncTimeoutRef.current);
          syncTimeoutRef.current = undefined;
        }
        syncGenerationRef.current++;
        pendingFlushRef.current = undefined;
        inFlightFlushRef.current = undefined;
        setIsSpecSyncing(false);

        // If session has no custom draft spec (e.g. non-draft or immutable session),
        // keep the default draft spec rather than failing.
        setAgentSpec(loaded ?? defaultAgentSpec);
        setSpecError(null);
        setSpecLoadFailed(false);
        setIsSpecLoading(false);
      } catch (error) {
        if (!abortController.signal.aborted) {
          onError?.(error);
          setSpecError(error);
          setSpecLoadFailed(true);
          setIsSpecLoading(false);
        }
      }
    })();

    return () => {
      abortController.abort();
      // The cancelled load can no longer clear the flag itself. Releasing it
      // here keeps it from sticking when the next run early-returns on an
      // already-loaded draft; a run that starts a fresh load re-raises it in
      // the same commit.
      setIsSpecLoading(false);
    };
  }, [defaultAgentSpec, draftBridge, draftSessionId, enabled, onError]);

  const flushSpecSync = useCallback(
    async (draftId: string, spec: AgentSpec, generation: number) => {
      if (draftBridge == null) {
        return;
      }
      setIsSpecSyncing(true);
      try {
        const updatedAt = await draftBridge.syncAgentSpec(draftId, spec);
        if (generation !== syncGenerationRef.current) {
          return;
        }
        lastUpdatedAtRef.current = updatedAt || new Date().toISOString();
        setSpecError(null);
        onAgentSpecChange?.(spec);
      } catch (error) {
        if (generation === syncGenerationRef.current) {
          setSpecError(error);
          onError?.(error);
        }
      } finally {
        if (generation === syncGenerationRef.current) {
          setIsSpecSyncing(false);
        }
      }
    },
    [draftBridge, onAgentSpecChange, onError],
  );

  const scheduleSpecSync = useCallback(
    (draftId: string, spec: AgentSpec) => {
      if (syncTimeoutRef.current != null) {
        clearTimeout(syncTimeoutRef.current);
      }
      const generation = ++syncGenerationRef.current;
      const flush = () => {
        pendingFlushRef.current = undefined;
        syncTimeoutRef.current = undefined;
        const promise = flushSpecSync(draftId, spec, generation).finally(() => {
          if (inFlightFlushRef.current === promise) {
            inFlightFlushRef.current = undefined;
          }
        });
        inFlightFlushRef.current = promise;
        return promise;
      };
      pendingFlushRef.current = flush;
      syncTimeoutRef.current = setTimeout(() => {
        void flush();
      }, SPEC_SYNC_DEBOUNCE_MS);
    },
    [flushSpecSync],
  );

  const flushPendingSpecSyncNow = useCallback(async () => {
    if (syncTimeoutRef.current != null) {
      clearTimeout(syncTimeoutRef.current);
      syncTimeoutRef.current = undefined;
    }
    const pending = pendingFlushRef.current;
    if (pending != null) {
      pendingFlushRef.current = undefined;
      await pending();
      return;
    }
    if (inFlightFlushRef.current != null) {
      await inFlightFlushRef.current;
    }
  }, []);

  const adoptAgentSpec = useCallback(
    ({ agentSpec: persistedSpec, updatedAt }: { agentSpec: AgentSpec; updatedAt?: string }) => {
      if (syncTimeoutRef.current != null) {
        clearTimeout(syncTimeoutRef.current);
        syncTimeoutRef.current = undefined;
      }
      syncGenerationRef.current++;
      pendingFlushRef.current = undefined;
      inFlightFlushRef.current = undefined;
      // Keep the last successful sync timestamp when the caller omits
      // updatedAt (e.g. a save that did not return sessionUpdatedAt).
      if (updatedAt !== undefined) {
        lastUpdatedAtRef.current = updatedAt;
      }
      agentSpecRef.current = persistedSpec;
      setAgentSpec(persistedSpec);
      setSpecError(null);
      setSpecLoadFailed(false);
      setIsSpecSyncing(false);
    },
    [],
  );

  const reloadAgentSpec = useCallback(async () => {
    if (draftBridge == null || draftSessionId == null) {
      return;
    }
    try {
      const loaded = await draftBridge.getDraftAgentSpec(draftSessionId);
      if (loaded == null || activeDraftIdRef.current !== draftSessionId) {
        return;
      }
      adoptAgentSpec({ agentSpec: loaded });
    } catch (error) {
      onError?.(error);
    }
  }, [adoptAgentSpec, draftBridge, draftSessionId, onError]);

  const takeTurnHeaderTimestamp = useCallback(async () => {
    await flushPendingSpecSyncNow();
    const updatedAt = lastUpdatedAtRef.current;
    lastUpdatedAtRef.current = undefined;
    return updatedAt;
  }, [flushPendingSpecSyncNow]);

  useEffect(
    () => () => {
      if (syncTimeoutRef.current != null) {
        clearTimeout(syncTimeoutRef.current);
      }
    },
    [],
  );

  const updateAgentSpec = useCallback(
    (update: AgentSpecUpdate) => {
      if (draftBridge == null) {
        return;
      }
      const next = mergeAgentSpec(agentSpecRef.current, update);
      // Several effects can patch the spec in one flush; each must build on the last, not the rendered spec.
      agentSpecRef.current = next;
      setAgentSpec(next);
      // Wait until the session's stored spec is loaded. Syncing earlier overwrites
      // a resumed session with the in-memory New Chat seed.
      if (draftSessionId != null && loadedDraftIdRef.current === draftSessionId) {
        scheduleSpecSync(draftSessionId, next);
      }
    },
    [draftBridge, draftSessionId, enabled, scheduleSpecSync],
  );

  return useMemo(
    () => ({
      agentSpec: enabled ? agentSpec : null,
      draftSessionId: enabled ? draftSessionId : undefined,
      isSpecLoading: enabled ? isSpecLoading : false,
      isSpecSyncing: enabled ? isSpecSyncing : false,
      specError: enabled ? specError : null,
      specLoadFailed: enabled ? specLoadFailed : false,
      updateAgentSpec,
      flushAgentSpec: flushPendingSpecSyncNow,
      adoptAgentSpec,
      reloadAgentSpec,
      takeTurnHeaderTimestamp,
    }),
    [
      agentSpec,
      draftSessionId,
      enabled,
      isSpecLoading,
      isSpecSyncing,
      specError,
      specLoadFailed,
      flushPendingSpecSyncNow,
      adoptAgentSpec,
      reloadAgentSpec,
      takeTurnHeaderTimestamp,
      updateAgentSpec,
    ],
  );
}
