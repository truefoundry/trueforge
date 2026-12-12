/**
 * Primary Redis connection, owned by the server: created and connected at
 * boot, closed last during shutdown. Injected into the request-reply
 * transport (which duplicates it only for its subscriber in standalone mode;
 * Sentinel shares the same client for pub/sub).
 */
import { existsSync, readFileSync } from 'node:fs';
import { isIPv6 } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';

import { extractErrorLogFields } from '@truefoundry/trueforge-core/core';
import { createClient, createSentinel, OpenTelemetry, type RedisClientType, type RedisSentinelType } from 'redis';
import type { Logger } from 'winston';

let redisMetricsEnabled = false;

/**
 * node-redis command, connection, resiliency, pubsub, and stream instruments.
 * Call once after the shared meter is installed, and before any client is created.
 * Channel and stream names stay off the labels.
 */
export function enableRedisOpenTelemetry(): void {
  if (redisMetricsEnabled) {
    return;
  }
  OpenTelemetry.init({
    metrics: {
      enabled: true,
      enabledMetricGroups: ['command', 'connection-basic', 'connection-advanced', 'resiliency', 'pubsub', 'streaming'],
      hidePubSubChannelNames: true,
      hideStreamNames: true,
    },
  });
  redisMetricsEnabled = true;
}

const DEFAULT_SENTINEL_PORT = 26379;
const SENTINEL_RETRY_BASE_MS = 200;
const SENTINEL_RETRY_MAX_MS = 3_000;

/** Exactly one Redis transport, resolved at config load. */
export type RedisConnection =
  | { mode: 'standalone'; url: string }
  | {
      mode: 'sentinel';
      nodes: string;
      masterName: string;
      database: number;
      username?: string;
      password?: string;
      sentinelUsername?: string;
      sentinelPassword?: string;
    };

export type ConnectedRedis =
  { mode: 'standalone'; client: RedisClientType } | { mode: 'sentinel'; client: RedisSentinelType };

export interface RedisSentinelNode {
  host: string;
  port: number;
}

/**
 * Parse comma-separated `host:port` list into Sentinel root nodes.
 * IPv6 sentinels go in brackets (`[::1]:26379` or `[::1]`); hosts come back without
 * brackets, the form `net.connect` expects. Unbracketed entries keep the last-colon
 * split, but one that can only be an unbracketed IPv6 address fails config loading.
 * `fd00::10:5000` stays a host and port, because the old split read it that way.
 */
export function parseRedisSentinelNodes(raw: string): RedisSentinelNode[] {
  return raw
    .split(',')
    .map(entry => entry.trim())
    .filter(Boolean)
    .map(parseRedisSentinelNode);
}

function parseRedisSentinelNode(entry: string): RedisSentinelNode {
  if (entry.startsWith('[')) {
    return parseBracketedSentinelNode(entry);
  }
  const lastColon = entry.lastIndexOf(':');
  if (lastColon === -1) {
    return { host: entry, port: DEFAULT_SENTINEL_PORT };
  }
  const host = entry.slice(0, lastColon);
  const portText = entry.slice(lastColon + 1);
  // A host part with ':' that isn't IPv6 (`fd00::10` read as `fd00:` port 10), or an IPv6 address
  // whose last group can't be a port (`fe80::a00:27ff:fe4e:66a1`), is IPv6 missing its brackets.
  if ((host.includes(':') && !isIPv6(host)) || (isIPv6(entry) && !/^\d{1,5}$/.test(portText))) {
    throw new Error(
      `Invalid REDIS_SENTINEL_NODES entry "${entry}": expected host:port, or [ipv6]:port for an IPv6 sentinel.`,
    );
  }
  const parsedPort = Number.parseInt(portText, 10);
  return { host, port: Number.isNaN(parsedPort) ? DEFAULT_SENTINEL_PORT : parsedPort };
}

