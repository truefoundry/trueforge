import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { AUTH_LOGIN_HREF, AUTH_LOGOUT_HREF, buildLoginHref, createAuthAwareFetch } from '../src/authFetch';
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

  it('does not redirect on 401 when window is undefined', async () => {
    const wrapped = createAuthAwareFetch(async () => new Response('nope', { status: 401 }));
    const response = await wrapped('/api/v1/models');
    assert.equal(response.status, 401);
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

describe('auth status landings', () => {
  it('reads error reason for sign-in failures', () => {
    assert.equal(parseAuthErrorReason('?error=access_denied'), 'access_denied');
    assert.equal(parseAuthErrorReason('?other=1'), null);
  });
});
