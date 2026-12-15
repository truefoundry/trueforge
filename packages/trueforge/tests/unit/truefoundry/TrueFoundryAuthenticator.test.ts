import { Hono, type Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import {
  TrueFoundryAuthenticator,
  type TrueFoundrySessionClient,
} from '../../../src/truefoundry/TrueFoundryAuthenticator';

function createAuthenticator(client: Partial<TrueFoundrySessionClient>): TrueFoundryAuthenticator {
  return new TrueFoundryAuthenticator({
    client: {
      getSession: jest.fn(),
      refreshSession: jest.fn(),
      getTenantNameForHost: jest.fn(),
      ...client,
    },
    clientIpHeader: 'CF-Connecting-IP',
  });
}

function refreshApp(authenticator: TrueFoundryAuthenticator): Hono {
  const app = new Hono();
  app.post('/refresh', async c => {
    await authenticator.refresh(c);
    return c.body(null, 204);
  });
  app.onError((error, c) => c.json({}, error instanceof HTTPException ? error.status : 500));
  return app;
}

describe('TrueFoundryAuthenticator', () => {
  it('maps GET /v1/session into request context identity', async () => {
    const getSession = jest.fn().mockResolvedValue({
      user: {
        tenantName: 'internal',
        roles: ['tenant-admin'],
        subject: {
          subjectId: 'user-1',
          subjectType: 'user',
          subjectDisplayName: 'Alice',
          subjectSlug: 'alice@example.com',
        },
      },
    });
    const authenticator = createAuthenticator({ getSession });
    const context = {
      req: {
        header: (name: string) => (name.toLowerCase() === 'authorization' ? 'Bearer tok' : undefined),
      },
    } as unknown as Context;

    const requestContext = await authenticator.authenticate(context);

    expect(getSession).toHaveBeenCalledWith('tok');
    expect(requestContext).toMatchObject({
      tenant_id: 'internal',
      subject: { id: 'user-1', type: 'user', display_name: 'Alice' },
      roles: ['tenant-admin'],
      user_credential: 'tok',
    });
  });

  it('refresh relays ServiceFoundry Set-Cookie values using the forwarded host tenant and client IP', async () => {
    const getTenantNameForHost = jest.fn().mockResolvedValue('acme');
    const refreshSession = jest.fn().mockResolvedValue(['accessToken=a2; Path=/', 'refreshToken=r2; Path=/']);
    const app = refreshApp(createAuthenticator({ getTenantNameForHost, refreshSession }));

    const res = await app.request('http://internal:8790/refresh', {
      method: 'POST',
      headers: {
        Cookie: 'refreshToken=r1',
        'X-Forwarded-Host': 'acme.truefoundry.cloud:443, proxy.internal',
        'CF-Connecting-IP': '203.0.113.7',
      },
    });

    expect(res.status).toBe(204);
    expect(res.headers.getSetCookie()).toEqual(['accessToken=a2; Path=/', 'refreshToken=r2; Path=/']);
    expect(getTenantNameForHost).toHaveBeenCalledWith('acme.truefoundry.cloud');
    expect(refreshSession).toHaveBeenCalledWith({
      refreshToken: 'r1',
      tenantName: 'acme',
      forwardedHeaders: { 'CF-Connecting-IP': '203.0.113.7' },
    });
  });

  it('refresh returns 401 when ServiceFoundry succeeds without issuing any cookies', async () => {
    const refreshSession = jest.fn().mockResolvedValue([]);
    const app = refreshApp(
      createAuthenticator({ getTenantNameForHost: jest.fn().mockResolvedValue('acme'), refreshSession }),
    );

    const res = await app.request('/refresh', { method: 'POST', headers: { Cookie: 'refreshToken=r1' } });

    expect(res.status).toBe(401);
    expect(res.headers.getSetCookie()).toEqual([]);
  });

  it('refresh returns 401 without calling ServiceFoundry when the refresh cookie is missing', async () => {
    const refreshSession = jest.fn();
    const app = refreshApp(createAuthenticator({ refreshSession }));

    const res = await app.request('/refresh', { method: 'POST' });

    expect(res.status).toBe(401);
    expect(refreshSession).not.toHaveBeenCalled();
  });
});
