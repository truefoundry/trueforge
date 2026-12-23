import type { TokenPagination } from '@truefoundry/trueforge-core/agent-session';
import type { ResolvedPermission } from '../schemas/permissions';
import { ROLE_GRANT_MAX_RESOURCE_IDS, type Role, type RoleResourceType } from '../schemas/roles';
import type { SessionGrantSubject, SessionGrantSubjectType } from '../schemas/sessionGrant';

export const SESSION_RESOURCE_TYPE = 'session';
/** `subject_id` of a `user` row that grants everyone in the tenant. */
const ALL_USERS_SUBJECT_ID = '*';

export const ACCESS_CONTROL_SUBJECT_TYPES = ['user', 'team', 'virtual_account'] as const;
export type AccessControlSubjectType = (typeof ACCESS_CONTROL_SUBJECT_TYPES)[number];

export interface StoredGrantSubject {
  subject_type: AccessControlSubjectType;
  subject_id: string;
}

/** A `tenant` subject is everyone in the tenant. */
export interface RoleGrantSubject {
  subject_type: AccessControlSubjectType | 'tenant';
  subject_id: string;
}

/** Tenant subjects are stored as `user` / `*`; another tenant's subject matches nothing and is dropped. */
export function toStoredGrantSubjects(input: {
  tenant_id: string;
  subjects: readonly RoleGrantSubject[];
}): StoredGrantSubject[] {
  return input.subjects.flatMap((subject): StoredGrantSubject[] => {
    if (subject.subject_type !== 'tenant') {
      return [{ subject_type: subject.subject_type, subject_id: subject.subject_id }];
    }
    return subject.subject_id === input.tenant_id ? [{ subject_type: 'user', subject_id: ALL_USERS_SUBJECT_ID }] : [];
  });
}

/** A tenant ID stands for the tenant-wide grant; a raw `*` matches nothing. */
export function toStoredSubjectId(input: { tenant_id: string; subject_id: string }): string | undefined {
  if (input.subject_id === ALL_USERS_SUBJECT_ID) {
    return undefined;
  }
  return input.subject_id === input.tenant_id ? ALL_USERS_SUBJECT_ID : input.subject_id;
}

/** Session grants only expose user and tenant subjects, so other subject types are skipped. */
export function fromStoredGrantSubject(input: {
  tenant_id: string;
  subject_type: AccessControlSubjectType;
  subject_id: string;
}): SessionGrantSubject | undefined {
  if (input.subject_type !== 'user') {
    return undefined;
  }
  return input.subject_id === ALL_USERS_SUBJECT_ID
    ? { subject_type: 'tenant', subject_id: input.tenant_id }
    : { subject_type: 'user', subject_id: input.subject_id };
}

export function fromStoredRoleGrantSubject(input: { tenant_id: string } & StoredGrantSubject): RoleGrantSubject {
  return input.subject_type === 'user' && input.subject_id === ALL_USERS_SUBJECT_ID
    ? { subject_type: 'tenant', subject_id: input.tenant_id }
    : { subject_type: input.subject_type, subject_id: input.subject_id };
}

export interface AccessGrantRecord {
  tenant_id: string;
  session_id: string;
  subject_type: SessionGrantSubjectType;
  subject_id: string;
  /** ISO-8601 UTC instant. */
  created_at: string;
}

export interface CreateAccessGrantsInput {
  tenant_id: string;
  session_id: string;
  /** Non-empty and de-duplicated by the caller. */
  subjects: SessionGrantSubject[];
}

export interface ListAccessGrantsInput {
  tenant_id: string;
  session_ids: readonly string[];
  /** When set, only grants for these subjects. */
  subjects?: readonly SessionGrantSubject[];
}

export interface DeleteAccessGrantsInput {
  tenant_id: string;
  session_id: string;
  /** Non-empty and de-duplicated by the caller. */
  subjects: SessionGrantSubject[];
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
  resource_type: Extract<RoleResourceType, 'artifact' | 'agent'>;
  /** Only grants whose role allows this action. */
  action: ResolvedPermission;
  subjects: readonly RoleGrantSubject[];
}

export interface ListGrantedResourceIdsByRolesInput {
  tenant_id: string;
  resource_type: string;
  /** Only grants of these roles. */
  roles: readonly Role[];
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
  /** Ids of `resource_type` resources granted to any of `subjects` with one of `roles`. */
  listGrantedResourceIdsByRoles(input: ListGrantedResourceIdsByRolesInput): Promise<string[]>;
  /** Ids of `resource_type` resources granted to any of `subjects` with a role allowing `action`. */
  listGrantedResourceIds(input: ListGrantedResourceIdsInput): Promise<string[]>;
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
