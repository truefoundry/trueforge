/**
 * Browser auth entry points. Login and logout are not SDK methods (cookie session).
 * On any HTTP 401, redirect to login (session required).
 *
 * Auth URLs share the public prefix with the UI (e.g. `/custom/proxy/path/api/v1/auth/...`).
 * A reverse proxy strips that prefix before Harness. Pass `return_to` as the post-login
 * app path; the server applies TrueFoundry platform wrapping when needed.
 */
import { stripAuthErrorSearch } from './authStatusSearch';
import { apiPath, UI_BASE_PATH } from './publicPath';

/** Browser entry for login (not available as an SDK method). */
export const AUTH_LOGIN_HREF = apiPath('/api/v1/auth/login');

/** Clears the local session cookie (not available as an SDK method). */
export const AUTH_LOGOUT_HREF = apiPath('/api/v1/auth/logout');

/** Current page without an auth failure query, or the UI home outside the browser. */
function currentReturnTo(): string {
  if (typeof window === 'undefined') {
    return UI_BASE_PATH;
  }
  const { pathname, search, hash } = window.location;
  return stripAuthErrorSearch({ pathname, search, hash });
}

/** Login URL with a same-origin post-login `return_to` (defaults to the current page). */
export function buildLoginHref(returnTo: string = currentReturnTo()): string {
  const params = new URLSearchParams({ return_to: returnTo });
  return `${AUTH_LOGIN_HREF}?${params.toString()}`;
}

export function createAuthAwareFetch(baseFetch: typeof fetch = globalThis.fetch.bind(globalThis)): typeof fetch {
  let redirecting = false;

  return async (input, init) => {
    const response = await baseFetch(input, init);

    if (response.status !== 401 || typeof window === 'undefined') {
      return response;
    }

    if (!redirecting) {
      redirecting = true;
      window.location.assign(buildLoginHref());
    }

    // Do not surface 401 to callers — boot would flash a config error before navigation.
    return new Promise<Response>(resolve => {
      void resolve;
    });
  };
}
