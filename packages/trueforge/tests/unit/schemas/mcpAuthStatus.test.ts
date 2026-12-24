import type { OAuthToken } from '../../../src/mcp/auth/types';
import { McpAuthStatusSchema, resolveMcpAuthStatus, type McpServerManifest } from '../../../src/schemas/mcpServer';

const remote = (auth?: unknown): McpServerManifest =>
  ({ type: 'remote', name: 'srv', url: 'https://mcp.example.com/mcp', ...(auth ? { auth } : {}) }) as McpServerManifest;

describe('resolveMcpAuthStatus', () => {
  it('marks header auth as authenticated but not verified, since the server is not contacted', () => {
    const status = resolveMcpAuthStatus({
      manifest: remote({ type: 'header', headers: { 'x-api-key': 'possibly-wrong' } }),
    });
    expect(status).toEqual({ status: 'authenticated', verified: false });
    expect(McpAuthStatusSchema.parse(status)).toEqual(status);
  });

  it('leaves verified out for servers without auth', () => {
    expect(resolveMcpAuthStatus({ manifest: remote() })).toEqual({ status: 'not_required' });
  });

  it('leaves verified out for DCR servers, with and without a stored token', () => {
    const manifest = remote({ type: 'dcr' });
    expect(resolveMcpAuthStatus({ manifest })).toEqual({ status: 'auth_required' });
    expect(resolveMcpAuthStatus({ manifest, token: { access_token: 't' } as unknown as OAuthToken })).toEqual({
      status: 'authenticated',
    });
  });

  it('accepts statuses without verified, so existing payloads stay valid', () => {
    expect(McpAuthStatusSchema.parse({ status: 'authenticated' })).toEqual({ status: 'authenticated' });
    expect(McpAuthStatusSchema.safeParse({ status: 'authenticated', verified: 'no' }).success).toBe(false);
  });
});
