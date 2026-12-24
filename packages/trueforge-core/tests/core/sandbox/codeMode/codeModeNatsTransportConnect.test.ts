import { createServer, type Server } from 'node:http';
import { WebSocketServer } from 'ws';
import { CodeModeDispatcher } from '../../../../src/core/sandbox/codeMode/CodeModeDispatcher';
import { CodeModeNatsTransport } from '../../../../src/core/sandbox/codeMode/nats/CodeModeNatsTransport';
import { makeSilentLogger } from '../../harnessMocks';

const SERVER_INFO = {
  server_id: 'test',
  server_name: 'test',
  version: '2.10.0',
  proto: 1,
  host: '127.0.0.1',
  port: 0,
  headers: true,
  max_payload: 1048576,
};

async function startFlakyNatsServer(rejectUpgrades: number): Promise<{
  url: string;
  upgradeAttempts: () => number;
  lastAuthorization: () => string | undefined;
  close: () => Promise<void>;
}> {
  let attempts = 0;
  let lastAuthorization: string | undefined;
  const wss = new WebSocketServer({ noServer: true });
  wss.on('connection', socket => {
    socket.send(Buffer.from(`INFO ${JSON.stringify(SERVER_INFO)}\r\n`));
    socket.on('message', data => {
      if (data.toString().includes('PING')) {
        socket.send(Buffer.from('PONG\r\n'));
      }
    });
  });

  const server: Server = createServer();
  server.on('upgrade', (request, socket, head) => {
    attempts += 1;
    lastAuthorization = request.headers.authorization;
    if (attempts <= rejectUpgrades) {
      socket.end('HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n');
      return;
    }
    wss.handleUpgrade(request, socket, head, ws => {
      wss.emit('connection', ws, request);
    });
  });

  await new Promise<void>(resolve => {
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('expected a TCP listen address');
  }
  return {
    url: `ws://127.0.0.1:${String(address.port)}`,
    upgradeAttempts: () => attempts,
    lastAuthorization: () => lastAuthorization,
    close: () =>
      new Promise<void>(done => {
        wss.close();
        server.close(() => {
          done();
        });
      }),
  };
}

describe('CodeModeNatsTransport connect', () => {
  it('keeps retrying past a sandbox NATS warm-up that answers 502', async () => {
    const logger = makeSilentLogger();
    const natsServer = await startFlakyNatsServer(4);
    const transport = new CodeModeNatsTransport({
      resolveHostUrl: () => Promise.resolve(natsServer.url),
      logger,
      mcpClientInstall: { remotePath: '/opt/tf/mcp-client/mcp_client.py' },
    });

    try {
      const { env } = await transport.start({
        codeModeDispatcher: new CodeModeDispatcher({ toolSets: [], logger }),
        sandboxId: 'test-tenant.sandbox-1',
        requestTimeoutSeconds: 120,
      });

      expect(env['TFY_NATS_SUBJECT_PREFIX']).toMatch(/^sandbox\.bridge\./);
      expect(natsServer.upgradeAttempts()).toBe(5);
      expect(natsServer.lastAuthorization()).toBeUndefined();
    } finally {
      await transport.stop();
      await natsServer.close();
    }
  }, 20_000);

  it('sends Authorization on the websocket upgrade when headers are set', async () => {
    const logger = makeSilentLogger();
    const natsServer = await startFlakyNatsServer(0);
    const transport = new CodeModeNatsTransport({
      resolveHostUrl: () => Promise.resolve(natsServer.url),
      headers: { Authorization: 'Bearer sandbox-token' },
      logger,
      mcpClientInstall: { remotePath: '/opt/tf/mcp-client/mcp_client.py' },
    });

    try {
      await transport.start({
        codeModeDispatcher: new CodeModeDispatcher({ toolSets: [], logger }),
        sandboxId: 'test-tenant.sandbox-1',
        requestTimeoutSeconds: 120,
      });
      expect(natsServer.lastAuthorization()).toBe('Bearer sandbox-token');
    } finally {
      await transport.stop();
      await natsServer.close();
    }
  });
});
