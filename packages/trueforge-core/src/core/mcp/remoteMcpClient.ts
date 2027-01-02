import { Client } from '@modelcontextprotocol/sdk/client/index.js';
// SSE remains required during the Streamable HTTP migration (some servers still speak SSE only).

import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { FetchLike } from '@modelcontextprotocol/sdk/shared/transport.js';
import type { CallToolRequest, CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { context, propagation } from '@opentelemetry/api';
import { McpConnectionError } from '../errors';
import { getOperationMetrics } from '../observability/operationMetrics';
import { mcpSsrfFetch } from '../util/outboundFetch';
import { withTimeout } from '../util/promiseUtils';
import type { ToolSchema } from './IMCPServer';
import { jsonByteLength } from './pagination';

/** Networking for remote (url-based) MCP servers, kept separate so it can be mocked in tests. */

export type RemoteMcpTransportType = 'streamable-http' | 'sse';
export type RemoteMcpFetch = FetchLike;

export interface RemoteMcpConnection {
  readonly transportType: RemoteMcpTransportType;
  /** Session id for a stateful server, or null for a stateless one. */
  readonly sessionId: string | null;
  listTools(cursor?: string): Promise<{
    tools: ToolSchema[];
    nextCursor?: string | undefined;
    /** Serialized size of the full response, including fields not returned here (e.g. `_meta`). */
    byteLength?: number | undefined;
  }>;
  callTool(params: CallToolRequest['params']): Promise<CallToolResult>;
  close(): Promise<void>;
}

// SSE transport type kept for dual-probe support during migration.
// eslint-disable-next-line @typescript-eslint/no-deprecated -- see TRANSPORT_PROBE_ORDER
type McpTransport = StreamableHTTPClientTransport | SSEClientTransport;

const CLIENT_INFO = { name: 'tfy-agent-mcp-client', version: '1.0.0' } as const;
const TRANSPORT_PROBE_ORDER: RemoteMcpTransportType[] = ['streamable-http', 'sse'];

export const DEFAULT_MAX_MCP_RESPONSE_BYTES = 50 * 1024 * 1024;

/** JSON-RPC id of the request a POST body carries; undefined for notifications, batches and non-JSON bodies. */
function jsonRpcRequestId(body: unknown): string | number | undefined {
  if (typeof body !== 'string') {
    return undefined;
  }
  try {
    const message: unknown = JSON.parse(body);
    if (typeof message !== 'object' || message === null || !('id' in message) || !('method' in message)) {
      return undefined;
    }
    return typeof message.id === 'string' || typeof message.id === 'number' ? message.id : undefined;
  } catch {
    return undefined;
  }
}

/** Event ids remembered per connection so a resumed stream can be tied back to its request. */
const MAX_TRACKED_EVENT_IDS = 1_000;

/**
 * A standalone GET SSE stream is long-lived and uncapped, including when the SDK resumes it with a
 * `last-event-id` seen on that stream; every other body is capped at `maxBytes`. A resume whose event id is
 * unknown (never seen, or dropped from the bounded maps) stays capped and ends with a stream error, so an
 * evicted request id can never turn an oversized replay into an uncapped one.
 *
 * An SSE stream answering one request (a POST, or a GET resuming it with `last-event-id`) ends with an error
 * result for that request instead of a stream error: the SDK only reports stream errors to `onerror`, so the call
 * would hang until its timeout, and a resumable server would then replay the whole body over an uncapped GET.
 * A result also stops the SDK from reconnecting. The SDK does not rewrite ids on these resumes, so the request id
 * of a resumed stream is looked up from the event ids seen on its POST stream. An event id seen on the streams of
 * two different requests (the spec asks servers to keep them unique per session) is ambiguous: its resume stays
 * capped but ends with a stream error rather than answering a request that may not be the one being replayed.
 */
export function withMaxResponseBytes(fetchFn: FetchLike, maxBytes: number): FetchLike {
  const requestIdByEventId = new Map<string, string | number | null>(); // null: seen for two different requests
  const standaloneEventIds = new Set<string>();
  const remember = (eventId: string, requestId: string | number | undefined): void => {
    // ponytail: FIFO bound per connection; the oldest ids (long-finished requests, old notifications) go first.
    if (requestId === undefined) {
      standaloneEventIds.delete(eventId);
      standaloneEventIds.add(eventId);
      const oldest = standaloneEventIds.values().next().value;
      if (standaloneEventIds.size > MAX_TRACKED_EVENT_IDS && oldest !== undefined) {
        standaloneEventIds.delete(oldest);
      }
      return;
    }
    const known = requestIdByEventId.get(eventId);
    requestIdByEventId.set(eventId, known === undefined || known === requestId ? requestId : null);
    const oldest = requestIdByEventId.keys().next().value;
    if (requestIdByEventId.size > MAX_TRACKED_EVENT_IDS && oldest !== undefined) {
      requestIdByEventId.delete(oldest);
    }
  };
  return async (url, init) => {
    const response = await fetchFn(url, init);
    const isGet = (init?.method ?? 'GET').toUpperCase() === 'GET';
    const isSse = (response.headers.get('content-type') ?? '').toLowerCase().includes('text/event-stream');
    const lastEventId = isGet ? new Headers(init?.headers).get('last-event-id') : null;
    // An id also seen on a request stream is ambiguous, so its resume stays capped.
    const standalone =
      isGet &&
      isSse &&
      (lastEventId === null || (standaloneEventIds.has(lastEventId) && !requestIdByEventId.has(lastEventId)));
    if (!response.body) {
      return response;
    }
    const requestId = standalone
      ? undefined
      : lastEventId === null
        ? jsonRpcRequestId(init?.body)
        : standaloneEventIds.has(lastEventId)
          ? undefined
          : (requestIdByEventId.get(lastEventId) ?? undefined);
    const limitMessage = `MCP response exceeded max ${String(maxBytes)} bytes`;
    const decoder = new TextDecoder();
    let partialLine = '';
    let seen = 0;
    return new Response(
      response.body.pipeThrough(
        new TransformStream<Uint8Array, Uint8Array>({
          transform(chunk, controller) {
            seen += chunk.byteLength;
            if (standalone || seen <= maxBytes) {
              if (isSse && (standalone || requestId !== undefined)) {
                const lines = (partialLine + decoder.decode(chunk, { stream: true })).split(/\r?\n/);
                partialLine = lines.pop() ?? '';
                for (const line of lines.filter(item => item.startsWith('id:'))) {
                  remember(line.slice(3).trimStart(), requestId);
                }
              }
              controller.enqueue(chunk);
              return;
            }
            getOperationMetrics()?.recordHarnessLimit({ limit: 'mcp_response_bytes' });
            if (!isSse || requestId === undefined) {
              controller.error(new Error(limitMessage));
              return;
            }
            const result = { content: [{ type: 'text', text: limitMessage }], isError: true };
            const event = JSON.stringify({ jsonrpc: '2.0', id: requestId, result });
            // The leading blank line ends any event the cut chunk left half-sent.
            controller.enqueue(new TextEncoder().encode(`\n\nevent: message\ndata: ${event}\n\n`));
            controller.terminate();
          },
        }),
      ),
      { status: response.status, statusText: response.statusText, headers: response.headers },
    );
  };
}

class McpClientWithTimeout extends Client {
  constructor(private readonly requestTimeoutMs: number) {
    super(CLIENT_INFO, { capabilities: {} });
  }

  // SDK Client.request is loosely typed; forward with an explicit timeout.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- MCP SDK request typing
  override request(req: any, schema: any, options?: any): Promise<any> {
    // eslint-disable-next-line @typescript-eslint/no-unsafe-argument -- MCP SDK request typing
    return super.request(req, schema, { ...options, timeout: this.requestTimeoutMs });
  }
}

function createTransport(
  type: RemoteMcpTransportType,
  url: URL,
  headers: Record<string, string>,
  fetchFn: FetchLike,
  sessionId?: string,
): McpTransport {
  const requestInit = { headers };
  if (type === 'streamable-http') {
    return new StreamableHTTPClientTransport(url, {
      requestInit,
      fetch: fetchFn,
      ...(sessionId !== undefined ? { sessionId } : {}),
    });
  }
  // eslint-disable-next-line @typescript-eslint/no-deprecated -- dual-transport probe; see TRANSPORT_PROBE_ORDER
  return new SSEClientTransport(url, { requestInit, fetch: fetchFn });
}

const MAX_CAUSE_DEPTH = 5;

/** The error followed down its `cause` chain (bounded, cycle-safe), so wrapper errors keep the original signal. */
function causeChain(error: unknown): Error[] {
  const chain: Error[] = [];
  let current: unknown = error;
  while (current instanceof Error && chain.length < MAX_CAUSE_DEPTH && !chain.includes(current)) {
    chain.push(current);
    current = current.cause;
  }
  return chain;
}

/**
 * The server rejected our session id. The MCP SDK transports (`StreamableHTTPError`, `SseError`) set a
 * numeric `code` to the HTTP status, and the spec requires 404 for an unknown/expired session, so this
 * reads that code and returns true if it is 404.
 */
export function isSessionExpiredError(error: unknown): boolean {
  return causeChain(error).some(e => 'code' in e && e.code === 404);
}

export function isAuthError(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false;
  }
  if (error instanceof McpConnectionError) {
    return error.statusCode === 401;
  }
  if ('code' in error && error.code === 401) {
    return true;
  }
  return error.message.includes('HTTP 401');
}

