import { OpenAPIHono, type RouteHandler } from '@hono/zod-openapi';
import { InvalidPageTokenError } from '@truefoundry/trueforge-core/agent-session';
import { HTTPException } from 'hono/http-exception';
import type { RequestContext, ResolveRequestContext } from '../auth/identity';
import type { ArtifactRecord, IArtifactStore } from '../db/artifactStore';
import type { ResolveObjectStore } from '../resolvers';
import {
  getArtifactRoute,
  listArtifactFilesRoute,
  listArtifactsRoute,
  updateArtifactRoute,
} from '../routes/artifactRoutes';
import type { Artifact, ArtifactFile } from '../schemas/artifact';

export interface ArtifactsRouterDeps {
  artifactStore: IArtifactStore;
  resolveObjectStore: ResolveObjectStore;
  resolveRequestContext: ResolveRequestContext;
}

export function toWireArtifact(record: ArtifactRecord): Artifact {
  return {
    id: record.id,
    name: record.name,
    created_by_subject: record.created_by_subject,
    created_at: record.created_at,
    updated_at: record.updated_at,
  };
}

export function createArtifactsRouter(deps: ArtifactsRouterDeps) {
  async function getCallerArtifact(input: {
    requestContext: RequestContext;
    artifact_id: string;
  }): Promise<ArtifactRecord> {
    const { requestContext, artifact_id } = input;
    const artifact = await deps.artifactStore.getArtifact({ tenant_id: requestContext.tenant_id, id: artifact_id });
    if (artifact === undefined) {
      throw new HTTPException(404, { message: `Artifact not found: ${artifact_id}` });
    }
    if (artifact.created_by_subject.subject_id !== requestContext.subject.id) {
      throw new HTTPException(403, { message: 'Only the artifact creator can access this artifact.' });
    }
    return artifact;
  }

  const listHandler: RouteHandler<typeof listArtifactsRoute> = async c => {
    const query = c.req.valid('query');
    const requestContext = deps.resolveRequestContext(c);
    try {
      const { data, pagination } = await deps.artifactStore.listArtifacts({
        tenant_id: requestContext.tenant_id,
        created_by_subject_id: requestContext.subject.id,
        name: query.name,
        limit: query.limit,
        page_token: query.page_token,
      });
      return c.json({ data: data.map(toWireArtifact), pagination }, 200);
    } catch (error) {
      if (error instanceof InvalidPageTokenError) {
        throw new HTTPException(400, { message: error.message, cause: error });
      }
      throw error;
    }
  };

  const getHandler: RouteHandler<typeof getArtifactRoute> = async c => {
    const { artifact_id } = c.req.valid('param');
    const artifact = await getCallerArtifact({ requestContext: deps.resolveRequestContext(c), artifact_id });
    return c.json({ data: { ...toWireArtifact(artifact), entry_point: artifact.latest_entry_point } }, 200);
  };

  const listFilesHandler: RouteHandler<typeof listArtifactFilesRoute> = async c => {
    const { artifact_id } = c.req.valid('param');
    const { path = '' } = c.req.valid('query');
    const requestContext = deps.resolveRequestContext(c);
    const { tenant_id } = requestContext;
    const artifact = await getCallerArtifact({ requestContext, artifact_id });
    const objectStore = deps.resolveObjectStore(tenant_id);
    const version =
      artifact.latest_version === 0
        ? undefined
        : await deps.artifactStore.getVersion({ tenant_id, artifact_id, version: artifact.latest_version });
    if (objectStore === undefined || version === undefined) {
      throw new HTTPException(404, { message: `Artifact has no files: ${artifact_id}` });
    }
    const dir = path === '' || path.endsWith('/') ? path : `${path}/`;
    const prefix = `${version.files_metadata.root_path}/${dir}`;
    const objects = await objectStore.listObjects({ prefix });
    if (objects.length === 0) {
      throw new HTTPException(404, { message: `Path not found in the latest artifact version: ${path}` });
    }
    // Objects are listed recursively; fold nested ones into their top-level directory under `dir`.
    const entries = new Map<string, Promise<ArtifactFile>>();
    for (const { relative_path, size_bytes } of objects) {
      const rest = relative_path.slice(prefix.length);
      const slash = rest.indexOf('/');
      const entryPath = dir + (slash === -1 ? rest : rest.slice(0, slash + 1));
      if (entries.has(entryPath)) {
        continue;
      }
      entries.set(
        entryPath,
        slash === -1
          ? objectStore
              .presignGet({ relative_path })
              .then(s3_url => ({ path: entryPath, is_dir: false, s3_url, file_size: size_bytes }))
          : Promise.resolve({ path: entryPath, is_dir: true, s3_url: null, file_size: null }),
      );
    }
    return c.json({ data: await Promise.all(entries.values()) }, 200);
  };

  const updateHandler: RouteHandler<typeof updateArtifactRoute> = async c => {
    const { artifact_id } = c.req.valid('param');
    const { name } = c.req.valid('json');
    const requestContext = deps.resolveRequestContext(c);
    await getCallerArtifact({ requestContext, artifact_id });
    const updated = await deps.artifactStore.updateArtifact({
      tenant_id: requestContext.tenant_id,
      id: artifact_id,
      created_by_subject_id: requestContext.subject.id,
      name,
    });
    if (updated === undefined) {
      throw new HTTPException(404, { message: `Artifact not found: ${artifact_id}` });
    }
    return c.json({ data: toWireArtifact(updated) }, 200);
  };

  const router = new OpenAPIHono();
  router.openapi(listArtifactsRoute, listHandler);
  router.openapi(getArtifactRoute, getHandler);
  router.openapi(listArtifactFilesRoute, listFilesHandler);
  router.openapi(updateArtifactRoute, updateHandler);
  return router;
}
