import { shellEscape, type SandboxReadyContext, type SandboxReadyHook } from '@truefoundry/trueforge-core/core';
import { randomUUID } from 'node:crypto';
import type { Logger } from 'winston';
import { z } from 'zod';
import type { SandboxTailscaleConfig } from '../config';

const TAILSCALE_API_URL = 'https://api.tailscale.com/api/v2';
const TAILSCALE_API_TIMEOUT_MS = 10_000;
/** Sandbox code can break its own tailscaled to force re-joins; cap how often one sandbox can cause a mint. */
const MIN_MINT_INTERVAL_MS = 30 * 60 * 1000;
const AUTH_KEY_DIR = '/var/run/tailscale';
const PROBE_TIMEOUT_SECONDS = 20;
const JOIN_TIMEOUT_SECONDS = 45;
const KEY_DESCRIPTION_MAX_LENGTH = 50;

// Starts tailscaled (idempotent) until the backend reports a settled state, then prints it.
const PROBE_SCRIPT = [
  'for _ in $(seq 30); do',
  '  supervisorctl start tailscaled >/dev/null 2>&1',
  '  state=$(tailscale status --json 2>/dev/null | jq -r .BackendState 2>/dev/null)',
  '  case "$state" in Running|NeedsLogin|NeedsMachineAuth|Stopped) echo "$state"; exit 0;; esac',
  '  sleep 0.5',
  'done',
  'exit 1',
].join('\n');

const OAuthTokenResponseSchema = z.object({ access_token: z.string().min(1) });
const AuthKeyResponseSchema = z.object({ key: z.string().min(1) });

const lastMintAtBySandbox = new Map<string, number>();

function keyDescription(sandboxId: string): string {
  const suffix = (sandboxId.split('.').pop() ?? sandboxId).replace(/[^A-Za-z0-9-]/g, '');
  return `trueforge ${suffix}`.slice(0, KEY_DESCRIPTION_MAX_LENGTH);
}

function recordMint({ sandboxId, now }: { sandboxId: string; now: number }): boolean {
  for (const [id, at] of lastMintAtBySandbox) {
    if (now - at >= MIN_MINT_INTERVAL_MS) {
      lastMintAtBySandbox.delete(id);
    }
  }
  if (lastMintAtBySandbox.has(sandboxId)) {
    return false;
  }
  lastMintAtBySandbox.set(sandboxId, now);
  return true;
}

/** Mints a single-use, ephemeral, preauthorized auth key. Errors carry the HTTP status only, never credentials. */
async function mintAuthKey({
  config,
  description,
}: {
  config: SandboxTailscaleConfig;
  description: string;
}): Promise<string> {
  const tokenResponse = await fetch(`${TAILSCALE_API_URL}/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: config.oauthClientId,
      client_secret: config.oauthClientSecret,
      grant_type: 'client_credentials',
    }),
    signal: AbortSignal.timeout(TAILSCALE_API_TIMEOUT_MS),
  });
  if (!tokenResponse.ok) {
    throw new Error(`Tailscale OAuth token request failed (${String(tokenResponse.status)})`);
  }
  const { access_token: accessToken } = OAuthTokenResponseSchema.parse(await tokenResponse.json());

  const keyResponse = await fetch(`${TAILSCALE_API_URL}/tailnet/-/keys`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      capabilities: {
        devices: {
          create: { reusable: false, ephemeral: true, preauthorized: true, tags: config.tags },
        },
      },
      expirySeconds: config.keyTtlSeconds,
      description,
    }),
    signal: AbortSignal.timeout(TAILSCALE_API_TIMEOUT_MS),
  });
  if (!keyResponse.ok) {
    throw new Error(`Tailscale auth key request failed (${String(keyResponse.status)})`);
  }
  return AuthKeyResponseSchema.parse(await keyResponse.json()).key;
}

async function probeBackendState(ctx: SandboxReadyContext): Promise<string | undefined> {
  const probe = await ctx.exec({ command: `sh -c ${shellEscape(PROBE_SCRIPT)}`, timeoutSeconds: PROBE_TIMEOUT_SECONDS });
  if (!probe.success || probe.response.exitCode !== 0) {
    return undefined;
  }
  return probe.response.result.trim();
}

/**
 * Joins a sandbox to a Tailscale tailnet. The OAuth client stays on the server; the sandbox only ever
 * receives a single-use key, as a file that is deleted after `tailscale up`. Requires an image with
 * `tailscale`, `tailscaled` as a supervisord program, and `jq`.
 */
export function createTailnetJoinHook({
  config,
  logger,
}: {
  config: SandboxTailscaleConfig;
  logger: Logger;
}): SandboxReadyHook {
  return async ctx => {
    if (ctx.egressRestricted) {
      logger.info('Sandbox tailnet join skipped: egress is restricted', { sandbox_id: ctx.sandboxId });
      return;
    }

    const state = await probeBackendState(ctx);
    if (state === 'Running') {
      return;
    }
    if (state !== 'NeedsLogin') {
      logger.warn('Sandbox tailnet join skipped: tailscaled not ready', {
        sandbox_id: ctx.sandboxId,
        state: state ?? 'unknown',
      });
      return;
    }
    if (!recordMint({ sandboxId: ctx.sandboxId, now: Date.now() })) {
      logger.warn('Sandbox tailnet join skipped: auth key minted recently', { sandbox_id: ctx.sandboxId });
      return;
    }

    const key = await mintAuthKey({ config, description: keyDescription(ctx.sandboxId) });
    const keyPath = `${AUTH_KEY_DIR}/authkey-${randomUUID()}`;
    const joinScript = [
      `trap ${shellEscape(`rm -f ${keyPath}`)} EXIT`,
      `tailscale up --reset --auth-key=file:${keyPath} --advertise-tags=${config.tags.join(',')} --accept-dns=false --timeout=30s`,
    ].join('\n');
    try {
      await ctx.uploadFile({ remotePath: keyPath, content: Buffer.from(key, 'utf8') });
      const join = await ctx.exec({ command: `sh -c ${shellEscape(joinScript)}`, timeoutSeconds: JOIN_TIMEOUT_SECONDS });
      if (!join.success) {
        throw new Error(`tailscale up could not run: ${join.error}`);
      }
      if (join.response.exitCode !== 0) {
        throw new Error(`tailscale up exited with code ${String(join.response.exitCode)}`);
      }
      logger.info('Sandbox joined tailnet', { sandbox_id: ctx.sandboxId, reason: ctx.reason });
    } finally {
      await ctx.deleteFile({ remotePath: keyPath }).catch(() => undefined);
    }
  };
}
