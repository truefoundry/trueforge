import { wsconnect, type ConnectionOptions, type Msg, type NatsConnection } from '@nats-io/nats-core';
import { context } from '@opentelemetry/api';
import { suppressTracing } from '@opentelemetry/core';
import { randomUUID } from 'node:crypto';
import type { Logger } from 'winston';
import { WebSocket } from 'ws';
import { extractErrorLogFields } from '../../../util/errorLogFields';
import { withTimeout } from '../../../util/promiseUtils';
import { DEFAULT_SANDBOX_NATS_WS_PORT } from '../../constants';
import { sandboxScripts } from '../../sandboxScripts.gen';
import type { CodeModeDispatcher } from '../CodeModeDispatcher';
import type { CodeModeClientInstall, CodeModeTransport } from '../CodeModeTransport';
import { CodeModeRequestSchema, type CodeModeReply, type CodeModeRequest } from '../types';

// `wsconnect` from @nats-io/nats-core relies on a global WebSocket constructor; in Node we
// provide it from `ws`. Same pattern as `src/services/NatsService.ts`.
Object.assign(global, { WebSocket });

const NATS_CONNECT_TIMEOUT_MS = 10_000;
const NATS_CONNECT_RETRIES = 3;
const NATS_CONNECT_BACKOFF_MS = 250;
const NATS_DRAIN_TIMEOUT_MS = 5_000;

const SANDBOX_NATS_SUBJECT_ROOT = 'sandbox.bridge';
const SANDBOX_NATS_MCP_LEAF = 'mcp';

/** Where the sandbox NATS bridge is reachable, plus any headers its WebSocket upgrade must carry. */
export interface CodeModeHostConnection {
  url: string;
  webSocketHeaders: Record<string, string> | undefined;
}

// nats-core honours this runtime option but does not export its WebSocket factory type.
type WebSocketFactory = (url: string) => Promise<{ socket: WebSocket; encrypted: boolean }>;
type WebSocketConnectionOptions = ConnectionOptions & { wsFactory: WebSocketFactory | undefined };
type CreateWebSocket = (params: { url: string; headers: Record<string, string> }) => WebSocket;

function createWebSocket(params: { url: string; headers: Record<string, string> }): WebSocket {
  return new WebSocket(params.url, { headers: params.headers });
}

/**
 * When the provider ingress authenticates upgrades with a header (E2B traffic token), the
 * default `wsconnect` socket cannot send it; bind the headers to a custom socket factory.
 */
export function createNatsConnectionOptions(
  connection: CodeModeHostConnection,
  webSocketCreator: CreateWebSocket = createWebSocket,
): WebSocketConnectionOptions {
  const headers = connection.webSocketHeaders;
  if (headers === undefined) {
    return { servers: [connection.url], timeout: NATS_CONNECT_TIMEOUT_MS, wsFactory: undefined };
  }
  const allowedOrigin = new URL(connection.url).origin;
  return {
    servers: [connection.url],
    timeout: NATS_CONNECT_TIMEOUT_MS,
    // Code in the sandbox controls the bridge's INFO, so it must not steer the token to another server.
    ignoreClusterUpdates: true,
    wsFactory: (socketUrl: string) =>
      Promise.resolve().then(() => {
        if (new URL(socketUrl).origin !== allowedOrigin) {
          throw new Error('Refusing to send sandbox ingress credentials to a different origin');
        }
        return { socket: webSocketCreator({ url: socketUrl, headers }), encrypted: socketUrl.startsWith('wss:') };
      }),
  };
}

/**
 * NATS Code Mode transport. Session cache + connection-drop invalidate live here
 * (no `whenClosed` on the public interface).
 */
export class CodeModeNatsTransport implements CodeModeTransport {
  private readonly resolveHostConnection: (sandboxId: string) => Promise<CodeModeHostConnection>;
  private readonly sandboxClientNatsUrl: string;
  private readonly logger: Logger;

  private sessionPromise: Promise<{ env: Record<string, string> }> | undefined;
  private nc: NatsConnection | undefined;
  private dispatcher: CodeModeDispatcher | undefined;

  private readonly mcpClientRemotePath: string;
  private readonly mcpClientPathBinSymlink: string | undefined;

  constructor(params: {
    resolveHostConnection: (sandboxId: string) => Promise<CodeModeHostConnection>;
    sandboxClientNatsUrl?: string;
    logger: Logger;
    /** Provider-owned MCP client layout (absolute or cwd-relative). */
    mcpClientInstall: { remotePath: string; pathBinSymlink?: string | undefined };
  }) {
    this.resolveHostConnection = params.resolveHostConnection;
    this.sandboxClientNatsUrl = params.sandboxClientNatsUrl ?? `ws://localhost:${String(DEFAULT_SANDBOX_NATS_WS_PORT)}`;
    this.logger = params.logger.child({ module: 'CodeModeNatsTransport' });
    this.mcpClientRemotePath = params.mcpClientInstall.remotePath;
    this.mcpClientPathBinSymlink = params.mcpClientInstall.pathBinSymlink;
  }

  getClientInstall(): CodeModeClientInstall {
    return {
      content: sandboxScripts.mcpClient,
      remotePath: this.mcpClientRemotePath,
      ...(this.mcpClientPathBinSymlink === undefined ? {} : { pathBinSymlink: this.mcpClientPathBinSymlink }),
    };
  }

  start(params: {
    codeModeDispatcher: CodeModeDispatcher;
    sandboxId: string;
    requestTimeoutSeconds: number;
  }): Promise<{ env: Record<string, string> }> {
    this.dispatcher = params.codeModeDispatcher;
    this.sessionPromise ??= this.connectSession(params).catch((e: unknown) => {
      this.sessionPromise = undefined;
      throw e;
    });
    return this.sessionPromise;
  }

