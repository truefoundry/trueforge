import { OpenAPIHono } from '@hono/zod-openapi';
import {
  AgentSpecSchema,
  CancellationReason,
  Sessions,
  TurnNotFoundError,
  type CreateTurnUserMessage,
  type TurnStreamingEvent,
} from '@truefoundry/trueforge-core/agent-session';
import { attachmentObjectKey, type IObjectStore } from '@truefoundry/trueforge-core/core';
import { RequestReplyRouter } from '@truefoundry/trueforge-core/request-reply';
import type { Kysely } from 'kysely';
import { createLogger } from 'winston';
import { createEmptyAgentThreadMetrics } from '../../../../trueforge-core/src/core/runtime/metrics';
import {
  makeCancelledTurnState,
  makeCreateTurnInput,
  makeModelMessageEvent,
  makePausedTurnState,
  makeTurnCreatedEvent,
  makeTurnDoneEvent,
  makeTurnUpdateEvent,
  TEST_ACTIVE_EXECUTOR_ID,
} from '../../../../trueforge-core/tests/agent-session/testHelpers';
import {
  createTurnsRouter,
  deriveSessionTitle,
  headersForwardedWithTurnEvents,
  prepareStoredAttachments,
  turnStreamId,
} from '../../../src/apis/turns';
import type { ArtifactResolvedUserMessage } from '../../../src/artifacts/turnArtifacts';
import { TrueForgeAuthorizer, type Authorizer } from '../../../src/auth/authorizer';
import { STANDALONE_REQUEST_CONTEXT } from '../../../src/auth/identity';
import { EmptyCapabilitiesStore } from '../../../src/db/capabilitiesStore';
import { McpServerWithAuthStore } from '../../../src/db/McpServerWithAuthStore';
import { migrateSqliteToLatest } from '../../../src/db/migrateSqlite';
import { SqliteAccessControlStore } from '../../../src/db/sqlite/access-control-store/SqliteAccessControlStore';
import { SqliteAgentStore } from '../../../src/db/sqlite/agent-store/SqliteAgentStore';
import { SqliteChannelStore } from '../../../src/db/sqlite/channel-store/SqliteChannelStore';
import { createSqliteDb } from '../../../src/db/sqlite/client';
import { SqliteConfigurationStore } from '../../../src/db/sqlite/configuration-store/SqliteConfigurationStore';
import { SqliteMcpServerStore } from '../../../src/db/sqlite/mcp-server-store/SqliteMcpServerStore';
import { SqliteModelProviderStore } from '../../../src/db/sqlite/model-provider-store/SqliteModelProviderStore';
import { SqliteSandboxEnvironmentStore } from '../../../src/db/sqlite/sandbox-environment-store/SqliteSandboxEnvironmentStore';
import { SqliteSandboxProviderStore } from '../../../src/db/sqlite/sandbox-provider-store/SqliteSandboxProviderStore';
import { SqliteSessionStore } from '../../../src/db/sqlite/session-store/SqliteSessionStore';
import { SqliteSkillStore } from '../../../src/db/sqlite/skill-store/SqliteSkillStore';
import { SqliteOAuthTokenStore } from '../../../src/db/sqlite/token-store/SqliteOAuthTokenStore';
import type { Database } from '../../../src/db/sqlite/types';
import { SqliteWebSearchProviderStore } from '../../../src/db/sqlite/web-search-provider-store/SqliteWebSearchProviderStore';
import { runWithLogContext } from '../../../src/logger';
import { ActiveTurnRegistry } from '../../../src/runtime/activeTurns';
import { EventSubscriptionRegistry } from '../../../src/runtime/event-subscription/index.js';
import { noModelRouting } from '../modelRoutingHelpers';

function mcpServerStoreWithAuth(db: Kysely<Database>, tokenStore: SqliteOAuthTokenStore) {
  return new McpServerWithAuthStore({
    store: new SqliteMcpServerStore(db),
    tokenStore,
    clientName: 'test-client',
  });
}

function turnExecutionStores(db: Kysely<Database>, tokenStore: SqliteOAuthTokenStore) {
  return {
    agentStore: new SqliteAgentStore(db),
    capabilitiesStore: new EmptyCapabilitiesStore(),
    modelProviderStore: new SqliteModelProviderStore(db),
    mcpServerStore: mcpServerStoreWithAuth(db, tokenStore),
    skillStore: new SqliteSkillStore(db),
    sandboxProviderStore: new SqliteSandboxProviderStore(db),
    webSearchProviderStore: new SqliteWebSearchProviderStore(db),
    configurationStore: new SqliteConfigurationStore(db),
    memory: undefined,
  };
}

/** Valid create-turn body; `input` is required. */
function createTurnBody(overrides: { stream?: boolean } = {}): {
  input: CreateTurnUserMessage[];
  stream?: boolean;
} {
  return {
    input: [{ type: 'user.message', content: 'hello' }],
    ...overrides,
  };
}

function objectStore(input: {
  putObject?: IObjectStore['putObject'];
  headObject?: IObjectStore['headObject'];
  deleteObject?: IObjectStore['deleteObject'];
}): IObjectStore {
  return {
    putObject: input.putObject ?? (() => Promise.resolve()),
    headObject: input.headObject ?? (() => Promise.resolve(undefined)),
    getObject: () => Promise.resolve(undefined),
    deleteObject: input.deleteObject ?? (() => Promise.resolve()),
    presignPut: () => Promise.resolve({ url: 'https://example.test/put', headers: {} }),
    presignGet: () => Promise.resolve('https://example.test/get'),
    listObjects: () => Promise.resolve([]),
    deleteObjects: () => Promise.resolve(),
  };
}

function fileDataUri(size: number): string {
  return `data:application/octet-stream;base64,${Buffer.alloc(size, 1).toString('base64')}`;
}

