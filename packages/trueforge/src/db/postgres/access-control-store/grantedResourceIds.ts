import type { Kysely } from 'kysely';
import { rolesGranting } from '../../../schemas/roles';
import { toStoredGrantSubjects, type ListGrantedResourceIdsInput } from '../../accessControlStore';
import type { Database } from '../types';

/** Ids of `resource_type` resources granted to any of `subjects` with a role allowing `action`. */
export async function listGrantedResourceIds(
  db: Kysely<Database>,
  input: ListGrantedResourceIdsInput,
): Promise<string[]> {
  const subjects = toStoredGrantSubjects(input);
  const roles = rolesGranting({ resource_type: input.resource_type, action: input.action });
  if (subjects.length === 0 || roles.length === 0) {
    return [];
  }
  const rows = await db
    .selectFrom('access_control')
    .select('resource_id')
    .distinct()
    .where('tenant_id', '=', input.tenant_id)
    .where('resource_type', '=', input.resource_type)
    .where('role', 'in', roles)
    .where(eb =>
      eb.or(
        subjects.map(subject =>
          eb.and([eb('subject_type', '=', subject.subject_type), eb('subject_id', '=', subject.subject_id)]),
        ),
      ),
    )
    .execute();
  return rows.map(row => row.resource_id);
}
