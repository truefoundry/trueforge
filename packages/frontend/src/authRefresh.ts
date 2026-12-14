import { apiPath } from './publicPath';

export const AUTH_REFRESH_HREF = apiPath('/api/v1/auth/refresh');

const REFRESH_LOCK_NAME = 'trueforge-auth-refresh';
const REFRESHED_AT_STORAGE_KEY = 'trueforge-auth-refreshed-at';

let inFlight: Promise<boolean> | undefined;
let lastRefreshedAt = 0;

function readRefreshedAt(): number {
  try {
    return Math.max(lastRefreshedAt, Number(globalThis.localStorage.getItem(REFRESHED_AT_STORAGE_KEY) ?? 0));
  } catch {
    return lastRefreshedAt;
  }
}

function writeRefreshedAt(at: number): void {
  lastRefreshedAt = at;
  try {
    globalThis.localStorage.setItem(REFRESHED_AT_STORAGE_KEY, String(at));
  } catch {
    // Storage can be unavailable (private mode); the in-memory timestamp still covers this tab.
  }
}

async function withRefreshLock(run: () => Promise<boolean>): Promise<boolean> {
  if (typeof navigator === 'undefined' || !('locks' in navigator)) {
    return run();
  }
  return await navigator.locks.request(REFRESH_LOCK_NAME, run);
}

/** Resolves once no session refresh is in flight in this tab (or the request is aborted). */
export function waitUntilUnlocked(signal?: AbortSignal | null): Promise<unknown> {
  if (inFlight === undefined || signal == null) {
    return inFlight ?? Promise.resolve();
  }
  if (signal.aborted) {
    return Promise.resolve();
  }
  return Promise.race([
    inFlight,
    new Promise(resolve => {
      signal.addEventListener('abort', resolve, { once: true });
    }),
  ]);
}

/** Renews the session once for every concurrent caller; resolves `false` when the session cannot be renewed. */
export function refreshSession({ sentAt, baseFetch }: { sentAt: number; baseFetch: typeof fetch }): Promise<boolean> {
  inFlight ??= withRefreshLock(async () => {
    // A refresh that finished after this request was sent (here or in another tab) already rotated the cookies.
    if (readRefreshedAt() > sentAt) {
      return true;
    }
    const response = await baseFetch(AUTH_REFRESH_HREF, { method: 'POST', credentials: 'include' }).catch(
      () => undefined,
    );
    if (!response?.ok) {
      return false;
    }
    writeRefreshedAt(Date.now());
    return true;
  }).finally(() => {
    inFlight = undefined;
  });
  return inFlight;
}
