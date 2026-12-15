/** Role assignment wire schemas. */
import { z } from '@hono/zod-openapi';
import { SubjectSchema, TokenPaginationSchema } from '@truefoundry/trueforge-core/agent-session';
import { ACCESS_CONTROL_SUBJECT_TYPES } from '../db/accessControlStore';
import { PAGE_LIMIT } from './common';
import { PermissionResourceTypeSchema } from './permissions';
import { ResourceRoleSchema, ROLE_GRANT_MAX_RESOURCE_IDS } from './roles';

// Grants and revokes together lock at most ROLE_GRANT_MAX_RESOURCE_IDS resources.
const ROLE_ASSIGNMENT_MAX_CHANGES_PER_LIST = ROLE_GRANT_MAX_RESOURCE_IDS / 2;

export const RoleAssignmentResourceTypeSchema = PermissionResourceTypeSchema.extract(['artifact'])
  .describe('Kind of resource the roles are granted on.')
  .openapi('RoleAssignmentResourceType');

export const RoleAssignmentSubjectTypeSchema = z
  .enum([...ACCESS_CONTROL_SUBJECT_TYPES, 'tenant'])
  .describe('Kind of subject. A `tenant` subject is everyone in the tenant.')
  .openapi('RoleAssignmentSubjectType');

export const RoleAssignmentSubjectSchema = z
  .object({
    ...SubjectSchema.shape,
    subject_type: RoleAssignmentSubjectTypeSchema,
    subject_display_name: SubjectSchema.shape.subject_display_name.describe(
      'Human-readable name; the subject ID when no name is known.',
    ),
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

export const RoleAssignmentResourceSchema = z
  .object({
    resource_type: RoleAssignmentResourceTypeSchema,
    resource_id: z.string().min(1).describe('ID of the resource.'),
  })
  .strict()
  .openapi('RoleAssignmentResource');

export const ListRoleAssignmentsRequestQuerySchema = z
  .object({
    ...RoleAssignmentResourceSchema.shape,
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

export const RoleAssignmentGrantSubjectSchema = RoleAssignmentSubjectSchema.omit({ subject_display_name: true })
  .extend({
    subject_id: z.string().min(1).max(255).describe('ID of the subject; your tenant ID for a `tenant` subject.'),
  })
  .openapi('RoleAssignmentGrantSubject');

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
    resource_id: RoleAssignmentResourceSchema.shape.resource_id,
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
export type RoleAssignmentGrant = z.infer<typeof RoleAssignmentGrantSchema>;
export type RoleAssignmentRevocation = z.infer<typeof RoleAssignmentRevocationSchema>;