describe('turns', () => {
  describe('stored attachment preparation', () => {
    it('keeps every file inline when their total size equals the threshold', async () => {
      const putObject: IObjectStore['putObject'] = jest.fn(() => Promise.resolve());
      const messages = [
        {
          type: 'user.message',
          content: [{ type: 'file', name: 'first.bin', data: fileDataUri(40_000) }],
        },
        {
          type: 'user.message',
          content: [{ type: 'file', name: 'second.bin', data: fileDataUri(62_400) }],
        },
      ] satisfies ArtifactResolvedUserMessage[];

      const result = await prepareStoredAttachments({
        messages,
        objectStore: objectStore({ putObject }),
        tenant_id: 'tenant-1',
        session_id: 'session-1',
        writes_enabled: true,
        inline_max_bytes: 102_400,
      });

      expect(result).toEqual(messages);
      expect(putObject).not.toHaveBeenCalled();
    });

    it('uploads every file when their total size is one byte over the threshold', async () => {
      const putObject: IObjectStore['putObject'] = jest.fn(() => Promise.resolve());
      const result = await prepareStoredAttachments({
        messages: [
          {
            type: 'user.message',
            content: [
              { type: 'file', name: 'small.bin', data: fileDataUri(1) },
              { type: 'text', text: 'between files' },
              { type: 'file', name: 'large.bin', data: fileDataUri(102_400) },
            ],
          },
        ],
        objectStore: objectStore({ putObject }),
        tenant_id: 'tenant-1',
        session_id: 'session-1',
        writes_enabled: true,
        inline_max_bytes: 102_400,
      });

      expect(result?.[0]?.content).toEqual([
        expect.objectContaining({
          type: 'attachment',
          name: 'small.bin',
          mime_type: 'application/octet-stream',
          size_bytes: 1,
        }),
        { type: 'text', text: 'between files' },
        expect.objectContaining({
          type: 'attachment',
          name: 'large.bin',
          mime_type: 'application/octet-stream',
          size_bytes: 102_400,
        }),
      ]);
      expect(putObject).toHaveBeenCalledTimes(2);
      expect(putObject).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({
          body: expect.any(Uint8Array),
          content_type: 'application/octet-stream',
          metadata: { name_b64: Buffer.from('small.bin').toString('base64') },
        }),
      );
    });

    it.each([
      ['writes disabled', false, objectStore({})],
      ['object storage unavailable', true, undefined],
    ])('keeps files inline when %s', async (_label, writesEnabled, store) => {
      const message = {
        type: 'user.message',
        content: [{ type: 'file', name: 'large.bin', data: fileDataUri(102_401) }],
      } satisfies ArtifactResolvedUserMessage;

      await expect(
        prepareStoredAttachments({
          messages: [message],
          objectStore: store,
          tenant_id: 'tenant-1',
          session_id: 'session-1',
          writes_enabled: writesEnabled,
          inline_max_bytes: 102_400,
        }),
      ).resolves.toEqual([message]);
    });

    it('reuses only metadata read through the session-scoped resolver', async () => {
      const headObject: IObjectStore['headObject'] = jest.fn(() =>
        Promise.resolve({
          size_bytes: 42,
          content_type: 'image/png',
          metadata: { name_b64: Buffer.from('trusted.png').toString('base64') },
        }),
      );

      const result = await prepareStoredAttachments({
        messages: [
          {
            type: 'user.message',
            content: [{ type: 'attachment', attachment_id: 'attachment-1' }],
          },
        ],
        objectStore: objectStore({ headObject }),
        tenant_id: 'tenant-1',
        session_id: 'session-1',
        writes_enabled: false,
        inline_max_bytes: 102_400,
      });

      expect(result?.[0]?.content).toEqual([
        {
          type: 'attachment',
          attachment_id: 'attachment-1',
          name: 'trusted.png',
          mime_type: 'image/png',
          size_bytes: 42,
        },
      ]);
      expect(headObject).toHaveBeenCalledWith({
        relative_path: attachmentObjectKey({
          tenant_id: 'tenant-1',
          session_id: 'session-1',
          attachment_id: 'attachment-1',
        }),
      });
    });

    it('uploads no more than three files concurrently', async () => {
      let activeUploads = 0;
      let maxActiveUploads = 0;
      const releases: (() => void)[] = [];
      const putObject: IObjectStore['putObject'] = jest.fn(
        () =>
          new Promise<void>(resolve => {
            activeUploads += 1;
            maxActiveUploads = Math.max(maxActiveUploads, activeUploads);
            releases.push(() => {
              activeUploads -= 1;
              resolve();
            });
          }),
      );

      const preparation = prepareStoredAttachments({
        messages: [
          {
            type: 'user.message',
            content: Array.from({ length: 5 }, (_, index) => ({
              type: 'file' as const,
              name: `file-${String(index)}.bin`,
              data: fileDataUri(1),
            })),
          },
        ],
        objectStore: objectStore({ putObject }),
        tenant_id: 'tenant-1',
        session_id: 'session-1',
        writes_enabled: true,
        inline_max_bytes: 1,
      });

      expect(putObject).toHaveBeenCalledTimes(3);
      expect(activeUploads).toBe(3);
      releases.shift()?.();
      await Promise.resolve();
      expect(putObject).toHaveBeenCalledTimes(4);
      releases.shift()?.();
      await Promise.resolve();
      expect(putObject).toHaveBeenCalledTimes(5);
      for (const release of releases) {
        release();
      }

      await expect(preparation).resolves.toHaveLength(1);
      expect(maxActiveUploads).toBe(3);
    });

    it('propagates upload failure without deleting uploaded objects', async () => {
      let uploadCount = 0;
      const putObject: IObjectStore['putObject'] = jest.fn(() => {
        uploadCount += 1;
        return uploadCount === 1 ? Promise.resolve() : Promise.reject(new Error('upload failed'));
      });
      const deleteObject: IObjectStore['deleteObject'] = jest.fn(() => Promise.resolve());

      await expect(
        prepareStoredAttachments({
          messages: [
            {
              type: 'user.message',
              content: [
                { type: 'file', name: 'first.bin', data: fileDataUri(2) },
                { type: 'file', name: 'second.bin', data: fileDataUri(2) },
              ],
            },
          ],
          objectStore: objectStore({ putObject, deleteObject }),
          tenant_id: 'tenant-1',
          session_id: 'session-1',
          writes_enabled: true,
          inline_max_bytes: 1,
        }),
      ).rejects.toThrow('upload failed');

      expect(deleteObject).not.toHaveBeenCalled();
    });
  });

  it('forwards only turn-resource headers to the owning replica', () => {
    expect(
      headersForwardedWithTurnEvents({
        Authorization: 'Bearer secret',
        Cookie: 'session=1',
        'X-Tfg-Tools': '[]',
        'x-tfy-metadata': '{"a":"b"}',
        'x-request-id': 'req',
      }),
    ).toEqual({
      'X-Tfg-Tools': '[]',
      'x-tfy-metadata': '{"a":"b"}',
    });
    expect(headersForwardedWithTurnEvents({ Authorization: 'Bearer secret' })).toBeUndefined();
    expect(headersForwardedWithTurnEvents(undefined)).toBeUndefined();
  });

  it('namespaces turn stream ids under tfg', () => {
    expect(turnStreamId('ten', 'sess', 'turn1')).toBe('tfg:agent:turn:ten:sess:turn1:stream');
  });

  describe('deriveSessionTitle', () => {
    function userMessage(content: string): CreateTurnUserMessage[] {
      return [{ type: 'user.message', content }];
    }

    it('caps long titles at 50 characters', () => {
      expect(deriveSessionTitle(userMessage('x'.repeat(200)))).toBe('x'.repeat(50));
    });

    it('returns short titles unchanged', () => {
      expect(deriveSessionTitle(userMessage('hello world'))).toBe('hello world');
    });

    it('returns undefined when no usable text is present', () => {
      expect(deriveSessionTitle(undefined)).toBeUndefined();
      expect(deriveSessionTitle([])).toBeUndefined();
      expect(deriveSessionTitle(userMessage('   '))).toBeUndefined();
    });

    it('keeps an emoji pair fully inside the cap', () => {
      const text = `${'b'.repeat(48)}😀`;
      expect(deriveSessionTitle(userMessage(text))).toBe(text);
    });

    it('backs off when the cap would split a surrogate pair', () => {
      const title = deriveSessionTitle(userMessage(`${'a'.repeat(49)}😀 and more`));
      expect(title).toBe('a'.repeat(49));
    });

    it('drops a skin-tone cluster that would cross the cap instead of keeping its base', () => {
      const title = deriveSessionTitle(userMessage(`${'x'.repeat(48)}👋🏽 and more`));
      expect(title).toBe('x'.repeat(48));
    });

    it('keeps a skin-tone cluster that fits exactly inside the cap', () => {
      const text = `${'y'.repeat(46)}👋🏽`;
      expect(deriveSessionTitle(userMessage(text))).toBe(text);
    });

    it('drops a ZWJ sequence that would cross the cap', () => {
      const title = deriveSessionTitle(userMessage(`${'z'.repeat(44)}👨‍👩‍👧‍👦 and more`));
      expect(title).toBe('z'.repeat(44));
    });

    it('returns undefined when a single cluster exceeds the cap', () => {
      expect(deriveSessionTitle(userMessage(`e${'\u0301'.repeat(60)}`))).toBeUndefined();
    });
  });

  describe('turn ownership', () => {
    it('returns 403 for all turn routes when the caller is not the session creator', async () => {
      const db = createSqliteDb(':memory:');
      await migrateSqliteToLatest(db);
      const sessionStore = new SqliteSessionStore(db);
      const sessions = new Sessions({ sessionStore });

      await sessionStore.createSession({
        tenant_id: 'default',
        session_id: 's1',
        created_by_subject: { subject_id: 'someone-else', subject_type: 'user', subject_display_name: 'someone-else' },
        agent: {
          type: 'inline',
          spec: AgentSpecSchema.parse({
            model: { type: 'fixed', name: 'test-provider/test-model' },
            instructions: 'test',
          }),
        },
        custom: null,
        metadata: {},
        external_id: null,
        source: null,
      });

      const tokenStore = new SqliteOAuthTokenStore(db);
      const app = new OpenAPIHono();
      app.route(
        '/',
        createTurnsRouter({
          resolveModelRouting: noModelRouting,
          activeTurns: new ActiveTurnRegistry({ logger: createLogger({ silent: true }) }),
          authorizer: new TrueForgeAuthorizer(),
          eventSubscriptions: new EventSubscriptionRegistry(undefined),
          logger: createLogger({ silent: true }),
          requestReplyRouter: new RequestReplyRouter(),
          resolveAgentStore: () => new SqliteAgentStore(db),
          resolveRequestContext: () => STANDALONE_REQUEST_CONTEXT,
          resolveTurnExecutionStores: () => Promise.resolve(turnExecutionStores(db, tokenStore)),
          sandboxEnvironmentStore: new SqliteSandboxEnvironmentStore(db),
          sandboxProviderStore: new SqliteSandboxProviderStore(db),
          sessions,
          channelStore: new SqliteChannelStore(db),
          sessionStore,
          accessControlStore: new SqliteAccessControlStore(db),
        }),
      );

      const forbiddenAccess = { error: { message: 'Only the session creator can access this session' } };

      const createResponse = await app.request('/s1/turns', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(createTurnBody({ stream: false })),
      });
      expect(createResponse.status).toBe(403);
      expect(await createResponse.json()).toEqual({
        error: { message: 'Only the session creator can create turns' },
      });

      const listResponse = await app.request('/s1/turns');
      expect(listResponse.status).toBe(403);
      expect(await listResponse.json()).toEqual(forbiddenAccess);

      const getResponse = await app.request('/s1/turns/any-turn');
      expect(getResponse.status).toBe(403);
      expect(await getResponse.json()).toEqual(forbiddenAccess);

      const attachmentResponse = await app.request('/s1/attachments/att-1/content');
      expect(attachmentResponse.status).toBe(403);
      expect(await attachmentResponse.json()).toEqual(forbiddenAccess);

      const eventsResponse = await app.request('/s1/turns/any-turn/events');
      expect(eventsResponse.status).toBe(403);
      expect(await eventsResponse.json()).toEqual(forbiddenAccess);

      const createEventsResponse = await app.request('/s1/turns/any-turn/events', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          events: [
            {
              type: 'user.tool_approval',
              thread_id: 'main',
              tool_call_id: 'tc-1',
              approval: { status: 'allow' },
            },
          ],
        }),
      });
      expect(createEventsResponse.status).toBe(403);
      expect(await createEventsResponse.json()).toEqual(forbiddenAccess);

      const subscribeResponse = await app.request('/s1/turns/any-turn/subscribe');
      expect(subscribeResponse.status).toBe(403);
      expect(await subscribeResponse.json()).toEqual(forbiddenAccess);

      const downloadResponse = await app.request(
        `/s1/turns/any-turn/download-sandbox-file?path=${encodeURIComponent('/workspace/report.pdf')}`,
      );
      expect(downloadResponse.status).toBe(403);
      expect(await downloadResponse.json()).toEqual(forbiddenAccess);
    });

    it('serves session-authorized raster attachments with immutable response headers', async () => {
      const db = createSqliteDb(':memory:');
      await migrateSqliteToLatest(db);
      const sessionStore = new SqliteSessionStore(db);
      const sessions = new Sessions({ sessionStore });
      await sessionStore.createSession({
        tenant_id: 'default',
        session_id: 's1',
        created_by_subject: {
          subject_id: STANDALONE_REQUEST_CONTEXT.subject.id,
          subject_type: STANDALONE_REQUEST_CONTEXT.subject.type,
          subject_display_name: STANDALONE_REQUEST_CONTEXT.subject.display_name,
        },
        agent: {
          type: 'inline',
          spec: AgentSpecSchema.parse({ model: { type: 'fixed', name: 'test-provider/test-model' } }),
        },
        custom: null,
        metadata: {},
        external_id: null,
        source: null,
      });

      const getObject: IObjectStore['getObject'] = jest.fn(() =>
        Promise.resolve({
          body: new Uint8Array([1, 2, 3]),
          size_bytes: 3,
          content_type: 'image/png',
          metadata: {},
        }),
      );
      const objectStore: IObjectStore = {
        putObject: () => Promise.resolve(),
        headObject: () => Promise.resolve(undefined),
        getObject,
        deleteObject: () => Promise.resolve(),
        presignPut: () => Promise.resolve({ url: 'https://example.test/put', headers: {} }),
        presignGet: () => Promise.resolve('https://example.test/get'),
        listObjects: () => Promise.resolve([]),
        deleteObjects: () => Promise.resolve(),
      };
      const tokenStore = new SqliteOAuthTokenStore(db);
      const app = new OpenAPIHono();
      app.route(
        '/',
        createTurnsRouter({
          resolveModelRouting: noModelRouting,
          activeTurns: new ActiveTurnRegistry({ logger: createLogger({ silent: true }) }),
          authorizer: new TrueForgeAuthorizer(),
          eventSubscriptions: new EventSubscriptionRegistry(undefined),
          logger: createLogger({ silent: true }),
          requestReplyRouter: new RequestReplyRouter(),
          resolveAgentStore: () => new SqliteAgentStore(db),
          resolveRequestContext: () => STANDALONE_REQUEST_CONTEXT,
          resolveTurnExecutionStores: () => Promise.resolve(turnExecutionStores(db, tokenStore)),
          resolveObjectStore: () => objectStore,
          sandboxEnvironmentStore: new SqliteSandboxEnvironmentStore(db),
          sandboxProviderStore: new SqliteSandboxProviderStore(db),
          sessions,
          sessionStore,
          accessControlStore: new SqliteAccessControlStore(db),
        }),
      );

      const response = await app.request('/s1/attachments/att-1/content');

      expect(response.status).toBe(200);
      expect(new Uint8Array(await response.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
      expect(response.headers.get('cache-control')).toBe('private, max-age=31536000, immutable');
      expect(response.headers.get('content-length')).toBe('3');
      expect(response.headers.get('content-disposition')).toBe('inline; filename="att-1"');
      expect(response.headers.get('content-security-policy')).toBe('sandbox');
      expect(response.headers.get('x-content-type-options')).toBe('nosniff');
      expect(getObject).toHaveBeenCalledWith({
        relative_path: attachmentObjectKey({
          tenant_id: 'default',
          session_id: 's1',
          attachment_id: 'att-1',
        }),
        max_bytes: 25 * 1024 * 1024,
      });

      const invalidResponse = await app.request('/s1/attachments/bad%5Cid/content');

      expect(invalidResponse.status).toBe(400);
      expect(getObject).toHaveBeenCalledTimes(1);
    });

    it('lets an agent manager use read routes but keeps create-turn and sandbox download creator-only', async () => {
      const db = createSqliteDb(':memory:');
      await migrateSqliteToLatest(db);
      const sessionStore = new SqliteSessionStore(db);
      const agentStore = new SqliteAgentStore(db);
      const agent = await agentStore.createAgent({
        tenant_id: 'default',
        name: 'managed-agent',
        description: 'Test agent.',
        manifest: AgentSpecSchema.parse({ model: { type: 'fixed', name: 'test-provider/test-model' } }),
        external_id: 'managed-agent-external',
        created_by_subject: { subject_id: 'owner', subject_type: 'user', subject_display_name: 'Owner' },
      });
      await sessionStore.createSession({
        tenant_id: 'default',
        session_id: 'managed-session',
        created_by_subject: { subject_id: 'owner', subject_type: 'user', subject_display_name: 'Owner' },
        agent: { type: 'reference', id: agent.id, name: agent.name },
        custom: null,
        metadata: {},
        external_id: null,
        source: null,
      });
      const app = new OpenAPIHono();
      app.route(
        '/',
        createTurnsRouter({
          resolveModelRouting: noModelRouting,
          accessControlStore: new SqliteAccessControlStore(db),
          activeTurns: new ActiveTurnRegistry({ logger: createLogger({ silent: true }) }),
          authorizer: {
            listAgentAccess: input =>
              Promise.resolve(
                input.action === 'manage'
                  ? { kind: 'agent_external_ids', agent_external_ids: ['managed-agent-external'] }
                  : { kind: 'agent_external_ids', agent_external_ids: [] },
              ),
            canAccessAgent: () => Promise.resolve(false),
            getPermissions: async ({ resourceType, resourceIds }) => ({
              type: resourceType,
              permissions: Object.fromEntries(resourceIds.map(id => [id, []])),
            }),
          },
          eventSubscriptions: new EventSubscriptionRegistry(undefined),
          logger: createLogger({ silent: true }),
          requestReplyRouter: new RequestReplyRouter(),
          resolveAgentStore: () => agentStore,
          resolveRequestContext: () => STANDALONE_REQUEST_CONTEXT,
          resolveTurnExecutionStores: () => Promise.resolve(turnExecutionStores(db, new SqliteOAuthTokenStore(db))),
          sandboxEnvironmentStore: new SqliteSandboxEnvironmentStore(db),
          sandboxProviderStore: new SqliteSandboxProviderStore(db),
          sessions: new Sessions({ sessionStore }),
          channelStore: new SqliteChannelStore(db),
          sessionStore,
        }),
      );

      expect((await app.request('/managed-session/turns')).status).toBe(200);
      expect((await app.request('/managed-session/turns/missing')).status).toBe(404);
      expect((await app.request('/managed-session/turns/missing/events')).status).toBe(404);
      expect((await app.request('/managed-session/turns/missing/subscribe')).status).toBe(404);
      expect(
        (
          await app.request(
            `/managed-session/turns/missing/download-sandbox-file?path=${encodeURIComponent('/workspace/file.txt')}`,
          )
        ).status,
      ).toBe(403);
      expect(
        (
          await app.request('/managed-session/turns', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(createTurnBody({ stream: false })),
          })
        ).status,
      ).toBe(403);
      expect(
        (
          await app.request('/managed-session/turns/missing/events', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              events: [
                {
                  type: 'user.tool_approval',
                  thread_id: 'main',
                  tool_call_id: 'tc-1',
                  approval: { status: 'allow' },
                },
              ],
            }),
          })
        ).status,
      ).toBe(403);
    });

    it('lets any tenant member read a tenant-shared session but keeps create, subscribe, and sandbox download creator-only', async () => {
      const db = createSqliteDb(':memory:');
      await migrateSqliteToLatest(db);
      const sessionStore = new SqliteSessionStore(db);
      await sessionStore.createSession({
        tenant_id: 'default',
        session_id: 'shared-session',
        created_by_subject: { subject_id: 'someone-else', subject_type: 'user', subject_display_name: 'someone-else' },
        agent: {
          type: 'inline',
          spec: AgentSpecSchema.parse({
            model: { type: 'fixed', name: 'test-provider/test-model' },
            instructions: 'test',
          }),
        },
        custom: null,
        metadata: {},
        external_id: null,
        source: null,
      });
      await new SqliteAccessControlStore(db).createAccessGrants({
        tenant_id: 'default',
        session_id: 'shared-session',
        subjects: [{ subject_type: 'tenant', subject_id: 'default' }],
      });

      const app = new OpenAPIHono();
      app.route(
        '/',
        createTurnsRouter({
          resolveModelRouting: noModelRouting,
          activeTurns: new ActiveTurnRegistry({ logger: createLogger({ silent: true }) }),
          authorizer: new TrueForgeAuthorizer(),
          eventSubscriptions: new EventSubscriptionRegistry(undefined),
          logger: createLogger({ silent: true }),
          requestReplyRouter: new RequestReplyRouter(),
          resolveAgentStore: () => new SqliteAgentStore(db),
          resolveRequestContext: () => STANDALONE_REQUEST_CONTEXT,
          resolveTurnExecutionStores: () => Promise.resolve(turnExecutionStores(db, new SqliteOAuthTokenStore(db))),
          sandboxEnvironmentStore: new SqliteSandboxEnvironmentStore(db),
          sandboxProviderStore: new SqliteSandboxProviderStore(db),
          sessions: new Sessions({ sessionStore }),
          channelStore: new SqliteChannelStore(db),
          sessionStore,
          accessControlStore: new SqliteAccessControlStore(db),
        }),
      );

      expect((await app.request('/shared-session/turns')).status).toBe(200);
      expect((await app.request('/shared-session/turns/missing')).status).toBe(404);
      expect((await app.request('/shared-session/turns/missing/events')).status).toBe(404);
      expect((await app.request('/shared-session/turns/missing/subscribe')).status).toBe(403);
      expect(
        (
          await app.request(
            `/shared-session/turns/missing/download-sandbox-file?path=${encodeURIComponent('/workspace/file.txt')}`,
          )
        ).status,
      ).toBe(403);
      expect(
        (
          await app.request('/shared-session/turns', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(createTurnBody({ stream: false })),
          })
        ).status,
      ).toBe(403);
    });
  });

  describe('create turn x-tfy-metadata', () => {
    it('rejects a malformed header before starting the turn', async () => {
      const db = createSqliteDb(':memory:');
      await migrateSqliteToLatest(db);
      const sessionStore = new SqliteSessionStore(db);
      const sessions = new Sessions({ sessionStore });
      await sessionStore.createSession({
        tenant_id: 'default',
        session_id: 's1',
        created_by_subject: {
          subject_id: STANDALONE_REQUEST_CONTEXT.subject.id,
          subject_type: STANDALONE_REQUEST_CONTEXT.subject.type,
          subject_display_name: STANDALONE_REQUEST_CONTEXT.subject.display_name,
        },
        agent: {
          type: 'inline',
          spec: AgentSpecSchema.parse({
            model: { type: 'fixed', name: 'test-provider/test-model' },
            instructions: 'test',
          }),
        },
        custom: null,
        metadata: {},
        external_id: null,
        source: null,
      });

      const app = new OpenAPIHono();
      app.route(
        '/',
        createTurnsRouter({
          resolveModelRouting: noModelRouting,
          activeTurns: new ActiveTurnRegistry({ logger: createLogger({ silent: true }) }),
          authorizer: new TrueForgeAuthorizer(),
          eventSubscriptions: new EventSubscriptionRegistry(undefined),
          logger: createLogger({ silent: true }),
          requestReplyRouter: new RequestReplyRouter(),
          resolveAgentStore: () => new SqliteAgentStore(db),
          resolveRequestContext: () => STANDALONE_REQUEST_CONTEXT,
          resolveTurnExecutionStores: () => Promise.resolve(turnExecutionStores(db, new SqliteOAuthTokenStore(db))),
          sandboxEnvironmentStore: new SqliteSandboxEnvironmentStore(db),
          sandboxProviderStore: new SqliteSandboxProviderStore(db),
          sessions,
          channelStore: new SqliteChannelStore(db),
          sessionStore,
          accessControlStore: new SqliteAccessControlStore(db),
        }),
      );

      const response = await app.request('/s1/turns', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-tfy-metadata': 'not-json' },
        body: JSON.stringify(createTurnBody({ stream: false })),
      });
      expect(response.status).toBe(400);
      expect(await response.text()).toContain('x-tfy-metadata must be a JSON object');
    });
  });

  describe('create turn non-streaming', () => {
    it('returns the running turn JSON after dual-writing turn.created so subscribe can attach', async () => {
      const logger = createLogger({ silent: true });
      const db = createSqliteDb(':memory:');
      await migrateSqliteToLatest(db);
      const modelProviderStore = new SqliteModelProviderStore(db);
      await modelProviderStore.upsertProvider({
        tenant_id: 'default',
        name: 'test-provider',
        manifest: {
          // Caller-named, so `custom` is the only type it can be.
          type: 'custom',
          name: 'test-provider',
          base_url: 'https://llm.test.example.com/v1',
          auth: { api_key: 'sk-test' },
          models: [
            {
              model_id: 'test-model',
              name: 'test-model',
              properties: { context_length: 128000, max_output_tokens: 4096 },
            },
          ],
        },
      });

      let releaseRest: (() => void) | undefined;
      const restParked = new Promise<void>(resolve => {
        releaseRest = resolve;
      });

      const sessions = {
        get: () =>
          Promise.resolve({
            session_id: 's1',
            tenant_id: STANDALONE_REQUEST_CONTEXT.tenant_id,
            spec: AgentSpecSchema.parse({ model: { type: 'fixed', name: 'test-provider/test-model' } }),
            record: {
              last_turn_details: null,
              created_by_subject: {
                subject_id: STANDALONE_REQUEST_CONTEXT.subject.id,
                subject_type: STANDALONE_REQUEST_CONTEXT.subject.type,
                subject_display_name: STANDALONE_REQUEST_CONTEXT.subject.display_name,
              },
              agent: {
                type: 'inline',
                spec: AgentSpecSchema.parse({ model: { type: 'fixed', name: 'test-provider/test-model' } }),
              },
            },
            createTurn: () =>
              Promise.resolve({
                id: 'turn-non-stream',
                record: {
                  turn_id: 'turn-non-stream',
                  session_id: 's1',
                  previous_turn_id: null,
                  input: [],
                  state: { status: 'running' },
                  created_at: new Date('2026-01-01T00:00:00.000Z'),
                },
                stream: async function* stream() {
                  yield {
                    type: 'turn.created',
                    id: 'evt_created',
                    turn_id: 'turn-non-stream',
                    previous_turn_id: null,
                    state: { status: 'running' },
                    created_at: '2026-01-01T00:00:00.000Z',
                    thread_id: null,
                  };
                  await restParked;
                },
              }),
          }),
      } as unknown as Sessions;

      const eventSubscriptions = new EventSubscriptionRegistry<TurnStreamingEvent>(undefined);
      const tokenStore = new SqliteOAuthTokenStore(db);
      const app = new OpenAPIHono();
      app.route(
        '/',
        createTurnsRouter({
          resolveModelRouting: noModelRouting,
          activeTurns: new ActiveTurnRegistry({ logger: createLogger({ silent: true }) }),
          authorizer: new TrueForgeAuthorizer(),
          eventSubscriptions,
          logger,
          requestReplyRouter: new RequestReplyRouter(),
          resolveAgentStore: () => new SqliteAgentStore(db),
          resolveRequestContext: () => STANDALONE_REQUEST_CONTEXT,
          resolveTurnExecutionStores: () => Promise.resolve(turnExecutionStores(db, tokenStore)),
          sandboxEnvironmentStore: new SqliteSandboxEnvironmentStore(db),
          sandboxProviderStore: new SqliteSandboxProviderStore(db),
          sessions,
          channelStore: new SqliteChannelStore(db),
          sessionStore: new SqliteSessionStore(db),
          accessControlStore: new SqliteAccessControlStore(db),
        }),
      );

      const response = await app.request('/s1/turns', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(createTurnBody({ stream: false })),
      });

      expect(response.status).toBe(200);
      expect(response.headers.get('content-type') ?? '').toContain('application/json');
      const body: unknown = await response.json();
      expect(body).toEqual({
        data: {
          id: 'turn-non-stream',
          session_id: 's1',
          previous_turn_id: null,
          input: [],
          state: { status: 'running' },
          created_at: '2026-01-01T00:00:00.000Z',
        },
      });

      // Resumable stream must exist before the JSON response returns.
      await expect(
        eventSubscriptions.get(turnStreamId('default', 's1', 'turn-non-stream')).assertSubscribable(),
      ).resolves.toBeUndefined();

      releaseRest?.();
    });
  });

  describe('create turn streaming disconnect', () => {
    it('logs session_id and turn_id on SSE abort even without async log context', async () => {
      const infoCalls: Array<{ message: unknown; meta: unknown }> = [];
      const logger = createLogger({ silent: true });
      logger.info = ((message: unknown, meta?: unknown) => {
        infoCalls.push({ message, meta });
        return logger;
      }) as typeof logger.info;

      const db = createSqliteDb(':memory:');
      await migrateSqliteToLatest(db);
      const modelProviderStore = new SqliteModelProviderStore(db);
      await modelProviderStore.upsertProvider({
        tenant_id: 'default',
        name: 'test-provider',
        manifest: {
          type: 'custom',
          name: 'test-provider',
          base_url: 'https://llm.test.example.com/v1',
          auth: { api_key: 'sk-test' },
          models: [
            {
              model_id: 'test-model',
              name: 'test-model',
              properties: { context_length: 128000, max_output_tokens: 4096 },
            },
          ],
        },
      });

      let releaseRest: (() => void) | undefined;
      const restParked = new Promise<void>(resolve => {
        releaseRest = resolve;
      });

      const sessions = {
        get: () =>
          Promise.resolve({
            session_id: 's1',
            tenant_id: STANDALONE_REQUEST_CONTEXT.tenant_id,
            spec: AgentSpecSchema.parse({ model: { type: 'fixed', name: 'test-provider/test-model' } }),
            record: {
              last_turn_details: null,
              created_by_subject: {
                subject_id: STANDALONE_REQUEST_CONTEXT.subject.id,
                subject_type: STANDALONE_REQUEST_CONTEXT.subject.type,
                subject_display_name: STANDALONE_REQUEST_CONTEXT.subject.display_name,
              },
              agent: {
                type: 'inline',
                spec: AgentSpecSchema.parse({ model: { type: 'fixed', name: 'test-provider/test-model' } }),
              },
            },
            createTurn: () =>
              Promise.resolve({
                id: 'turn-sse-disconnect',
                record: {
                  turn_id: 'turn-sse-disconnect',
                  session_id: 's1',
                  previous_turn_id: null,
                  input: [],
                  state: { status: 'running' },
                  created_at: new Date('2026-01-01T00:00:00.000Z'),
                },
                stream: async function* stream() {
                  yield {
                    type: 'turn.created',
                    id: 'evt_created',
                    turn_id: 'turn-sse-disconnect',
                    previous_turn_id: null,
                    state: { status: 'running' },
                    created_at: '2026-01-01T00:00:00.000Z',
                    thread_id: null,
                  };
                  await restParked;
                },
              }),
          }),
      } as unknown as Sessions;

      const tokenStore = new SqliteOAuthTokenStore(db);
      const app = new OpenAPIHono();
      app.route(
        '/',
        createTurnsRouter({
          resolveModelRouting: noModelRouting,
          activeTurns: new ActiveTurnRegistry({ logger: createLogger({ silent: true }) }),
          authorizer: new TrueForgeAuthorizer(),
          eventSubscriptions: new EventSubscriptionRegistry<TurnStreamingEvent>(undefined),
          logger,
          requestReplyRouter: new RequestReplyRouter(),
          resolveAgentStore: () => new SqliteAgentStore(db),
          resolveRequestContext: () => STANDALONE_REQUEST_CONTEXT,
          resolveTurnExecutionStores: () => Promise.resolve(turnExecutionStores(db, tokenStore)),
          sandboxEnvironmentStore: new SqliteSandboxEnvironmentStore(db),
          sandboxProviderStore: new SqliteSandboxProviderStore(db),
          sessions,
          channelStore: new SqliteChannelStore(db),
          sessionStore: new SqliteSessionStore(db),
          accessControlStore: new SqliteAccessControlStore(db),
        }),
      );

      const response = await runWithLogContext({ request_id: 'req-sse-disconnect' }, () =>
        app.request('/s1/turns', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(createTurnBody({ stream: true })),
        }),
      );
      expect(response.status).toBe(200);

      // Client disconnect cancels the response body; Hono maps that to stream.abort().
      // Cancel outside ALS so the log cannot rely on ambient context.
      await response.body?.cancel();

      const disconnectDeadline = Date.now() + 2000;
      let disconnect: (typeof infoCalls)[number] | undefined;
      while (Date.now() < disconnectDeadline) {
        disconnect = infoCalls.find(
          call =>
            typeof call.message === 'string' &&
            call.message.includes('Create-turn SSE client disconnected, continuing drain without writing'),
        );
        if (disconnect !== undefined) {
          break;
        }
        await new Promise<void>(resolve => setImmediate(resolve));
      }

      expect(disconnect?.meta).toEqual(
        expect.objectContaining({
          request_id: 'req-sse-disconnect',
          session_id: 's1',
          turn_id: 'turn-sse-disconnect',
        }),
      );

      releaseRest?.();
    });
  });

  describe('turn SSE after session deletion', () => {
    it('warns when the stream ends because the session/turn was removed', async () => {
      const warnings: unknown[] = [];
      const logger = createLogger({ silent: true });
      logger.warn = ((message: unknown) => {
        warnings.push(message);
        return logger;
      }) as typeof logger.warn;

      const db = createSqliteDb(':memory:');
      await migrateSqliteToLatest(db);
      const modelProviderStore = new SqliteModelProviderStore(db);
      await modelProviderStore.upsertProvider({
        tenant_id: 'default',
        name: 'test-provider',
        manifest: {
          // Caller-named, so `custom` is the only type it can be.
          type: 'custom',
          name: 'test-provider',
          base_url: 'https://llm.test.example.com/v1',
          auth: { api_key: 'sk-test' },
          models: [
            {
              model_id: 'test-model',
              name: 'test-model',
              properties: { context_length: 128000, max_output_tokens: 4096 },
            },
          ],
        },
      });

      const agentSpec = AgentSpecSchema.parse({ model: { type: 'fixed', name: 'test-provider/test-model' } });
      const sessions = {
        get: () =>
          Promise.resolve({
            session_id: 's1',
            tenant_id: STANDALONE_REQUEST_CONTEXT.tenant_id,
            spec: agentSpec,
            record: {
              session_id: 's1',
              last_turn_details: null,
              created_by_subject: {
                subject_id: STANDALONE_REQUEST_CONTEXT.subject.id,
                subject_type: STANDALONE_REQUEST_CONTEXT.subject.type,
                subject_display_name: STANDALONE_REQUEST_CONTEXT.subject.display_name,
              },
              agent: { type: 'inline', spec: agentSpec },
            },
            createTurn: () =>
              Promise.resolve({
                id: 'turn-gone',
                stream: async function* stream() {
                  throw new TurnNotFoundError('turn-gone');
                },
              }),
          }),
      } as unknown as Sessions;

      const tokenStore = new SqliteOAuthTokenStore(db);
      const app = new OpenAPIHono();
      app.route(
        '/',
        createTurnsRouter({
          resolveModelRouting: noModelRouting,
          activeTurns: new ActiveTurnRegistry({ logger: createLogger({ silent: true }) }),
          authorizer: new TrueForgeAuthorizer(),
          eventSubscriptions: new EventSubscriptionRegistry(undefined),
          logger,
          requestReplyRouter: new RequestReplyRouter(),
          resolveAgentStore: () => new SqliteAgentStore(db),
          resolveRequestContext: () => STANDALONE_REQUEST_CONTEXT,
          resolveTurnExecutionStores: () => Promise.resolve(turnExecutionStores(db, tokenStore)),
          sandboxEnvironmentStore: new SqliteSandboxEnvironmentStore(db),
          sandboxProviderStore: new SqliteSandboxProviderStore(db),
          sessions,
          channelStore: new SqliteChannelStore(db),
          sessionStore: new SqliteSessionStore(db),
          accessControlStore: new SqliteAccessControlStore(db),
        }),
      );

      const response = await app.request('/s1/turns', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(createTurnBody()),
      });
      expect(response.status).toBe(200);
      await response.text();

      expect(
        warnings.some(
          message =>
            typeof message === 'string' && message.includes('Turn stream ended after session/turn was removed'),
        ),
      ).toBe(true);
    });
  });

  describe('create turn referenced agent', () => {
    const deniedCanAccessAgent = jest.fn((_input: Parameters<Authorizer['canAccessAgent']>[0]) =>
      Promise.resolve(false),
    );
    const denyAllAuthorizer: Authorizer = {
      listAgentAccess: () => Promise.resolve({ kind: 'agent_external_ids', agent_external_ids: [] }),
      canAccessAgent: deniedCanAccessAgent,
      getPermissions: async ({ resourceType, resourceIds }) => ({
        type: resourceType,
        permissions: Object.fromEntries(resourceIds.map(id => [id, []])),
      }),
    };

    async function referencedAgentHarness(authorizer: Authorizer) {
      const db = createSqliteDb(':memory:');
      await migrateSqliteToLatest(db);
      const sessionStore = new SqliteSessionStore(db);
      const sessions = new Sessions({ sessionStore });
      const agentStore = new SqliteAgentStore(db);
      const agent = await agentStore.createAgent({
        tenant_id: 'default',
        created_by_subject: {
          subject_id: STANDALONE_REQUEST_CONTEXT.subject.id,
          subject_type: STANDALONE_REQUEST_CONTEXT.subject.type,
          subject_display_name: STANDALONE_REQUEST_CONTEXT.subject.display_name,
        },
        name: 'named-for-turn',
        description: 'Test agent.',
        manifest: AgentSpecSchema.parse({
          model: { type: 'fixed', name: 'test-provider/test-model' },
          instructions: 'test',
        }),
        external_id: null,
      });
      await sessionStore.createSession({
        tenant_id: 'default',
        session_id: 's1',
        created_by_subject: {
          subject_id: STANDALONE_REQUEST_CONTEXT.subject.id,
          subject_type: STANDALONE_REQUEST_CONTEXT.subject.type,
          subject_display_name: STANDALONE_REQUEST_CONTEXT.subject.display_name,
        },
        agent: { type: 'reference', id: agent.id, name: agent.name },
        custom: null,
        metadata: {},
        external_id: null,
        source: null,
      });
      const tokenStore = new SqliteOAuthTokenStore(db);
      const turnId = 'paused-turn';
      await sessionStore.createTurn(makeCreateTurnInput({ sessionId: 's1', turnId }));
      const paused = makePausedTurnState();
      await sessionStore.updateTurnNonTerminalState({
        active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
        session_id: 's1',
        turn_id: turnId,
        state: paused,
        turn_update_event: makeTurnUpdateEvent(paused),
        turn_metrics: {
          status: 'paused',
          observed_at: new Date().toISOString(),
          metrics: createEmptyAgentThreadMetrics(),
        },
      });
      const app = new OpenAPIHono();
      app.route(
        '/',
        createTurnsRouter({
          resolveModelRouting: noModelRouting,
          activeTurns: new ActiveTurnRegistry({ logger: createLogger({ silent: true }) }),
          authorizer,
          eventSubscriptions: new EventSubscriptionRegistry(undefined),
          logger: createLogger({ silent: true }),
          requestReplyRouter: new RequestReplyRouter(),
          resolveAgentStore: () => agentStore,
          resolveRequestContext: () => STANDALONE_REQUEST_CONTEXT,
          resolveTurnExecutionStores: () => Promise.resolve(turnExecutionStores(db, tokenStore)),
          sandboxEnvironmentStore: new SqliteSandboxEnvironmentStore(db),
          sandboxProviderStore: new SqliteSandboxProviderStore(db),
          sessions,
          channelStore: new SqliteChannelStore(db),
          sessionStore,
          accessControlStore: new SqliteAccessControlStore(db),
        }),
      );
      return { app, agent, agentStore, turnId };
    }

    function approvalEventRequest(): RequestInit {
      return {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: 'Bearer secret',
          cookie: 'session=1',
          'x-tfg-tools': '[]',
        },
        body: JSON.stringify({
          events: [
            {
              type: 'user.tool_approval',
              thread_id: 'main',
              tool_call_id: 'call-1',
              approval: { status: 'allow' },
            },
          ],
        }),
      };
    }

    it('returns 422 when the referenced agent no longer exists', async () => {
      const { app, agent, agentStore } = await referencedAgentHarness(new TrueForgeAuthorizer());
      await agentStore.deleteAgent({ tenant_id: 'default', id: agent.id });
      const response = await app.request('/s1/turns', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(createTurnBody({ stream: false })),
      });
      expect(response.status).toBe(422);
      expect(await response.json()).toEqual({ error: { message: `Agent not found: ${agent.id}` } });
    });

    it('returns 404 when the caller cannot use the referenced agent', async () => {
      deniedCanAccessAgent.mockClear();
      const { app, agent } = await referencedAgentHarness(denyAllAuthorizer);
      const response = await app.request('/s1/turns', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(createTurnBody({ stream: false })),
      });
      expect(response.status).toBe(404);
      expect(await response.json()).toEqual({ error: { message: `Agent not found: ${agent.id}` } });
      expect(deniedCanAccessAgent.mock.calls.map(([input]) => input.action)).toEqual(['use']);
    });

    it('returns 422 when posting events and the referenced agent no longer exists', async () => {
      const { app, agent, agentStore, turnId } = await referencedAgentHarness(new TrueForgeAuthorizer());
      await agentStore.deleteAgent({ tenant_id: 'default', id: agent.id });
      const response = await app.request(`/s1/turns/${turnId}/events`, approvalEventRequest());
      expect(response.status).toBe(422);
      expect(await response.json()).toEqual({ error: { message: `Agent not found: ${agent.id}` } });
    });

    it('returns 404 when posting events and the caller cannot use the referenced agent', async () => {
      deniedCanAccessAgent.mockClear();
      const { app, agent, turnId } = await referencedAgentHarness(denyAllAuthorizer);
      const response = await app.request(`/s1/turns/${turnId}/events`, approvalEventRequest());
      expect(response.status).toBe(404);
      expect(await response.json()).toEqual({ error: { message: `Agent not found: ${agent.id}` } });
      expect(deniedCanAccessAgent.mock.calls.map(([input]) => input.action)).toEqual(['use']);
    });
  });

  describe('subscribe stream restore', () => {
    it('restores an expired stream only while the turn is paused', async () => {
      const db = createSqliteDb(':memory:');
      await migrateSqliteToLatest(db);
      const sessionStore = new SqliteSessionStore(db);
      const sessions = new Sessions({ sessionStore });
      const sessionId = 's1';
      await sessionStore.createSession({
        tenant_id: 'default',
        session_id: sessionId,
        created_by_subject: {
          subject_id: STANDALONE_REQUEST_CONTEXT.subject.id,
          subject_type: STANDALONE_REQUEST_CONTEXT.subject.type,
          subject_display_name: STANDALONE_REQUEST_CONTEXT.subject.display_name,
        },
        agent: {
          type: 'inline',
          spec: AgentSpecSchema.parse({
            model: { type: 'fixed', name: 'test-provider/test-model' },
            instructions: 'test',
          }),
        },
        custom: null,
        metadata: {},
        external_id: null,
        source: null,
      });
      const activeTurns = new ActiveTurnRegistry({ logger: createLogger({ silent: true }) });
      const tokenStore = new SqliteOAuthTokenStore(db);
      const eventSubscriptions = new EventSubscriptionRegistry<TurnStreamingEvent>(undefined);
      const app = new OpenAPIHono();
      app.route(
        '/',
        createTurnsRouter({
          resolveModelRouting: noModelRouting,
          activeTurns,
          authorizer: new TrueForgeAuthorizer(),
          eventSubscriptions,
          logger: createLogger({ silent: true }),
          requestReplyRouter: new RequestReplyRouter(),
          resolveAgentStore: () => new SqliteAgentStore(db),
          resolveRequestContext: () => STANDALONE_REQUEST_CONTEXT,
          resolveTurnExecutionStores: () => Promise.resolve(turnExecutionStores(db, tokenStore)),
          sandboxEnvironmentStore: new SqliteSandboxEnvironmentStore(db),
          sandboxProviderStore: new SqliteSandboxProviderStore(db),
          sessions,
          channelStore: new SqliteChannelStore(db),
          sessionStore,
          accessControlStore: new SqliteAccessControlStore(db),
        }),
      );

      // An in-progress model.message shell is stream-only; resuming from it must still work.
      const streamingTurnId = 'streaming-turn';
      await sessionStore.createTurn(makeCreateTurnInput({ sessionId, turnId: streamingTurnId }));
      const shell = makeModelMessageEvent();
      await eventSubscriptions
        .get(turnStreamId('default', sessionId, streamingTurnId))
        .put(shell, { streamTTLSeconds: 300 });
      const midMessage = await app.request(
        `/${sessionId}/turns/${streamingTurnId}/subscribe?from_event_id=${shell.id}`,
      );
      expect(midMessage.status).toBe(200);
      await midMessage.body?.cancel();

      // after_sequence_number is only for leftover integer streams.
      const eventIdTurnId = 'event-id-turn';
      await sessionStore.createTurn(makeCreateTurnInput({ sessionId, turnId: eventIdTurnId }));
      await eventSubscriptions
        .get(turnStreamId('default', sessionId, eventIdTurnId))
        .put(makeModelMessageEvent(), { streamTTLSeconds: 300 });
      for (const cursor of [0, 1, 100001]) {
        const rejected = await app.request(
          `/${sessionId}/turns/${eventIdTurnId}/subscribe?after_sequence_number=${String(cursor)}`,
        );
        expect(rejected.status).toBe(400);
      }

      const runningTurnId = 'running-turn';
      await sessionStore.createTurn(makeCreateTurnInput({ sessionId, turnId: runningTurnId }));
      const runningEvent = makeTurnCreatedEvent(runningTurnId);
      await sessionStore.appendToEvents({
        active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
        session_id: sessionId,
        turn_id: runningTurnId,
        events: [runningEvent],
      });
      const runningSubscribe = await app.request(`/${sessionId}/turns/${runningTurnId}/subscribe`);
      expect(runningSubscribe.status).toBe(412);

      const cancelled = makeCancelledTurnState(CancellationReason.ClientCancelled);
      await sessionStore.freezeAndGetTurn({
        session_id: sessionId,
        turn_id: runningTurnId,
        reason: CancellationReason.ClientCancelled,
        turn_done_event: makeTurnDoneEvent(cancelled),
      });
      const finishedSubscribe = await app.request(`/${sessionId}/turns/${runningTurnId}/subscribe`);
      expect(finishedSubscribe.status).toBe(412);

      const pausedTurnId = 'paused-turn';
      await sessionStore.createTurn(makeCreateTurnInput({ sessionId, turnId: pausedTurnId }));
      const paused = makePausedTurnState();
      await sessionStore.updateTurnNonTerminalState({
        active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
        session_id: sessionId,
        turn_id: pausedTurnId,
        state: paused,
        turn_update_event: makeTurnUpdateEvent(paused),
        turn_metrics: {
          status: 'paused',
          observed_at: new Date().toISOString(),
          metrics: createEmptyAgentThreadMetrics(),
        },
      });
      const pausedEvent = makeTurnCreatedEvent(pausedTurnId);
      await sessionStore.appendToEvents({
        active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
        session_id: sessionId,
        turn_id: pausedTurnId,
        events: [pausedEvent],
      });
      const pausedSubscribe = await app.request(`/${sessionId}/turns/${pausedTurnId}/subscribe`);
      expect(pausedSubscribe.status).toBe(200);
      const reader = pausedSubscribe.body?.getReader();
      if (reader === undefined) {
        throw new Error('subscribe response has no body');
      }
      const decoder = new TextDecoder();
      let replayed = '';
      try {
        while (!replayed.includes(pausedEvent.id)) {
          const { value, done } = await reader.read();
          if (done || value === undefined) {
            break;
          }
          replayed += decoder.decode(value, { stream: true });
        }
      } finally {
        await reader.cancel();
      }
      expect(replayed).toContain(pausedEvent.id);
      expect(replayed.split('\n').some(line => line.startsWith('id:'))).toBe(false);
      expect(activeTurns.getTurnHandle({ sessionId, turnId: pausedTurnId })).toBeUndefined();

      const mixed = await app.request(
        `/${sessionId}/turns/${pausedTurnId}/subscribe?after_sequence_number=1&from_event_id=${pausedEvent.id}`,
      );
      expect(mixed.status).toBe(400);

      const invalid = await app.request(`/${sessionId}/turns/${pausedTurnId}/subscribe?from_event_id=not-a-ulid`);
      expect(invalid.status).toBe(400);

      const { ulid } = await import('ulid');
      const foreign = await app.request(
        `/${sessionId}/turns/${pausedTurnId}/subscribe?from_event_id=${ulid().toLowerCase()}`,
      );
      expect(foreign.status).toBe(400);
    });
  });
});