/** Inject the active otel trace context so each request propagates its span. */
function stampTraceHeaders(headers: Record<string, string>): void {
  propagation.inject(context.active(), headers);
}

function getTransportSessionId(transport: McpTransport): string | null {
  return transport instanceof StreamableHTTPClientTransport ? (transport.sessionId ?? null) : null;
}

function toConnectError(error: unknown): McpConnectionError {
  if (error instanceof McpConnectionError) {
    return error;
  }
  if (isAuthError(error)) {
    return new McpConnectionError('upstream returned 401 Unauthorized', 401, {
      cause: error,
    });
  }
  const message = error instanceof Error ? error.message : String(error);
  return new McpConnectionError(message, 502, { cause: error });
}

function buildConnection(
  client: McpClientWithTimeout,
  transport: McpTransport,
  transportType: RemoteMcpTransportType,
  headers: Record<string, string>,
  requestOptions: { signal: AbortSignal },
): RemoteMcpConnection {
  return {
    transportType,
    sessionId: getTransportSessionId(transport),
    listTools: async (cursor?: string) => {
      stampTraceHeaders(headers);
      const response = await client.listTools(cursor ? { cursor } : undefined, requestOptions);
      return {
        tools: response.tools,
        nextCursor: response.nextCursor,
        byteLength: jsonByteLength(response),
      };
    },
    callTool: async (callParams: CallToolRequest['params']): Promise<CallToolResult> => {
      stampTraceHeaders(headers);
      return (await client.callTool(callParams, undefined, requestOptions)) as CallToolResult;
    },
    close: async (): Promise<void> => {
      await client.close().catch(() => {
        /* no-op */
      });
    },
  };
}

