import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { AUTH_REFRESH_HREF, refreshSession, waitUntilUnlocked } from '../src/authRefresh';

const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
const originalLocalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');

function stubGlobal(name: 'navigator' | 'localStorage', value: unknown): void {
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
}

function restoreGlobal(name: 'navigator' | 'localStorage', descriptor: PropertyDescriptor | undefined): void {
  if (descriptor === undefined) {
    Reflect.deleteProperty(globalThis, name);
  } else {
    Object.defineProperty(globalThis, name, descriptor);
  }
}

describe('refreshSession', () => {
  afterEach(() => {
    restoreGlobal('navigator', originalNavigator);
    restoreGlobal('localStorage', originalLocalStorage);
  });

  it('posts the refresh endpoint with credentials under the shared cross-tab lock', async () => {
    const lockNames: string[] = [];
    stubGlobal('navigator', {
      locks: {
        request: (name: string, run: () => Promise<boolean>) => {
          lockNames.push(name);
          return run();
        },
      },
    });
    const calls: { url: string; init: RequestInit | undefined }[] = [];

    const ok = await refreshSession({
      sentAt: Date.now(),
      baseFetch: async (input, init) => {
        calls.push({ url: String(input), init });
        return new Response(null, { status: 204 });
      },
    });

    assert.equal(ok, true);
    assert.deepEqual(lockNames, ['trueforge-auth-refresh']);
    assert.deepEqual(calls, [{ url: AUTH_REFRESH_HREF, init: { method: 'POST', credentials: 'include' } }]);
  });

  it('skips the call when another tab refreshed after the request was sent', async () => {
    const sentAt = Date.now();
    stubGlobal('localStorage', {
      getItem: () => String(sentAt + 1_000),
      setItem: () => {},
    });
    let called = false;

    const ok = await refreshSession({
      sentAt,
      baseFetch: async () => {
        called = true;
        return new Response(null, { status: 204 });
      },
    });

    assert.equal(ok, true);
    assert.equal(called, false);
  });

  it('resolves false when the refresh endpoint rejects or the network fails', async () => {
    assert.equal(
      await refreshSession({ sentAt: Date.now() + 60_000, baseFetch: async () => new Response(null, { status: 401 }) }),
      false,
    );
    assert.equal(
      await refreshSession({
        sentAt: Date.now() + 60_000,
        baseFetch: async () => {
          throw new TypeError('network');
        },
      }),
      false,
    );
  });

  it('releases waiters once the refresh settles', async () => {
    let release = () => {};
    const pending = refreshSession({
      sentAt: Date.now() + 60_000,
      baseFetch: () =>
        new Promise<Response>(resolve => {
          release = () => resolve(new Response(null, { status: 401 }));
        }),
    });
    let unlocked = false;
    void waitUntilUnlocked().then(() => {
      unlocked = true;
    });
    await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(unlocked, false);

    release();
    await pending;
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.equal(unlocked, true);
  });
});
