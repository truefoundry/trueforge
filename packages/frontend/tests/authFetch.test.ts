import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { AUTH_LOGIN_HREF, AUTH_LOGOUT_HREF, buildLoginHref, createAuthAwareFetch } from '../src/authFetch';
import { AUTH_REFRESH_HREF } from '../src/authRefresh';
import { parseAuthErrorReason } from '../src/authStatusSearch';

function setWindowForTest(value: object | undefined): void {
  if (value === undefined) {
    Reflect.deleteProperty(globalThis, 'window');
    return;
  }
  Object.defineProperty(globalThis, 'window', { configurable: true, value });
}

describe('buildLoginHref', () => {
  it('defaults return_to to the UI base path', () => {
    const href = buildLoginHref();
    assert.equal(href.startsWith(`${AUTH_LOGIN_HREF}?`), true);
    assert.equal(new URL(href, 'http://example.test').searchParams.get('return_to'), '/');
  });

  it('encodes an explicit return_to path', () => {
    const href = buildLoginHref('/trueforge/sessions/abc');
    assert.equal(new URL(href, 'http://example.test').searchParams.get('return_to'), '/trueforge/sessions/abc');
  });

  it('defaults return_to to the current page without the auth error query', () => {
    const originalWindow = globalThis.window;
    setWindowForTest({
      location: {
        pathname: '/trueforge/sessions/abc',
        search: '?tab=1&error=login_failed',
        hash: '#x',
      },
    });

    try {
      const href = buildLoginHref();
      assert.equal(
        new URL(href, 'http://example.test').searchParams.get('return_to'),
        '/trueforge/sessions/abc?tab=1#x',
      );
    } finally {
      setWindowForTest(originalWindow);
    }
  });
});

describe('createAuthAwareFetch', () => {
  it('passes through non-401 responses', async () => {
    const wrapped = createAuthAwareFetch(async () => new Response('ok', { status: 200 }));
    const response = await wrapped('/api/v1/models');
    assert.equal(response.status, 200);
  });

  it('redirects once on 401 and does not return the failing response', async () => {
    const originalWindow = globalThis.window;
    const assigns: string[] = [];
    // Minimal browser stub for the redirect path.
    setWindowForTest({
      location: {
        pathname: '/sessions/abc',
        search: '?tab=1',
        hash: '',
        assign: (href: string) => {
          assigns.push(href);
        },
      },
    });

    const expectedLogin = buildLoginHref('/sessions/abc?tab=1');

    try {
      const wrapped = createAuthAwareFetch(async () => new Response('nope', { status: 401 }));
      let settled = false;
      void wrapped('/api/v1/models').then(() => {
        settled = true;
      });
      await new Promise(resolve => setTimeout(resolve, 20));
      assert.deepEqual(assigns, [expectedLogin]);
      assert.equal(settled, false);
      // Second 401 must not double-redirect.
      void wrapped('/api/v1/models');
      await new Promise(resolve => setTimeout(resolve, 20));
      assert.deepEqual(assigns, [expectedLogin]);
    } finally {
      setWindowForTest(originalWindow);
    }
  });

  it('exports browser auth entry paths', () => {
    assert.equal(AUTH_LOGIN_HREF, '/api/v1/auth/login');
    assert.equal(AUTH_LOGOUT_HREF, '/api/v1/auth/logout');
  });
});

/** Fake API: every request 401s until `/auth/refresh` succeeds; refresh can be held open. */
function createFakeApi(params: { refreshStatus: number; holdRefresh?: Promise<void> }) {
  let sessionValid = false;
  const calls: string[] = [];
  const baseFetch: typeof fetch = async input => {
    const url = String(input);
    calls.push(url);
    if (url === AUTH_REFRESH_HREF) {
      await params.holdRefresh;
      sessionValid = params.refreshStatus === 204;
      return new Response(null, { status: params.refreshStatus });
    }
    return new Response(url, { status: sessionValid ? 200 : 401 });
  };
  return { baseFetch, calls };
}

describe('createAuthAwareFetch session refresh', () => {
  it('refreshes once for concurrent 401s and retries each failed request', async () => {
    const api = createFakeApi({ refreshStatus: 204 });
    const wrapped = createAuthAwareFetch(api.baseFetch);

    const [first, second] = await Promise.all([wrapped('/api/v1/models'), wrapped('/api/v1/agents')]);

    assert.equal(first.status, 200);
    assert.equal(second.status, 200);
    assert.equal(api.calls.filter(url => url === AUTH_REFRESH_HREF).length, 1);
  });

  it('holds new requests until the in-flight refresh settles', async () => {
    let releaseRefresh = () => {};
    const holdRefresh = new Promise<void>(resolve => {
      releaseRefresh = resolve;
    });
    const api = createFakeApi({ refreshStatus: 204, holdRefresh });
    const wrapped = createAuthAwareFetch(api.baseFetch);

    const failing = wrapped('/api/v1/models');
    await new Promise(resolve => setTimeout(resolve, 10));
    const queued = wrapped('/api/v1/agents');
    await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(api.calls.includes('/api/v1/agents'), false);

    releaseRefresh();
    assert.equal((await failing).status, 200);
    assert.equal((await queued).status, 200);
    assert.equal(api.calls.indexOf('/api/v1/agents') > api.calls.indexOf(AUTH_REFRESH_HREF), true);
  });

  it('settles an aborted request without waiting for the refresh or retrying', async () => {
    let releaseRefresh = () => {};
    const holdRefresh = new Promise<void>(resolve => {
      releaseRefresh = resolve;
    });
    const api = createFakeApi({ refreshStatus: 204, holdRefresh });
    const wrapped = createAuthAwareFetch(api.baseFetch);
    const controller = new AbortController();
    const reason = 'timeout';

    const aborted = wrapped('/api/v1/models', { signal: controller.signal });
    const sibling = wrapped('/api/v1/agents');
    await new Promise(resolve => setTimeout(resolve, 10));
    controller.abort(reason);

    await assert.rejects(aborted, error => error === reason);
    releaseRefresh();
    assert.equal((await sibling).status, 200);
    assert.equal(api.calls.filter(url => url === '/api/v1/models').length, 1);
    assert.equal(api.calls.filter(url => url === AUTH_REFRESH_HREF).length, 1);
  });

  it('returns a 401 from the retried request without refreshing again', async () => {
    const calls: string[] = [];
    const wrapped = createAuthAwareFetch(async input => {
      calls.push(String(input));
      return new Response(null, { status: String(input) === AUTH_REFRESH_HREF ? 204 : 401 });
    });

    const response = await wrapped('/api/v1/models');

    assert.equal(response.status, 401);
    assert.deepEqual(calls, ['/api/v1/models', AUTH_REFRESH_HREF, '/api/v1/models']);
  });

  it('hands the original 401 to onRefreshFailed when refresh fails', async () => {
    const api = createFakeApi({ refreshStatus: 401 });
    const wrapped = createAuthAwareFetch(api.baseFetch, { onRefreshFailed: response => Promise.resolve(response) });

    const response = await wrapped('/api/v1/auth/me');

    assert.equal(response.status, 401);
    assert.deepEqual(api.calls, ['/api/v1/auth/me', AUTH_REFRESH_HREF]);
  });
});

describe('auth status landings', () => {
  it('reads error reason for sign-in failures', () => {
    assert.equal(parseAuthErrorReason('?error=access_denied'), 'access_denied');
    assert.equal(parseAuthErrorReason('?other=1'), null);
  });
});