/**
 * Connect to a remote MCP server, keeping the first transport that connects. `sessionId` is passed to
 * every attempt so a stateful session resumes in place instead of opening a throwaway one.
 *
 * `knownTransportType` is a hint (from a prior connect / persisted state): it's tried first for a fast
 * path, but on failure we still fall back to probing the remaining transports, so a stale or wrong
 * hint (server switched transports, bad resume data) self-heals instead of failing every turn.
 */
export async function connectRemoteMcp(params: {
  url: string;
  headers: Record<string, string>;
  fetch?: RemoteMcpFetch;
  sessionId?: string | undefined;
  knownTransportType?: RemoteMcpTransportType | undefined;
  requestTimeoutMs: number;
  connectTimeoutMs: number;
  maxResponseBytes?: number | undefined;
  signal: AbortSignal;
  onClose?: (() => void) | undefined;
  onError?: ((error: Error) => void) | undefined;
}): Promise<RemoteMcpConnection> {
  const url = new URL(params.url);
  const requestOptions = { signal: params.signal };
  const customFetch = params.fetch;
  const transportFetch: RemoteMcpFetch =
    customFetch === undefined ? mcpSsrfFetch : (input, init) => customFetch(input, { ...init, redirect: 'manual' });
  const candidates = params.knownTransportType
    ? [params.knownTransportType, ...TRANSPORT_PROBE_ORDER.filter(t => t !== params.knownTransportType)]
    : TRANSPORT_PROBE_ORDER;
  const failures: { transport: RemoteMcpTransportType; error: string }[] = [];

  for (const transportType of candidates) {
    // A fresh wrapper per probe, so event ids read by a failed probe cannot mark a later transport's resume standalone.
    const fetchFn = withMaxResponseBytes(transportFetch, params.maxResponseBytes ?? DEFAULT_MAX_MCP_RESPONSE_BYTES);
    const transport = createTransport(transportType, url, params.headers, fetchFn, params.sessionId);
    const client = new McpClientWithTimeout(params.requestTimeoutMs);
    // withTimeout races client.connect() and does not abort it, so timed-out connects can leak
    // sockets until GC. Abort this controller on timeout so the handshake is cancelled.
    // AbortSignal.timeout cannot be cleared, and the SDK keeps the signal on initialize, so it
    // would still fire connectTimeoutMs later and cancel the live client.
    const timeout = new AbortController();
    const connectOptions = { signal: AbortSignal.any([params.signal, timeout.signal]) };
    try {
      stampTraceHeaders(params.headers);
      await withTimeout(
        // Concrete transports use sessionId: string|undefined; Transport uses an optional
        // property — exactOptionalPropertyTypes rejects assignability without this cast.
        client.connect(transport as Parameters<Client['connect']>[0], connectOptions),
        params.connectTimeoutMs,
        transportType,
      );
    } catch (error) {
      timeout.abort();
      await client.close().catch(() => {
        /* no-op */
      });
      if (isAuthError(error)) {
        throw toConnectError(error);
      }
      // A session-expired error means the transport is right but the session is stale: surface it so
      // the caller reconnects fresh instead of falling through to a different transport.
      if (params.sessionId && isSessionExpiredError(error)) {
        throw toConnectError(error);
      }
      failures.push({ transport: transportType, error: error instanceof Error ? error.message.trim() : String(error) });
      continue;
    }

    // Set on the client (not the transport) so the SDK's own onclose/onerror cleanup still runs; the
    // SDK invokes these from inside it. Only wired on the kept connection, so failed attempts stay quiet.
    client.onclose = () => params.onClose?.();
    client.onerror = error => params.onError?.(error);
    return buildConnection(client, transport, transportType, params.headers, requestOptions);
  }

  throw new McpConnectionError(`failed to connect (tried ${candidates.join(', ')}): ${JSON.stringify(failures)}`, 502);
}
