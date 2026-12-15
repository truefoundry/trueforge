/** Role assignment wire schemas. */
import { z } from '@hono/zod-openapi';
import { SubjectSchema, TokenPaginationSchema } from '@truefoundry/trueforge-core/agent-session';
import { ACCESS_CONTROL_SUBJECT_TYPES } from '../db/accessControlStore';
import { PAGE_LIMIT } from './common';
import { ROLE_GRANT_MAX_RESOURCE_IDS, RoleSchema, type RoleResourceType } from './roles';

// Grants and revokes together lock at most ROLE_GRANT_MAX_RESOURCE_IDS resources.
const ROLE_ASSIGNMENT_MAX_CHANGES_PER_LIST = ROLE_GRANT_MAX_RESOURCE_IDS / 2;

const ROLE_ASSIGNMENT_RESOURCE_TYPES = ['artifact'] as const satisfies readonly RoleResourceType[];

export const RoleAssignmentSubjectSchema = SubjectSchema.omit({ subject_display_name: true })
  .extend({
    subject_type: z
      .enum([...ACCESS_CONTROL_SUBJECT_TYPES, 'tenant'])
      .describe('Kind of subject. A `tenant` subject is everyone in the tenant.')
      .openapi('RoleAssignmentSubjectType'),
    subject_id: SubjectSchema.shape.subject_id
      .max(255)
      .describe('ID of the subject; your tenant ID for a `tenant` subject.'),
  })
  .openapi('RoleAssignmentSubject');

export const RoleAssignmentResourceSchema = z
  .object({
    resource_type: z
      .enum(ROLE_ASSIGNMENT_RESOURCE_TYPES)
      .describe('Kind of resource the roles are granted on.')
      .openapi('RoleAssignmentResourceType'),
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

export const ListRoleAssignmentsResponseItemSchema = z
  .object({
    subject: z
      .object({
        ...RoleAssignmentSubjectSchema.shape,
        subject_display_name: SubjectSchema.shape.subject_display_name.describe(
          'Human-readable name; the subject ID when no name is known.',
        ),
      })
      .strict()
      .openapi('ListRoleAssignmentsResponseItemSubject'),
    role: RoleSchema,
    created_at: z.iso.datetime().describe('When the role was granted (ISO-8601 UTC).'),
  })
  .strict()
  .openapi('ListRoleAssignmentsResponseItem');

export const ListRoleAssignmentsResponseSchema = z
  .object({
    data: z.array(ListRoleAssignmentsResponseItemSchema),
    pagination: TokenPaginationSchema,
  })
  .openapi('ListRoleAssignmentsResponse');

export const UpdateRoleAssignmentsRequestGrantSchema = z
  .object({
    subject: RoleAssignmentSubjectSchema,
    role: RoleSchema,
    resource: RoleAssignmentResourceSchema,
  })
  .strict()
  .openapi('UpdateRoleAssignmentsRequestGrant');

export const UpdateRoleAssignmentsRequestRevocationSchema = RoleAssignmentSubjectSchema.pick({ subject_id: true })
  .extend(RoleAssignmentResourceSchema.pick({ resource_id: true }).shape)
  .openapi('UpdateRoleAssignmentsRequestRevocation');

export const UpdateRoleAssignmentsRequestSchema = z
  .object({
    grant: z
      .array(UpdateRoleAssignmentsRequestGrantSchema)
      .max(ROLE_ASSIGNMENT_MAX_CHANGES_PER_LIST)
      .optional()
      .default([])
      .describe(`Roles to grant (up to ${String(ROLE_ASSIGNMENT_MAX_CHANGES_PER_LIST)}).`),
    revoke: z
      .array(UpdateRoleAssignmentsRequestRevocationSchema)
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

export type RoleAssignmentSubject = z.infer<typeof RoleAssignmentSubjectSchema>;
export type RoleAssignmentResource = z.infer<typeof RoleAssignmentResourceSchema>;
export type ListRoleAssignmentsResponse = z.infer<typeof ListRoleAssignmentsResponseSchema>;
export type ListRoleAssignmentsResponseItem = z.infer<typeof ListRoleAssignmentsResponseItemSchema>;
export type UpdateRoleAssignmentsRequestGrant = z.infer<typeof UpdateRoleAssignmentsRequestGrantSchema>;
export type UpdateRoleAssignmentsRequestRevocation = z.infer<typeof UpdateRoleAssignmentsRequestRevocationSchema>;
