/** Roles grantable on resources. */
import { z } from '@hono/zod-openapi';

export const RoleSchema = z
  .enum(['session-viewer', 'artifact-viewer', 'artifact-editor', 'artifact-manager'])
  .describe('Role granted to a subject on a resource.')
  .openapi('Role');

export type Role = z.infer<typeof RoleSchema>;

/** Most distinct resource ids one role grant read accepts. */
export const ROLE_GRANT_MAX_RESOURCE_IDS = 100;