// Bracketed entries are new, so they are validated strictly: a typo should fail config
// loading rather than send the Sentinel client into its reconnect loop.
function parseBracketedSentinelNode(entry: string): RedisSentinelNode {
  const closingBracket = entry.indexOf(']');
  const host = closingBracket === -1 ? '' : entry.slice(1, closingBracket);
  const rest = closingBracket === -1 ? '' : entry.slice(closingBracket + 1);
  const portMatch = /^(?::(\d{1,5}))?$/.exec(rest);
  const port = portMatch?.[1] === undefined ? DEFAULT_SENTINEL_PORT : Number(portMatch[1]);
  if (!isIPv6(host) || portMatch === null || port < 1 || port > 65_535) {
    throw new Error(
      `Invalid REDIS_SENTINEL_NODES entry "${entry}": use [ipv6] or [ipv6]:port with a port from 1 to 65535.`,
    );
  }
  return { host, port };
}

export interface RedisTlsInput {
  enabled: boolean | undefined;
  caCert: string | undefined;
  rejectUnauthorized: boolean | undefined;
  serverName: string | undefined;
  cert: string | undefined;
  key: string | undefined;
  keyPassphrase: string | undefined;
}

/** node-redis socket TLS fields shared by data-node and Sentinel clients. */
export interface RedisTlsSocketOptions {
  tls: true;
  rejectUnauthorized: boolean;
  ca?: string;
  cert?: string;
  key?: string;
  passphrase?: string;
  servername?: string;
}

const PEM_MARKER = '-----BEGIN';

function resolvePemMaterial({ value, label }: { value: string; label: string }): string {
  if (value.includes(PEM_MARKER)) {
    return value;
  }
  if (existsSync(value)) {
    try {
      return readFileSync(value, 'utf8');
    } catch (error) {
      throw new Error(
        `[Redis] Failed to read ${label} from path "${value}": ${error instanceof Error ? error.message : String(error)}`,
        { cause: error },
      );
    }
  }
  throw new Error(`[Redis] ${label} is neither a readable file path nor inline PEM (no "${PEM_MARKER}" marker found).`);
}

/** Shared TLS socket options for data nodes and Sentinel clients. */
function buildTlsSocketOptions(tls: RedisTlsInput | undefined): RedisTlsSocketOptions | undefined {
  if (!tls?.enabled) {
    return undefined;
  }
  if ((tls.cert && !tls.key) || (tls.key && !tls.cert)) {
    throw new Error(
      '[Redis] TLS misconfigured: REDIS_TLS_CERT and REDIS_TLS_KEY must be set together ' +
        '(provide both for mutual TLS, or neither).',
    );
  }

  return {
    tls: true,
    rejectUnauthorized: tls.rejectUnauthorized ?? true,
    ...(tls.caCert ? { ca: resolvePemMaterial({ value: tls.caCert, label: 'REDIS_TLS_CA_CERT' }) } : {}),
    ...(tls.cert ? { cert: resolvePemMaterial({ value: tls.cert, label: 'REDIS_TLS_CERT' }) } : {}),
    ...(tls.key ? { key: resolvePemMaterial({ value: tls.key, label: 'REDIS_TLS_KEY' }) } : {}),
    ...(tls.keyPassphrase ? { passphrase: tls.keyPassphrase } : {}),
    ...(tls.serverName ? { servername: tls.serverName } : {}),
  };
}

/**
 * Connect via Redis Sentinel with rebuild-and-retry.
 *
 * A standalone `createClient()` can recover from later socket drops via the
 * library's automatic reconnect. A Sentinel client cannot: if the first
 * `connect()` rejects, the instance is wedged (retrying `connect()` throws
 * "already attempting to open"). Discard and rebuild on each failed attempt;
 * only auth failures (`WRONGPASS` / `NOAUTH`) abort permanently.
 */