  async stop(): Promise<void> {
    const pending = this.sessionPromise;
    this.sessionPromise = undefined;
    if (pending !== undefined) {
      try {
        await pending;
      } catch {
        // Connect failed; nothing to drain.
      }
    }
    const nc = this.nc;
    this.nc = undefined;
    if (nc === undefined) {
      return;
    }
    try {
      await withTimeout(nc.drain(), NATS_DRAIN_TIMEOUT_MS);
    } catch (e) {
      this.logger.warn('Code Mode NATS drain failed/timed out; forcing close', {
        ...extractErrorLogFields(e),
        reportable_error: { error: e },
      });
      await nc.close().catch(() => {
        /* no-op */
      });
    }
  }

  private async connectSession(params: {
    sandboxId: string;
    requestTimeoutSeconds: number;
  }): Promise<{ env: Record<string, string> }> {
    const connectionOptions = createNatsConnectionOptions(await this.resolveHostConnection(params.sandboxId));
    const subjectPrefix = `${SANDBOX_NATS_SUBJECT_ROOT}.${randomUUID()}`;
    let lastErr: unknown;
    let nc: NatsConnection | undefined;
    for (let attempt = 1; attempt <= NATS_CONNECT_RETRIES; attempt++) {
      try {
        nc = await context.with(suppressTracing(context.active()), () => wsconnect(connectionOptions));
        this.logger.info(`Connected to sandbox NATS (attempt ${String(attempt)})`, { subjectPrefix });
        break;
      } catch (e) {
        lastErr = e;
        this.logger.warn(`Code Mode NATS connect attempt ${String(attempt)} failed`, extractErrorLogFields(e));
        if (attempt < NATS_CONNECT_RETRIES) {
          await new Promise(resolve => setTimeout(resolve, NATS_CONNECT_BACKOFF_MS));
        }
      }
    }
    if (nc === undefined) {
      throw lastErr instanceof Error ? lastErr : new Error('Code Mode NATS connect failed');
    }

    this.nc = nc;
    this.subscribe(nc, subjectPrefix);

    const cachedPromise = this.sessionPromise;
    void nc.closed().then(() => {
      if (this.sessionPromise === cachedPromise) {
        this.sessionPromise = undefined;
        this.nc = undefined;
        this.logger.info('Code Mode NATS connection closed; session invalidated', {
          sandboxId: params.sandboxId,
        });
      }
    });

    return {
      env: {
        TFY_NATS_URL: this.sandboxClientNatsUrl,
        TFY_NATS_SUBJECT_PREFIX: subjectPrefix,
        TFY_CM_REQUEST_TIMEOUT_SECONDS: String(params.requestTimeoutSeconds),
      },
    };
  }

  private subscribe(nc: NatsConnection, subjectPrefix: string): void {
    nc.subscribe(`${subjectPrefix}.${SANDBOX_NATS_MCP_LEAF}`, {
      callback: (err, msg) => {
        void this.handleMessage(err, msg);
      },
    });
  }

  private async handleMessage(err: Error | null, msg: Msg): Promise<void> {
    if (err) {
      this.logger.error('Code Mode NATS subscription error', {
        ...extractErrorLogFields(err),
        reportable_error: { error: err },
      });
      return;
    }
    if (!msg.reply) {
      this.logger.warn(`Code Mode NATS request on '${msg.subject}' has no reply subject; dropping`);
      return;
    }

    const dispatcher = this.dispatcher;
    if (dispatcher === undefined) {
      try {
        msg.respond(this.encode({ ok: false, error: 'Code Mode dispatcher is not configured', source: 'internal' }));
      } catch (e) {
        this.logger.warn(`Failed to send dispatcher-missing reply on '${msg.subject}'`, {
          ...extractErrorLogFields(e),
          reportable_error: { error: e },
        });
      }
      return;
    }

    const carrier: Record<string, string> = {};
    const traceparent = msg.headers?.get('traceparent');
    const tracestate = msg.headers?.get('tracestate');
    if (traceparent) {
      carrier['traceparent'] = traceparent;
    }
    if (tracestate) {
      carrier['tracestate'] = tracestate;
    }

    let request: CodeModeRequest;
    try {
      request = this.decode(msg);
    } catch (e) {
      this.logger.error(`Failed to decode Code Mode NATS request on '${msg.subject}'`, {
        ...extractErrorLogFields(e),
        reportable_error: { error: e },
      });
      try {
        msg.respond(this.encode({ ok: false, error: 'Malformed Code Mode request', source: 'caller' }));
      } catch (respondErr) {
        this.logger.warn(`Failed to send decode-error reply on '${msg.subject}'`, {
          ...extractErrorLogFields(respondErr),
          reportable_error: { error: respondErr },
        });
      }
      return;
    }

    const reply = await dispatcher.dispatch({ request, traceCarrier: carrier });
    try {
      msg.respond(this.encode(reply));
    } catch (e) {
      this.logger.error('Failed to publish Code Mode NATS reply', {
        ...extractErrorLogFields(e),
        reportable_error: { error: e },
      });
    }
  }

  private encode(reply: CodeModeReply): Uint8Array {
    return new TextEncoder().encode(JSON.stringify(reply));
  }

  private decode(msg: Msg): CodeModeRequest {
    const raw: unknown = JSON.parse(new TextDecoder().decode(msg.data));
    return CodeModeRequestSchema.parse(raw);
  }
}
