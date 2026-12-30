'use client';

import { useAuiState } from '@assistant-ui/react';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';

import { findApprovalLocation, type ApprovalLocation } from '../utils/findApprovalAncestors.js';

const FLASH_MS = 2000;
const MOUNT_RETRY_MS = 50;
const MOUNT_RETRY_MAX = 12;

type ApprovalFocusApi = {
  registerTarget: (approvalId: string, getElement: () => HTMLElement | null) => () => void;
  registerExpand: (toolCallId: string, expand: () => void) => () => void;
  /** A windowed row list registers this so off-screen or collapsed approval rows can be mounted before focusing. */
  registerScrollToApproval: (scrollToApproval: (location: ApprovalLocation) => void) => () => void;
  focus: (approvalId: string) => void;
  flashingApprovalId: string | null;
};

const ApprovalFocusContext = createContext<ApprovalFocusApi | null>(null);

export function ApprovalFocusProvider({ children }: { children: ReactNode }) {
  const targetsRef = useRef(new Map<string, () => HTMLElement | null>());
  const expandsRef = useRef(new Map<string, () => void>());
  const scrollToApprovalRef = useRef<((location: ApprovalLocation) => void) | null>(null);
  const flashTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const retryTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const [flashingApprovalId, setFlashingApprovalId] = useState<string | null>(null);

  const messages = useAuiState(s => s.thread.messages);

  const registerTarget = useCallback((approvalId: string, getElement: () => HTMLElement | null) => {
    targetsRef.current.set(approvalId, getElement);
    return () => {
      if (targetsRef.current.get(approvalId) === getElement) {
        targetsRef.current.delete(approvalId);
      }
    };
  }, []);

  const registerExpand = useCallback((toolCallId: string, expand: () => void) => {
    expandsRef.current.set(toolCallId, expand);
    return () => {
      if (expandsRef.current.get(toolCallId) === expand) {
        expandsRef.current.delete(toolCallId);
      }
    };
  }, []);

  const registerScrollToApproval = useCallback((scrollToApproval: (location: ApprovalLocation) => void) => {
    scrollToApprovalRef.current = scrollToApproval;
    return () => {
      if (scrollToApprovalRef.current === scrollToApproval) {
        scrollToApprovalRef.current = null;
      }
    };
  }, []);

  const startFlash = useCallback((approvalId: string) => {
    if (flashTimerRef.current != null) clearTimeout(flashTimerRef.current);
    setFlashingApprovalId(approvalId);
    flashTimerRef.current = setTimeout(() => {
      setFlashingApprovalId(prev => (prev === approvalId ? null : prev));
    }, FLASH_MS);
  }, []);

  useEffect(
    () => () => {
      if (flashTimerRef.current != null) clearTimeout(flashTimerRef.current);
      if (retryTimerRef.current != null) clearInterval(retryTimerRef.current);
    },
    [],
  );

  const focus = useCallback(
    (approvalId: string) => {
      const location = findApprovalLocation(messages, approvalId);
      const ancestors = location?.subAgentAncestors ?? [];
      let requestedScroll = false;

      if (retryTimerRef.current != null) {
        clearInterval(retryTimerRef.current);
        retryTimerRef.current = null;
      }

      const tryScroll = (): boolean => {
        for (const ancestorId of ancestors) {
          expandsRef.current.get(ancestorId)?.();
        }

        const el = targetsRef.current.get(approvalId)?.() ?? null;
        if (el == null) {
          // When the owning row is collapsed or outside the virtual window it is not in the DOM,
          // so reveal/scroll it into view once and let the retry loop find the target after it mounts.
          if (!requestedScroll && location != null) {
            requestedScroll = true;
            scrollToApprovalRef.current?.(location);
          }
          return false;
        }
        el.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
        startFlash(approvalId);
        return true;
      };

      if (tryScroll()) return;

      let attempts = 0;
      retryTimerRef.current = setInterval(() => {
        attempts += 1;
        if (tryScroll() || attempts >= MOUNT_RETRY_MAX) {
          if (retryTimerRef.current != null) {
            clearInterval(retryTimerRef.current);
            retryTimerRef.current = null;
          }
        }
      }, MOUNT_RETRY_MS);
    },
    [messages, startFlash],
  );

  const api = useMemo<ApprovalFocusApi>(
    () => ({
      registerTarget,
      registerExpand,
      registerScrollToApproval,
      focus,
      flashingApprovalId,
    }),
    [registerTarget, registerExpand, registerScrollToApproval, focus, flashingApprovalId],
  );

  return <ApprovalFocusContext.Provider value={api}>{children}</ApprovalFocusContext.Provider>;
}

export function useApprovalFocus(): ApprovalFocusApi {
  const api = useContext(ApprovalFocusContext);
  if (api == null) {
    throw new Error('useApprovalFocus requires ApprovalFocusProvider');
  }
  return api;
}

export function useOptionalApprovalFocus(): ApprovalFocusApi | null {
  return useContext(ApprovalFocusContext);
}

export function useRegisterApprovalTarget<T extends HTMLElement>(
  approvalId: string | undefined,
  elementRef: RefObject<T | null>,
): void {
  const api = useOptionalApprovalFocus();

  useEffect(() => {
    if (api == null || approvalId == null || approvalId === '') return;
    return api.registerTarget(approvalId, () => elementRef.current);
  }, [api, approvalId, elementRef]);
}

export function useRegisterApprovalExpand(toolCallId: string, expand: () => void): void {
  const api = useOptionalApprovalFocus();

  useEffect(() => {
    if (api == null || toolCallId === '') return;
    return api.registerExpand(toolCallId, expand);
  }, [api, expand, toolCallId]);
}