async function connectSentinelWithRetry(input: {
  connection: Extract<RedisConnection, { mode: 'sentinel' }>;
  clientDefaults: { disableOfflineQueue: true; pingInterval: number };
  connectTimeoutMs: number;
  socketTls: RedisTlsSocketOptions | undefined;
  logger: Logger;
}): Promise<ReturnType<typeof createSentinel>> {
  const { connection } = input;
  const auth = {
    database: connection.database,
    ...(connection.username ? { username: connection.username } : {}),
    ...(connection.password ? { password: connection.password } : {}),
  };
  let attempt = 0;
  for (;;) {
    const client = createSentinel({
      name: connection.masterName,
      sentinelRootNodes: parseRedisSentinelNodes(connection.nodes),
      nodeClientOptions: {
        ...input.clientDefaults,
        ...auth,
        socket: { connectTimeout: input.connectTimeoutMs, ...(input.socketTls ?? {}) },
      },
      sentinelClientOptions: {
        socket: { connectTimeout: input.connectTimeoutMs, ...(input.socketTls ?? {}) },
        ...(connection.sentinelUsername ? { username: connection.sentinelUsername } : {}),
        ...(connection.sentinelPassword ? { password: connection.sentinelPassword } : {}),
      },
    });
    // Without an 'error' listener node-redis crashes the process on emit.
    client.on('error', (error: Error) => {
      input.logger.error('[Redis] Client error', {
        ...extractErrorLogFields(error),
        reportable_error: { error },
      });
    });
    try {
      await client.connect();
      return client;
    } catch (error) {
      attempt += 1;
      try {
        await client.close();
      } catch {
        // ignore — may never have opened
      }
      const message = error instanceof Error ? error.message : String(error);
      if (message.includes('WRONGPASS') || message.includes('NOAUTH')) {
        throw new Error(`[Redis] Sentinel connect failed: ${message}`, { cause: error });
      }
      input.logger.error('[Redis] Sentinel connect failed, rebuilding and retrying', {
        attempt,
        ...extractErrorLogFields(error),
        reportable_error: { error, extra: { attempt } },
      });
      await sleep(Math.min(SENTINEL_RETRY_BASE_MS * 2 ** attempt, SENTINEL_RETRY_MAX_MS));
    }
  }
}

export interface ConnectRedisInput {
  connection: RedisConnection;
  tls: RedisTlsInput | undefined;
  logger: Logger;
  connectTimeoutMs: number;
  pingIntervalMs: number;
}

export async function connectRedis(input: ConnectRedisInput): Promise<ConnectedRedis> {
  input.logger.info('Connecting to Redis');

  const socketTls = buildTlsSocketOptions(input.tls);
  const clientDefaults = {
    disableOfflineQueue: true,
    pingInterval: input.pingIntervalMs,
  } as const;

  switch (input.connection.mode) {
    case 'sentinel': {
      // @ts-expect-error TS2375 createSentinel return not assignable under EOPT
      const client: RedisSentinelType = await connectSentinelWithRetry({
        connection: input.connection,
        clientDefaults,
        connectTimeoutMs: input.connectTimeoutMs,
        socketTls,
        logger: input.logger,
      });
      input.logger.info('Connected to Redis');
      return { mode: 'sentinel', client };
    }
    case 'standalone': {
      const created = createClient({
        url: input.connection.url,
        ...clientDefaults,
        socket: { connectTimeout: input.connectTimeoutMs, ...(socketTls ?? {}) },
      });
      // Without an 'error' listener node-redis crashes the process on emit.
      created.on('error', (error: Error) => {
        input.logger.error('[Redis] Client error', {
          ...extractErrorLogFields(error),
          reportable_error: { error },
        });
      });
      await created.connect();
      input.logger.info('Connected to Redis');
      // @ts-expect-error TS2375 createClient return not assignable under EOPT
      const client: RedisClientType = created;
      return { mode: 'standalone', client };
    }
  }
}
