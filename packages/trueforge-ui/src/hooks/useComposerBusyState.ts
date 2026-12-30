'use client';

import { useThreadIsRunning } from '@assistant-ui/core/react';
import {
  createContext,
  createElement,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';

export type ComposerBusyState = {
  /** True while submitting or while the turn stream is active. */
  isBusy: boolean;
  isRunning: boolean;
  isSubmitting: boolean;
  send: (sendFn: () => void | Promise<void>) => void;
  resetBusy: () => void;
};

const ComposerBusyContext = createContext<ComposerBusyState | null>(null);

type FailureBus = {
  subscribe: (listener: () => void) => () => void;
  notify: () => void;
};

function createFailureBus(): FailureBus {
  const listeners = new Set<() => void>();
  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    notify() {
      for (const listener of listeners) {
        listener();
      }
    },
  };
}

/**
 * `aui.composer.send()` returns void and swallows `onNew` rejections, so the
 * optimistic submitting flag cannot clear via Promise.catch. First-message
 * failures (e.g. createSession) also never flip `useThreadIsRunning()`. Chat
 * runtime `onError` calls this so the Cancel/spinner state does not stick.
 */
const defaultFailureBus = createFailureBus();
const ComposerBusyFailureBusContext = createContext<FailureBus | null>(null);

export function notifyComposerBusyFailure(): void {
  defaultFailureBus.notify();
}

export function useComposerBusyFailureNotifier(): {
  Provider: ({ children }: { children: ReactNode }) => ReactNode;
  notify: () => void;
} {
  const busRef = useRef<FailureBus | null>(null);
  if (busRef.current == null) {
    busRef.current = createFailureBus();
  }
  const bus = busRef.current;
  const Provider = useCallback(
    ({ children }: { children: ReactNode }) =>
      createElement(ComposerBusyFailureBusContext.Provider, { value: bus }, children),
    [bus],
  );
  return useMemo(() => ({ Provider, notify: bus.notify }), [Provider, bus.notify]);
}

function useComposerBusyStateValue(): ComposerBusyState {
  const isRunning = useThreadIsRunning();
  const scopedBus = useContext(ComposerBusyFailureBusContext);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (!isRunning) {
      setIsSubmitting(false);
    }
  }, [isRunning]);

  useEffect(() => {
    const clearSubmitting = () => {
      setIsSubmitting(false);
    };
    const bus = scopedBus ?? defaultFailureBus;
    return bus.subscribe(clearSubmitting);
  }, [scopedBus]);

  const isBusy = isRunning || isSubmitting;

  const resetBusy = useCallback(() => {
    setIsSubmitting(false);
  }, []);

  const send = useCallback((sendFn: () => void | Promise<void>) => {
    setIsSubmitting(true);
    try {
      const result = sendFn();
      if (result != null && typeof result.then === 'function') {
        void result.catch(() => {
          setIsSubmitting(false);
        });
      }
    } catch {
      setIsSubmitting(false);
    }
  }, []);

  return useMemo(
    () => ({ isBusy, isRunning, isSubmitting, send, resetBusy }),
    [isBusy, isRunning, isSubmitting, resetBusy, send],
  );
}

export function ComposerBusyProvider({ children }: { children: ReactNode }) {
  const value = useComposerBusyStateValue();
  return createElement(ComposerBusyContext.Provider, { value }, children);
}

/**
 * Optimistic composer busy state shared across the thread. `useThreadIsRunning()`
 * only becomes true once the turn stream starts; this hook flips to busy
 * immediately on submit so the send button shows loading before session setup /
 * turn API work finishes.
 *
 * Must be used within `<ComposerBusyProvider>` (wired by default in `<Thread />`).
 */
export function useComposerBusyState(): ComposerBusyState {
  const value = useContext(ComposerBusyContext);
  if (value == null) {
    throw new Error('useComposerBusyState must be used within ComposerBusyProvider');
  }
  return value;
}
