/**
 * Internal list-permissions API (mounted at /api/internal).
 */
import { OpenAPIHono, type RouteHandler } from '@hono/zod-openapi';
import type { ISessionStore } from '@truefoundry/trueforge-core/agent-session';
import type { Context } from 'hono';
import type { Authorizer, GetPermissionsInput } from '../auth/authorizer';
import type { ResolveRequestContext } from '../auth/identity';
import type { IAccessControlStore } from '../db/accessControlStore';
import type { IAgentStore } from '../db/agentStore';
import type { IArtifactStore } from '../db/artifactStore';
import type { ISandboxEnvironmentStore } from '../db/sandboxEnvironmentStore';
import type { IScheduleStore } from '../db/scheduleStore';
import type { ITeamStore } from '../db/teamStore';
import { listPermissionsRoute } from '../routes/permissionRoutes';
import { toListPermissionsData, type ListPermissionsRequest } from '../schemas/permissions';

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

export function createPermissionsRouter<TTransaction>(deps: PermissionsRouterDeps<TTransaction>) {
  const listHandler: RouteHandler<typeof listPermissionsRoute> = async c => {
    const body: ListPermissionsRequest = c.req.valid('json');
    const requestContext = deps.resolveRequestContext(c);
    const data = await Promise.all(
      body.resources.map(async ({ resource_type: resourceType, resource_ids: resourceIds }) => {
        let input: GetPermissionsInput;
        if (resourceType === 'tenant') {
          input = { resourceType: 'tenant', requestContext, resourceIds };
        } else if (resourceType === 'agent') {
          input = {
            resourceType: 'agent',
            requestContext,
            resourceIds,
            store: deps.resolveAgentStore(c),
          };
        } else if (resourceType === 'schedule') {
          input = {
            resourceType: 'schedule',
            requestContext,
            resourceIds,
            store: deps.scheduleStore,
          };
        } else if (resourceType === 'sandbox_environment') {
          input = {
            resourceType: 'sandbox_environment',
            requestContext,
            resourceIds,
            store: deps.sandboxEnvironmentStore,
          };
        } else if (resourceType === 'session') {
          input = {
            resourceType: 'session',
            requestContext,
            resourceIds,
            store: deps.sessionStore,
            accessControlStore: deps.accessControlStore,
          };
        } else {
          input = {
            resourceType: 'artifact',
            requestContext,
            resourceIds,
            store: deps.artifactStore,
            accessControlStore: deps.accessControlStore,
            teamStore: deps.teamStore,
          };
        }
        return toListPermissionsData(await deps.authorizer.getPermissions(input));
      }),
    );
    return c.json({ data }, 200);
  };

  const router = new OpenAPIHono();
  router.openapi(listPermissionsRoute, listHandler);
  return router;
}
