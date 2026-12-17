import { OpenAPIHono, type RouteHandler } from '@hono/zod-openapi';
import { InvalidPageTokenError } from '@truefoundry/trueforge-core/agent-session';
import { artifactFilesPrefix } from '@truefoundry/trueforge-core/core';
import { HTTPException } from 'hono/http-exception';
import { callerArtifactRoleGrantSubjects } from '../auth/authorizer';
import type { RequestContext, ResolveRequestContext } from '../auth/identity';
import type { RoleGrantDeps } from '../auth/roleGrants';
import { artifactsEnabledForTenant } from '../config';
import type { ArtifactRecord, IArtifactStore } from '../db/artifactStore';
import type { ResolveObjectStore } from '../resolvers';
import {
  deleteArtifactRoute,
  getArtifactRoute,
  listArtifactFilesRoute,
  listArtifactsRoute,
  updateArtifactRoute,
} from '../routes/artifactRoutes';
import type { Artifact, ArtifactFile } from '../schemas/artifact';
import type { ResolvedPermission } from '../schemas/permissions';

export interface ArtifactsRouterDeps<TTransaction> extends Pick<
  RoleGrantDeps<TTransaction>,
  'authorizer' | 'accessControlStore' | 'teamStore'
> {
  artifactStore: IArtifactStore;
  resolveObjectStore: ResolveObjectStore;
  resolveRequestContext: ResolveRequestContext;
}

export function toWireArtifact(record: ArtifactRecord): Artifact {
  const { is_dir = false, total_bytes, entry_point } = record.latest_file_metadata;
  return {
    id: record.id,
    name: record.name,
    created_by_subject: record.created_by_subject,
    files_metadata: { is_dir, size_bytes: total_bytes, entry_point },
    created_at: record.created_at,
    updated_at: record.updated_at,
  };
}

export function createArtifactsRouter<TTransaction>(deps: ArtifactsRouterDeps<TTransaction>) {
  /** The artifact when the caller holds `action` on it; 404 when missing, 403 without `action`. */
  async function getCallerArtifact(input: {
    requestContext: RequestContext;
    artifact_id: string;
    action: Extract<ResolvedPermission, 'READ' | 'WRITE' | 'MANAGE'>;
  }): Promise<ArtifactRecord> {
    const { requestContext, artifact_id, action } = input;
    const artifact = await deps.artifactStore.getArtifact({ tenant_id: requestContext.tenant_id, id: artifact_id });
    if (artifact === undefined) {
      throw new HTTPException(404, { message: `Artifact not found: ${artifact_id}` });
    }
    const { permissions } = await deps.authorizer.getPermissions({
      requestContext,
      resourceType: 'artifact',
      resourceIds: [artifact_id],
      store: deps.artifactStore,
      accessControlStore: deps.accessControlStore,
      teamStore: deps.teamStore,
    });
    if (!(permissions[artifact_id] ?? []).includes(action)) {
      throw new HTTPException(403, { message: `You need ${action} access to this artifact.` });
    }
    return artifact;
  }

  const listHandler: RouteHandler<typeof listArtifactsRoute> = async c => {
    const query = c.req.valid('query');
    const requestContext = deps.resolveRequestContext(c);
    const granted_to_subjects = await callerArtifactRoleGrantSubjects({
      requestContext,
      teamStore: deps.teamStore,
    });
    try {
      const { data, pagination } = await deps.artifactStore.listArtifacts({
        tenant_id: requestContext.tenant_id,
        created_by_subject_id: requestContext.subject.id,
        granted_to_subjects,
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
    const artifact = await getCallerArtifact({
      requestContext: deps.resolveRequestContext(c),
      artifact_id,
      action: 'READ',
    });
    return c.json({ data: toWireArtifact(artifact) }, 200);
  };

  const listFilesHandler: RouteHandler<typeof listArtifactFilesRoute> = async c => {
    const { artifact_id } = c.req.valid('param');
    const { path = '' } = c.req.valid('query');
    const requestContext = deps.resolveRequestContext(c);
    const { tenant_id } = requestContext;
    const artifact = await getCallerArtifact({ requestContext, artifact_id, action: 'READ' });
    // The object store is shared, so artifacts being off for the tenant must stop file URLs here.
    if (!artifactsEnabledForTenant(tenant_id)) {
      throw new HTTPException(404, { message: 'Artifacts are not enabled for this tenant.' });
    }
    const objectStore = deps.resolveObjectStore(tenant_id);
    if (objectStore === undefined) {
      throw new HTTPException(404, { message: 'Object store is not configured.' });
    }
    const dir = path === '' || path.endsWith('/') ? path : `${path}/`;
    const prefix = `${artifact.latest_file_metadata.root_path}/${dir}`;
    const entries = await objectStore.listObjects({ prefix, single_level: true });
    if (entries.length === 0) {
      throw new HTTPException(404, { message: `Path not found in the artifact: ${path}` });
    }
    const data = await Promise.all(
      entries.map(async (entry): Promise<ArtifactFile> => {
        const entryPath = dir + entry.relative_path.slice(prefix.length);
        return entry.is_dir
          ? { path: entryPath, is_dir: true, s3_url: null, size_bytes: null, last_modified: null }
          : {
              path: entryPath,
              is_dir: false,
              s3_url: await objectStore.presignGet(entry),
              size_bytes: entry.size_bytes,
              last_modified: entry.last_modified,
            };
      }),
    );
    return c.json({ data }, 200);
  };

  const updateHandler: RouteHandler<typeof updateArtifactRoute> = async c => {
    const { artifact_id } = c.req.valid('param');
    const { name } = c.req.valid('json');
    const requestContext = deps.resolveRequestContext(c);
    await getCallerArtifact({ requestContext, artifact_id, action: 'WRITE' });
    const updated = await deps.artifactStore.updateArtifact({
      tenant_id: requestContext.tenant_id,
      id: artifact_id,
      name,
    });
    if (updated === undefined) {
      throw new HTTPException(404, { message: `Artifact not found: ${artifact_id}` });
    }
    return c.json({ data: toWireArtifact(updated) }, 200);
  };

  // Creators hold MANAGE through ownership, so this admits the creator or a manager.
  const deleteHandler: RouteHandler<typeof deleteArtifactRoute> = async c => {
    const { artifact_id } = c.req.valid('param');
    const requestContext = deps.resolveRequestContext(c);
    const { tenant_id } = requestContext;
    await getCallerArtifact({ requestContext, artifact_id, action: 'MANAGE' });
    // Files go first so a failed file delete leaves the artifact in place to retry.
    await deps
      .resolveObjectStore(tenant_id)
      ?.deleteObjects({ prefix: artifactFilesPrefix({ tenant_id, artifact_id }) });
    await deps.artifactStore.deleteArtifact({ tenant_id, artifact_id });
    return c.json({}, 200);
  };

  const router = new OpenAPIHono();
  router.openapi(listArtifactsRoute, listHandler);
  router.openapi(getArtifactRoute, getHandler);
  router.openapi(listArtifactFilesRoute, listFilesHandler);
  router.openapi(updateArtifactRoute, updateHandler);
  router.openapi(deleteArtifactRoute, deleteHandler);
  return router;
}
