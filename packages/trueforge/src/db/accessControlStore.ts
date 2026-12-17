import type { TokenPagination } from '@truefoundry/trueforge-core/agent-session';
import type { ResolvedPermission } from '../schemas/permissions';
import { ROLE_GRANT_MAX_RESOURCE_IDS, type Role, type RoleResourceType } from '../schemas/roles';

export const SESSION_RESOURCE_TYPE = 'session';
/** `subject_id` of a `user` row that grants everyone in the tenant. */
export const ALL_USERS_SUBJECT_ID = '*';

export const ACCESS_CONTROL_SUBJECT_TYPES = ['user', 'team', 'virtual_account'] as const;
export type AccessControlSubjectType = (typeof ACCESS_CONTROL_SUBJECT_TYPES)[number];

/** A subject as stored: `user` with `ALL_USERS_SUBJECT_ID` is everyone in the tenant. */
export interface RoleGrantSubject {
  subject_type: AccessControlSubjectType;
  subject_id: string;
}

export interface AccessGrantRecord {
  tenant_id: string;
  session_id: string;
  subject_type: AccessControlSubjectType;
  subject_id: string;
  /** ISO-8601 UTC instant. */
  created_at: string;
}

export interface CreateAccessGrantsInput {
  tenant_id: string;
  session_id: string;
  /** Non-empty and de-duplicated by the caller. */
  subjects: RoleGrantSubject[];
}

export interface ListAccessGrantsInput {
  tenant_id: string;
  session_ids: readonly string[];
  /** When set, only grants for these subjects. */
  subjects?: readonly RoleGrantSubject[];
}

export interface DeleteAccessGrantsInput {
  tenant_id: string;
  session_id: string;
  /** Non-empty and de-duplicated by the caller. */
  subjects: RoleGrantSubject[];
}

export interface RoleGrantRecord extends RoleGrantSubject {
  resource_id: string;
  role: string;
  /** ISO-8601 UTC instant. */
  created_at: string;
}

export interface ListSubjectRoleGrantsInput {
  tenant_id: string;
  resource_type: string;
  resource_ids: readonly string[];
  subjects: readonly RoleGrantSubject[];
}

/** De-duplicated `resource_ids`; throws when more than `ROLE_GRANT_MAX_RESOURCE_IDS` remain. */
export function distinctRoleGrantResourceIds(resource_ids: readonly string[]): string[] {
  const distinct = [...new Set(resource_ids)];
  if (distinct.length > ROLE_GRANT_MAX_RESOURCE_IDS) {
    throw new Error(
      `Role grant reads accept at most ${String(ROLE_GRANT_MAX_RESOURCE_IDS)} distinct resource ids, got ${String(distinct.length)}`,
    );
  }
  return distinct;
}

export interface ListGrantedResourceIdsInput {
  tenant_id: string;
  resource_type: Extract<RoleResourceType, 'artifact'>;
  /** Only grants whose role allows this action. */
  action: ResolvedPermission;
  subjects: readonly RoleGrantSubject[];
}

export interface ListResourceRoleGrantsInput {
  tenant_id: string;
  resource_type: string;
  resource_id: string;
  limit: number;
  page_token: string | undefined;
}

export interface CreateRoleGrantsInput {
  tenant_id: string;
  grants: readonly { resource_type: string; resource_id: string; subject: RoleGrantSubject; role: Role }[];
}

export interface DeleteRoleGrantsInput {
  tenant_id: string;
  /** Every role `subject_id` holds on `resource_id` is removed, whatever the resource type. */
  revocations: readonly { resource_id: string; subject_id: string }[];
}

export interface IAccessControlStore<TTransaction = never> {
  /** Grants any of `subjects` holds on `resource_ids`. Throws when `distinctRoleGrantResourceIds` does. */
  listSubjectRoleGrants(input: ListSubjectRoleGrantsInput): Promise<RoleGrantRecord[]>;
  /**
   * `listSubjectRoleGrants` inside `transaction`, first locking each of `resource_ids` until it ends
   * (even with no `subjects`), so concurrent role updates on a resource run one at a time.
   */
  listSubjectRoleGrantsForUpdate(
    input: ListSubjectRoleGrantsInput,
    transaction: TTransaction,
  ): Promise<RoleGrantRecord[]>;
  /** Grants on one resource, oldest first. */
  listResourceRoleGrants(
    input: ListResourceRoleGrantsInput,
  ): Promise<{ data: RoleGrantRecord[]; pagination: TokenPagination }>;
  /**
   * Inserts the grants in one statement; existing grants are left untouched. Callers check the resources exist.
   * Throws without writing when a role is not a `Role`.
   */
  createRoleGrants(input: CreateRoleGrantsInput, transaction?: TTransaction): Promise<void>;
  /** Deletes the revoked grants in one statement; revocations without a grant are ignored. */
  deleteRoleGrants(input: DeleteRoleGrantsInput, transaction?: TTransaction): Promise<void>;
  /**
   * Inserts the grants in one statement, so either all land or none do; existing grants are left
   * untouched. Callers check the session exists.
   */
  createAccessGrants(input: CreateAccessGrantsInput, transaction?: TTransaction): Promise<void>;
  /** Ordered by (session_id, created_at, subject_id). */
  listAccessGrants(input: ListAccessGrantsInput, transaction?: TTransaction): Promise<AccessGrantRecord[]>;
  /** Deletes the subjects' grants in one statement; subjects without a grant are ignored. */
  deleteAccessGrants(input: DeleteAccessGrantsInput, transaction?: TTransaction): Promise<void>;
}
