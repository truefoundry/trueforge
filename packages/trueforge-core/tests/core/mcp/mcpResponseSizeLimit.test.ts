import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import http from 'node:http';
import { connectRemoteMcp, withMaxResponseBytes } from '../../../src/core/mcp/remoteMcpClient';

function bigResult(id: unknown): string {
  return JSON.stringify({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: 'x'.repeat(5_000) }] } });
}

/**
 * A resumable Streamable HTTP server: tools/call answers over SSE with `toolsCallStream`, and a GET carrying
 * `last-event-id` replays an oversized result for that call, as a server with an event store does. Calls the tool through a client capped at 1000 bytes.
 */
async function callToolAgainst(
  toolsCallStream: (id: unknown) => string,
): Promise<{ result: CallToolResult; elapsedMs: number; replays: number }> {
  let replays = 0;
  let toolsCallId: unknown;
  const server = http.createServer((req, res) => {
    if (req.method === 'GET') {
      if (req.headers['last-event-id'] === undefined) {
        res.writeHead(405).end();
        return;
      }
      replays += 1;
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end(`id: e2\ndata: ${bigResult(toolsCallId)}\n\n`);
      return;
    }
    let body = '';
    req.on('data', (chunk: Buffer) => (body += chunk.toString()));
    req.on('end', () => {
      const message = JSON.parse(body) as { id?: number; method: string };
      if (message.id === undefined) {
        res.writeHead(202).end();
      } else if (message.method === 'initialize') {
        res.writeHead(200, { 'content-type': 'application/json', 'mcp-session-id': 's1' });
        res.end(
          JSON.stringify({
            jsonrpc: '2.0',
            id: message.id,
            result: {
              protocolVersion: '2025-06-18',
              capabilities: { tools: {} },
              serverInfo: { name: 's', version: '1' },
            },
          }),
        );
      } else {
        toolsCallId = message.id;
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.end(toolsCallStream(message.id));
      }
    });
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('expected a TCP address');
  }
  const connection = await connectRemoteMcp({
    url: `http://127.0.0.1:${String(address.port)}/mcp`,
    headers: {},
    fetch,
    knownTransportType: 'streamable-http',
    requestTimeoutMs: 3_000,
    connectTimeoutMs: 3_000,
    maxResponseBytes: 1_000,
    signal: new AbortController().signal,
  });
  try {
    const startedAt = Date.now();
    const result = await connection.callTool({ name: 'big', arguments: {} });
    return { result, elapsedMs: Date.now() - startedAt, replays };
  } finally {
    await connection.close();
    await new Promise(resolve => server.close(resolve));
  }
}

function streamOf(bytes: Uint8Array): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });
}

describe('withMaxResponseBytes', () => {
  it('aborts when the body exceeds max', async () => {
    const fetchFn = withMaxResponseBytes(async () => new Response(streamOf(new Uint8Array(80))), 50);
    const response = await fetchFn('https://mcp.example.com', { method: 'POST' });

    await expect(response.arrayBuffer()).rejects.toThrow(/exceeded max 50 bytes/);
  });

  it('passes through a body at or under the max', async () => {
    const fetchFn = withMaxResponseBytes(async () => new Response(streamOf(new Uint8Array(50))), 50);
    const response = await fetchFn('https://mcp.example.com', { method: 'POST' });

    expect((await response.arrayBuffer()).byteLength).toBe(50);
  });

  it('does not cap GET text/event-stream bodies', async () => {
    const fetchFn = withMaxResponseBytes(
      async () => new Response(streamOf(new Uint8Array(80)), { headers: { 'content-type': 'text/event-stream' } }),
      50,
    );
    const response = await fetchFn('https://mcp.example.com', { method: 'GET' });

    expect((await response.arrayBuffer()).byteLength).toBe(80);
  });

  it('fails an oversized SSE tool result immediately without replaying it', async () => {
    const { result, elapsedMs, replays } = await callToolAgainst(
      id => `id: e1\ndata: \n\nid: e2\ndata: ${bigResult(id)}\n\n`,
    );

    expect(elapsedMs).toBeLessThan(1_000);
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.content)).toContain('exceeded max 1000 bytes');
    expect(replays).toBe(0);
  });

  it('caps a result replayed over a resumed GET stream', async () => {
    const { result, replays } = await callToolAgainst(() => 'id: e1\ndata: \n\n');

    expect(replays).toBe(1);
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.content)).toContain('exceeded max 1000 bytes');
  });

  it('does not cap a resumed standalone GET stream', async () => {
    let next = new Response(streamOf(new TextEncoder().encode('id: n7\ndata: \n\n')), {
      headers: { 'content-type': 'text/event-stream' },
    });
    const fetchFn = withMaxResponseBytes(async () => next, 50);
    await (await fetchFn('https://mcp.example.com', { method: 'GET' })).text();

    next = new Response(streamOf(new Uint8Array(80)), { headers: { 'content-type': 'text/event-stream' } });
    const response = await fetchFn('https://mcp.example.com', { method: 'GET', headers: { 'last-event-id': 'n7' } });

    expect((await response.arrayBuffer()).byteLength).toBe(80);
  });

  it('keeps capping a resume whose event id is unknown, e.g. dropped from the bounded map', async () => {
    const fetchFn = withMaxResponseBytes(
      async () => new Response(streamOf(new Uint8Array(80)), { headers: { 'content-type': 'text/event-stream' } }),
      50,
    );
    const resumed = await fetchFn('https://mcp.example.com', { method: 'GET', headers: { 'last-event-id': 'gone' } });

    await expect(resumed.arrayBuffer()).rejects.toThrow(/exceeded max 50 bytes/);
  });

  it('keeps capping a resume whose event id was seen on both a request stream and the standalone stream', async () => {
    const sse = (text: string): Response =>
      new Response(streamOf(new TextEncoder().encode(text)), { headers: { 'content-type': 'text/event-stream' } });
    let next = sse('id: shared\ndata: \n\n');
    const fetchFn = withMaxResponseBytes(async () => next, 50);
    await (
      await fetchFn('https://mcp.example.com', {
        method: 'POST',
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call' }),
      })
    ).text();
    next = sse('id: shared\ndata: \n\n');
    await (await fetchFn('https://mcp.example.com', { method: 'GET' })).text();

    next = sse('x'.repeat(80));
    const resumed = await fetchFn('https://mcp.example.com', { method: 'GET', headers: { 'last-event-id': 'shared' } });
    await expect(resumed.text()).rejects.toThrow(/exceeded max 50 bytes/);
  });

  it('ends an ambiguous resume with a stream error instead of answering the wrong request', async () => {
    const sse = (text: string): Response =>
      new Response(streamOf(new TextEncoder().encode(text)), { headers: { 'content-type': 'text/event-stream' } });
    const post = (id: number): RequestInit => ({
      method: 'POST',
      body: JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call' }),
    });
    let next = sse('id: dup\ndata: \n\n');
    const fetchFn = withMaxResponseBytes(async () => next, 50);
    await (await fetchFn('https://mcp.example.com', post(1))).text();
    next = sse('id: dup\ndata: \n\n');
    await (await fetchFn('https://mcp.example.com', post(2))).text();

    next = sse('x'.repeat(80));
    const resumed = await fetchFn('https://mcp.example.com', { method: 'GET', headers: { 'last-event-id': 'dup' } });
    await expect(resumed.text()).rejects.toThrow(/exceeded max 50 bytes/);
  });
});
