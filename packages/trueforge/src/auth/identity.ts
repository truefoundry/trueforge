import type { Subject } from '@truefoundry/trueforge-core/agent-session';
import type { Context } from 'hono';

import configuration, {
  getTrueForgeAuthMode,
  isOidcConfigured,
  isTrueFoundryModeEnabled,
  TrueForgeAuthMode,
} from '../config';
import { RESERVED_SANDBOX_ENVIRONMENT_NAME } from '../schemas/sandboxEnvironment';
import { createTrueFoundryRequestContext } from '../truefoundry/accessToken';
import type { AssumeUser } from './assumeUser';

/** Standalone / default TrueForge admin role string. */
export const STANDALONE_ADMIN_ROLE = 'admin';

export const TRUEFOUNDRY_TENANT_ADMIN_ROLE = 'tenant-admin';

/** Subject type TrueFoundry reports for virtual-account tokens. */
export const TRUEFOUNDRY_VIRTUAL_ACCOUNT_SUBJECT_TYPE = 'serviceaccount';

export interface RequestSubject {
  id: string;
  type: string;
  display_name: string;
}

export interface RequestContext {
  tenant_id: string;
  subject: RequestSubject;
  roles: string[];
  /** Raw bearer token for the caller, or `null` when standalone has no credential. */
  user_credential: string | null;
}

export const STANDALONE_REQUEST_CONTEXT: RequestContext = {
  tenant_id: 'default',
  subject: {
    id: 'trueforge-default',
    type: 'user',
    display_name: 'trueforge-default',
  },
  roles: [STANDALONE_ADMIN_ROLE],
  user_credential: null,
};

export type ResolveRequestContext = (c: Context) => RequestContext;

declare module 'hono' {
  interface ContextVariableMap {
    subject?: RequestSubject;
    request_context?: RequestContext;
    /** Set when service auth applied `assume-user`. */
    assume_user?: AssumeUser;
  }
}

export function resolveRequestContext(c: Context): RequestContext {
  const requestContext = c.get('request_context');
  if (requestContext === undefined) {
    throw new Error('RequestContext missing; auth middleware did not run');
  }
  return requestContext;
}

/**
 * Whether the caller is a TrueForge admin.
 * - Standalone: `roles` includes `admin`
 * - OIDC: `roles` includes configured `OIDC_ADMIN_ROLE_VALUE`
 * - TrueFoundry: `roles` includes `tenant-admin`
 */
export function hasAdminRole(requestContext: Pick<RequestContext, 'roles'>): boolean {
  switch (getTrueForgeAuthMode()) {
    case TrueForgeAuthMode.TrueFoundry:
      return requestContext.roles.includes(TRUEFOUNDRY_TENANT_ADMIN_ROLE);
    case TrueForgeAuthMode.Oidc: {
      if (!isOidcConfigured(configuration)) {
        // this is technically unreachable since case TrueForgeAuthMode.Oidc already ensures OIDC is configured
        return false;
      }
      return requestContext.roles.includes(configuration.OIDC.OIDC_ADMIN_ROLE_VALUE);
    }
    case TrueForgeAuthMode.Standalone:
      return requestContext.roles.includes(STANDALONE_ADMIN_ROLE);
  }
}

/**
 * Whether provider catalogs are editable in this deployment at all, regardless of caller.
 * False in TrueFoundry, where the platform owns them.
 */
export function areCatalogSettingsAvailable(): boolean {
  return getTrueForgeAuthMode() !== TrueForgeAuthMode.TrueFoundry;
}

export type SandboxEnvironmentMutation = 'create' | 'edit' | 'delete' | 'patch';

export function canManageOrDeleteEnvironment(
  requestContext: Pick<RequestContext, 'roles'>,
  options: { action: SandboxEnvironmentMutation; name?: string },
): boolean {
  if (!hasAdminRole(requestContext)) {
    return false;
  }
  if (options.name === RESERVED_SANDBOX_ENVIRONMENT_NAME) {
    return options.action === 'patch';
  }
  return true;
}

/** Update / delete / run-now a schedule (and admin/creator schedule reads). */
export function canEditSchedule(
  requestContext: Pick<RequestContext, 'subject' | 'roles'>,
  created_by_subject_id: string,
): boolean {
  return hasAdminRole(requestContext) || requestContext.subject.id === created_by_subject_id;
}

/** Subject rebuilt from a stored creator snapshot, for work that runs without a live request. */
export function requestSubjectFromCreatedBySubject(subject: Subject): RequestSubject {
  return {
    id: subject.subject_id,
    type: subject.subject_type,
    display_name: subject.subject_display_name,
  };
}

/**
 * Request identity for store resolvers and other work that runs as a persisted creator
 * (schedule dispatch, etc.), not as the live HTTP caller.
 */
export function requestContextFromCreatedBySubject(params: {
  tenant_id: string;
  created_by_subject: Subject;
  user_credential: string | null;
}): RequestContext {
  const base: RequestContext = {
    tenant_id: params.tenant_id,
    subject: requestSubjectFromCreatedBySubject(params.created_by_subject),
    roles: [],
    user_credential: params.user_credential,
  };
  return isTrueFoundryModeEnabled(configuration) ? createTrueFoundryRequestContext(base) : base;
}

/**
 * A context that arrived as JSON has no TrueFoundry token cache. Wrap a fresh one
 * so model and MCP stores can vend on this replica.
 */
export function requestContextFromWire(context: RequestContext): RequestContext {
  return isTrueFoundryModeEnabled(configuration) ? createTrueFoundryRequestContext(context) : context;
}

/** Persistable creator snapshot derived from the authenticated request. */
export function createdBySubjectFromRequestContext(ctx: RequestContext): Subject {
  return {
    subject_id: ctx.subject.id,
    subject_type: ctx.subject.type,
    subject_display_name: ctx.subject.display_name,
  };
}
