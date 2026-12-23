import { HTTPException } from 'hono/http-exception';

import {
  type AgentAction,
  type AgentListAccess,
  type Authorizer,
  type GetPermissionsInput,
  resolveArtifactPermissions,
  resolveSandboxEnvironmentPermissions,
  resolveSchedulePermissions,
  resolveSessionPermissions,
} from '../auth/authorizer';
import { canManageOrDeleteEnvironment, type RequestContext } from '../auth/identity';
import type { AgentRecord } from '../db/agentStore';
import type { ResolvedPermissions, ResourcePermission } from '../schemas/permissions';
import {
  emptyPermissionsByResourceId,
  resolvedPermissions,
  TENANT_CREATE_AGENT_PERMISSIONS,
  TENANT_CREATE_SANDBOX_ENVIRONMENT_PERMISSIONS,
} from '../schemas/permissions';
import type { AgentPermission, TrueFoundryServiceFoundryServerClient } from './TrueFoundryServiceFoundryServerClient';

const permissionByAction: Record<AgentAction, AgentPermission> = {
  read: 'READ_AGENT',
  use: 'USE_AGENT',
  manage: 'MANAGE_AGENT',
  delete: 'DELETE_AGENT',
};

const resourcePermissionByAgentPermission = {
  USE_AGENT: 'USE',
  MANAGE_AGENT: 'MANAGE',
  DELETE_AGENT: 'DELETE',
} as const satisfies Partial<Record<AgentPermission, ResourcePermission>>;

const mappableAgentPermissions = ['USE_AGENT', 'MANAGE_AGENT', 'DELETE_AGENT'] as const;

function allowsAction(permissions: readonly AgentPermission[], action: AgentAction): boolean {
  return permissions.includes(permissionByAction[action]);
}

function toResourcePermissions(permissions: readonly AgentPermission[]): ResourcePermission[] {
  return mappableAgentPermissions
    .filter(agentPermission => permissions.includes(agentPermission))
    .map(agentPermission => resourcePermissionByAgentPermission[agentPermission]);
}

function requireUserCredential(context: RequestContext): string {
  if (context.user_credential === null) {
    throw new HTTPException(401, { message: 'Authentication token required for agent authorization' });
  }
  return context.user_credential;
}

export class TrueFoundryAuthorizer implements Authorizer {
  readonly #client: TrueFoundryServiceFoundryServerClient;

  constructor(client: TrueFoundryServiceFoundryServerClient) {
    this.#client = client;
  }

  async listAgentsWithAccess(input: { context: RequestContext; action: AgentAction }): Promise<AgentListAccess> {
    const permissions = await this.#client.getAgentPermissions({
      accessToken: requireUserCredential(input.context),
    });
    return {
      kind: 'agent_external_ids',
      agent_external_ids: Object.entries(permissions)
        .filter(([, granted]) => allowsAction(granted, input.action))
        .map(([externalId]) => externalId),
    };
  }

  async canAccessAgent(input: { context: RequestContext; action: AgentAction; agent: AgentRecord }): Promise<boolean> {
    if (input.agent.external_id === null) {
      return false;
    }
    const permissions = await this.#client.getAgentPermissions({
      accessToken: requireUserCredential(input.context),
      externalIds: [input.agent.external_id],
    });
    return allowsAction(permissions[input.agent.external_id] ?? [], input.action);
  }

  async getPermissions(input: GetPermissionsInput): Promise<ResolvedPermissions> {
    const { requestContext, resourceIds } = input;

    if (input.resourceType === 'tenant') {
      const tenantPermissions = await this.#client.getTenantPermissions({
        accessToken: requireUserCredential(requestContext),
      });
      const agent = tenantPermissions.includes('CREATE_AGENT') ? [...TENANT_CREATE_AGENT_PERMISSIONS] : [];
      const sandbox_environment = canManageOrDeleteEnvironment(requestContext, { action: 'create' })
        ? [...TENANT_CREATE_SANDBOX_ENVIRONMENT_PERMISSIONS]
        : [];
      return resolvedPermissions('tenant', { agent, sandbox_environment });
    }

    if (input.resourceType === 'agent') {
      const data = emptyPermissionsByResourceId(resourceIds);
      const agents = await input.store.getExternalIdsByIds({
        tenant_id: requestContext.tenant_id,
        ids: resourceIds,
      });
      if (agents.length === 0) {
        return resolvedPermissions('agent', data);
      }
      const permissions = await this.#client.getAgentPermissions({
        accessToken: requireUserCredential(requestContext),
        externalIds: agents.map(agent => agent.external_id),
      });
      for (const agent of agents) {
        data[agent.id] = toResourcePermissions(permissions[agent.external_id] ?? []);
      }
      return resolvedPermissions('agent', data);
    }

    if (input.resourceType === 'schedule') {
      return resolveSchedulePermissions(input);
    }

    if (input.resourceType === 'sandbox_environment') {
      return resolveSandboxEnvironmentPermissions(input);
    }

    if (input.resourceType === 'session') {
      return resolveSessionPermissions(input);
    }

    return resolveArtifactPermissions(input);
  }
}
