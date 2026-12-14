/**
 * Internal list-permissions API (mounted at /api/internal).
 */
import { OpenAPIHono, type RouteHandler } from '@hono/zod-openapi';
import type { ISessionStore } from '@truefoundry/trueforge-core/agent-session';
import type { Context } from 'hono';
import type { Authorizer, GetPermissionsInput } from '../auth/authorizer';
import type { RequestContext, ResolveRequestContext } from '../auth/identity';
import type { IAccessControlStore } from '../db/accessControlStore';
import type { IAgentStore } from '../db/agentStore';
import type { IArtifactStore } from '../db/artifactStore';
import type { ISandboxEnvironmentStore } from '../db/sandboxEnvironmentStore';
import type { IScheduleStore } from '../db/scheduleStore';
import type { ITeamStore } from '../db/teamStore';
import { listPermissionsRoute } from '../routes/permissionRoutes';
import {
  toListPermissionsData,
  type ListPermissionsRequest,
  type ListPermissionsResources,
} from '../schemas/permissions';

export interface PermissionsRouterDeps<TTransaction> {
  authorizer: Authorizer;
  resolveAgentStore: (c: Context) => IAgentStore<TTransaction>;
  scheduleStore: IScheduleStore<TTransaction>;
  sandboxEnvironmentStore: ISandboxEnvironmentStore<TTransaction>;
  sessionStore: ISessionStore<TTransaction>;
  artifactStore: IArtifactStore;
  accessControlStore: IAccessControlStore<TTransaction>;
  teamStore: ITeamStore;
  resolveRequestContext: ResolveRequestContext;
}

function permissionsInput<TTransaction>(input: {
  deps: PermissionsRouterDeps<TTransaction>;
  c: Context;
  requestContext: RequestContext;
  resources: ListPermissionsResources;
}): GetPermissionsInput {
  const { deps, c, requestContext } = input;
  const { resource_type: resourceType, resource_ids: resourceIds } = input.resources;
  if (resourceType === 'tenant') {
    return { resourceType: 'tenant', requestContext, resourceIds };
  }
  if (resourceType === 'agent') {
    return { resourceType: 'agent', requestContext, resourceIds, store: deps.resolveAgentStore(c) };
  }
  if (resourceType === 'schedule') {
    return { resourceType: 'schedule', requestContext, resourceIds, store: deps.scheduleStore };
  }
  if (resourceType === 'sandbox_environment') {
    return { resourceType: 'sandbox_environment', requestContext, resourceIds, store: deps.sandboxEnvironmentStore };
  }
  if (resourceType === 'session') {
    return {
      resourceType: 'session',
      requestContext,
      resourceIds,
      store: deps.sessionStore,
      accessControlStore: deps.accessControlStore,
    };
  }
  return {
    resourceType: 'artifact',
    requestContext,
    resourceIds,
    store: deps.artifactStore,
    accessControlStore: deps.accessControlStore,
    teamStore: deps.teamStore,
  };
}

export function createPermissionsRouter<TTransaction>(deps: PermissionsRouterDeps<TTransaction>) {
  const listHandler: RouteHandler<typeof listPermissionsRoute> = async c => {
    const body: ListPermissionsRequest = c.req.valid('json');
    const requestContext = deps.resolveRequestContext(c);
    const data = await Promise.all(
      body.resources.map(async resources =>
        toListPermissionsData(
          await deps.authorizer.getPermissions(permissionsInput({ deps, c, requestContext, resources })),
        ),
      ),
    );
    return c.json({ data }, 200);
  };

  const router = new OpenAPIHono();
  router.openapi(listPermissionsRoute, listHandler);
  return router;
}
