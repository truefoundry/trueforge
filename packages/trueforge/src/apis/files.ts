import { OpenAPIHono, type RouteHandler } from '@hono/zod-openapi';
import type { ISessionStore } from '@truefoundry/trueforge-core/agent-session';
import type { IObjectStore } from '@truefoundry/trueforge-core/core';
import type { Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { Authorizer } from '../auth/authorizer';
import type { ResolveRequestContext } from '../auth/identity';
import type { IAccessControlStore } from '../db/accessControlStore';
import type { IAgentStore } from '../db/agentStore';
import type { FileRecord, IFileStore } from '../db/fileStore';
import type { ResolveObjectStore } from '../resolvers';
import { listFilesRoute } from '../routes/fileRoutes';
import type { FileObject } from '../schemas/file';
import { canReadSession } from './agentAccess';

export interface FilesRouterDeps<TTransaction> {
  accessControlStore: IAccessControlStore<TTransaction>;
  authorizer: Authorizer;
  fileStore: Pick<IFileStore, 'getFiles'>;
  resolveAgentStore: (c: Context) => IAgentStore;
  resolveObjectStore: ResolveObjectStore;
  resolveRequestContext: ResolveRequestContext;
  sessionStore: Pick<ISessionStore, 'getSession'>;
}

async function toFileObject(record: FileRecord, objectStore: IObjectStore | undefined): Promise<FileObject> {
  const { id, file_metadata } = record;
  if (record.content !== null) {
    const data = `data:${file_metadata.mime_type};base64,${record.content.toString('base64')}`;
    return { type: 'inline', id, ...file_metadata, data };
  }
  if (objectStore === undefined) {
    throw new HTTPException(500, { message: `File ${id} is in the object store, but no object store is configured.` });
  }
  const { url } = await objectStore.presignGet({ relative_path: record.object_key });
  return { type: 'url', id, ...file_metadata, url };
}

export function createFilesRouter<TTransaction>(deps: FilesRouterDeps<TTransaction>) {
  const listHandler: RouteHandler<typeof listFilesRoute> = async c => {
    const { session_id, ids } = c.req.valid('query');
    const requestContext = deps.resolveRequestContext(c);
    const { tenant_id } = requestContext;
    const session = await deps.sessionStore.getSession({ tenant_id, session_id });
    if (session === undefined) {
      return c.json({ error: { message: `Session not found: ${session_id}` } }, 404);
    }
    const allowed = await canReadSession({
      session_id,
      accessControlStore: deps.accessControlStore,
      store: deps.resolveAgentStore(c),
      context: requestContext,
      authorizer: deps.authorizer,
      agent_id: session.agent.type === 'reference' ? session.agent.id : undefined,
      created_by_subject_id: session.created_by_subject.subject_id,
    });
    if (!allowed) {
      return c.json({ error: { message: 'You do not have access to this session.' } }, 403);
    }
    const records = await deps.fileStore.getFiles({ tenant_id, ids, session_id });
    const objectStore = deps.resolveObjectStore(tenant_id);
    return c.json({ data: await Promise.all(records.map(record => toFileObject(record, objectStore))) }, 200);
  };

  const router = new OpenAPIHono();
  router.openapi(listFilesRoute, listHandler);
  return router;
}
