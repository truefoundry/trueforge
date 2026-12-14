/** Role assignment wire schemas. */
import { z } from '@hono/zod-openapi';
import { TokenPaginationSchema } from '@truefoundry/trueforge-core/agent-session';
import { PAGE_LIMIT } from './common';
import { ResourceRoleSchema, ROLE_GRANT_MAX_RESOURCE_IDS } from './permissions';

// Grants and revokes together lock at most ROLE_GRANT_MAX_RESOURCE_IDS resources.
const ROLE_ASSIGNMENT_MAX_CHANGES_PER_LIST = ROLE_GRANT_MAX_RESOURCE_IDS / 2;

export const RoleAssignmentResourceTypeSchema = z
  .enum(['session', 'artifact'])
  .describe('Kind of resource the roles are granted on.')
  .openapi('RoleAssignmentResourceType');

export const RoleAssignmentSubjectTypeSchema = z
  .enum(['user', 'team', 'virtual_account', 'tenant'])
  .describe('Kind of subject. A `tenant` subject is everyone in the tenant.')
  .openapi('RoleAssignmentSubjectType');

export const RoleAssignmentSubjectSchema = z
  .object({
    subject_type: RoleAssignmentSubjectTypeSchema,
    subject_id: z.string().describe('ID of the subject.'),
    subject_display_name: z.string().describe('Human-readable name; the subject ID when no name is known.'),
  })
  .strict()
  .openapi('RoleAssignmentSubject');

export const RoleAssignmentSchema = z
  .object({
    subject: RoleAssignmentSubjectSchema,
    role: ResourceRoleSchema,
    created_at: z.iso.datetime().describe('When the role was granted (ISO-8601 UTC).'),
  })
  .strict()
  .openapi('RoleAssignment');

export const ListRoleAssignmentsRequestQuerySchema = z
  .object({
    resource_type: RoleAssignmentResourceTypeSchema,
    resource_id: z.string().min(1).describe('ID of the resource.'),
    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(PAGE_LIMIT)
      .optional()
      .default(PAGE_LIMIT)
      .describe(`Page size. Defaults to ${String(PAGE_LIMIT)}`),
    page_token: z.string().optional().describe('Opaque token from a previous response `next_page_token`.'),
  })
  .openapi('ListRoleAssignmentsRequestQuery');

export const ListRoleAssignmentsResponseSchema = z
  .object({
    data: z.array(RoleAssignmentSchema),
    pagination: TokenPaginationSchema,
  })
  .openapi('ListRoleAssignmentsResponse');

export const RoleAssignmentGrantSubjectSchema = z
  .object({
    subject_type: RoleAssignmentSubjectTypeSchema,
    subject_id: z.string().min(1).max(255).describe('ID of the subject; your tenant ID for a `tenant` subject.'),
  })
  .strict()
  .openapi('RoleAssignmentGrantSubject');

export const RoleAssignmentResourceSchema = z
  .object({
    resource_type: RoleAssignmentResourceTypeSchema,
    resource_id: z.string().min(1).describe('ID of the resource.'),
  })
  .strict()
  .openapi('RoleAssignmentResource');

export const RoleAssignmentGrantSchema = z
  .object({
    subject: RoleAssignmentGrantSubjectSchema,
    role: ResourceRoleSchema,
    resource: RoleAssignmentResourceSchema,
  })
  .strict()
  .openapi('RoleAssignmentGrant');

export const RoleAssignmentRevocationSchema = z
  .object({
    subject_id: z.string().min(1).describe('ID of the subject; your tenant ID for everyone in the tenant.'),
    resource_id: z.string().min(1).describe('ID of the session or artifact.'),
  })
  .strict()
  .openapi('RoleAssignmentRevocation');

export const UpdateRoleAssignmentsRequestSchema = z
  .object({
    grant: z
      .array(RoleAssignmentGrantSchema)
      .max(ROLE_ASSIGNMENT_MAX_CHANGES_PER_LIST)
      .optional()
      .default([])
      .describe(`Roles to grant (up to ${String(ROLE_ASSIGNMENT_MAX_CHANGES_PER_LIST)}).`),
    revoke: z
      .array(RoleAssignmentRevocationSchema)
      .max(ROLE_ASSIGNMENT_MAX_CHANGES_PER_LIST)
      .optional()
      .default([])
      .describe(
        `Subjects whose roles on a resource are removed (up to ${String(ROLE_ASSIGNMENT_MAX_CHANGES_PER_LIST)}).`,
      ),
  })
  .strict()
  .refine(body => body.grant.length + body.revoke.length > 0, {
    message: 'At least one role to grant or revoke is required.',
  })
  .openapi('UpdateRoleAssignmentsRequest');

export const UpdateRoleAssignmentsResponseSchema = z.object({}).openapi('UpdateRoleAssignmentsResponse');

export type RoleAssignmentResourceType = z.infer<typeof RoleAssignmentResourceTypeSchema>;
export type RoleAssignment = z.infer<typeof RoleAssignmentSchema>;
