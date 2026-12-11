/** Role assignment wire schemas. */
import { z } from '@hono/zod-openapi';
import { TokenPaginationSchema } from '@truefoundry/trueforge-core/agent-session';
import { PAGE_LIMIT } from './common';
import { ResourceRoleSchema } from './permissions';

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

export type RoleAssignmentResourceType = z.infer<typeof RoleAssignmentResourceTypeSchema>;
export type RoleAssignment = z.infer<typeof RoleAssignmentSchema>;
