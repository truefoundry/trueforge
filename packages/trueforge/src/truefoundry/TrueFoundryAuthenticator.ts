import type { Context } from 'hono';
import { HTTPException } from 'hono/http-exception';

import type { Authenticator } from '../auth/authenticator';
import { readRefreshTokenCookie } from '../auth/cookies';
import type { RequestContext } from '../auth/identity';
import { extractRequestToken } from '../auth/token';
import { createTrueFoundryRequestContext } from './accessToken';
import type { TrueFoundryServiceFoundryServerClient } from './TrueFoundryServiceFoundryServerClient';

/** Narrow port used by the authenticator (avoids depending on the full SFY client). */
export type TrueFoundrySessionClient = Pick<
  TrueFoundryServiceFoundryServerClient,
  'getSession' | 'refreshSession' | 'getTenantNameForHost'
>;

function requestHostName(c: Context): string {
  const forwardedHost = c.req.header('X-Forwarded-Host')?.split(',')[0]?.trim();
  return forwardedHost ? new URL(`http://${forwardedHost}`).hostname : new URL(c.req.url).hostname;
}

export class TrueFoundryAuthenticator implements Authenticator {
  readonly #client: TrueFoundrySessionClient;
  readonly #clientIpHeader: string;

  constructor({ client, clientIpHeader }: { client: TrueFoundrySessionClient; clientIpHeader: string }) {
    this.#client = client;
    this.#clientIpHeader = clientIpHeader;
  }

  async authenticate(c: Context): Promise<RequestContext> {
    const token = extractRequestToken(c);
    if (!token) {
      throw new HTTPException(401, { message: 'Authentication required' });
    }

    const session = await this.#client.getSession(token);
    const { subject } = session.user;
    return createTrueFoundryRequestContext({
      tenant_id: session.user.tenantName,
      subject: {
        id: subject.subjectId,
        type: subject.subjectType,
        display_name: subject.subjectDisplayName ?? subject.subjectSlug ?? subject.subjectId,
      },
      roles: session.user.roles,
      user_credential: token,
    });
  }

  async refresh(c: Context): Promise<void> {
    const refreshToken = readRefreshTokenCookie({ context: c });
    if (!refreshToken) {
      throw new HTTPException(401, { message: 'Refresh token required' });
    }
    const tenantName = await this.#client.getTenantNameForHost(requestHostName(c));
    // ServiceFoundry enforces the tenant IP allowlist on refresh, so it must see the browser IP, not the Trueforge BE server's IP.
    const clientIp = c.req.header(this.#clientIpHeader);
    const setCookies = await this.#client.refreshSession({
      refreshToken,
      tenantName,
      forwardedHeaders: clientIp === undefined ? {} : { [this.#clientIpHeader]: clientIp },
    });
    // A 2xx without cookies would report renewal while the browser keeps the stale session.
    if (setCookies.length === 0) {
      throw new HTTPException(401, { message: 'Session refresh failed' });
    }
    // ServiceFoundry stays the owner of cookie attributes, directly sets using http cookies.
    for (const setCookie of setCookies) {
      c.header('Set-Cookie', setCookie, { append: true });
    }
  }
}
