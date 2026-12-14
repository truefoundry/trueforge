import {
  SubjectSchema,
  type GetOwnedIdsInput,
  type Subject,
  type TokenPagination,
} from '@truefoundry/trueforge-core/agent-session';
import {
  decodeOffsetPageToken,
  paginateOffsetRows,
} from '@truefoundry/trueforge-core/agent-session/store/OffsetPageToken';
import { ArtifactFilesMetadataSchema, type ArtifactFilesMetadata } from '@truefoundry/trueforge-core/core';
import { sql, type ExpressionBuilder, type Kysely } from 'kysely';
import { toStoredGrantSubjects } from '../../accessControlStore';
import {
  ARTIFACT_READ_ROLES,
  type ArtifactRecord,
  type ArtifactVersionRecord,
  type CreateArtifactVersionInput,
  type GetArtifactInput,
  type IArtifactStore,
  type ListArtifactsInput,
  type ListSessionArtifactsInput,
  type UpdateArtifactInput,
} from '../../artifactStore';
import type { GetCreatorIdsInput } from '../../resourceOwnershipStore';
import { jsonbBind, jsonText, nowIso } from '../sqlExpressions';
import type { Database } from '../types';

/** Column list projecting JSONB columns as parsed JSON (see JSON_RESULT_COLUMNS). */
function recordColumns(eb: ExpressionBuilder<Database, 'artifact'>) {
  return [
    'id' as const,
    'name' as const,
    jsonText<Subject>(eb.ref('created_by_subject')).as('created_by_subject'),
    jsonText<ArtifactFilesMetadata>(eb.ref('latest_file_metadata')).as('latest_file_metadata'),
    'created_at' as const,
    'updated_at' as const,
  ];
}

function versionColumns(eb: ExpressionBuilder<Database, 'artifact_version'>) {
  return [
    'artifact_id' as const,
    'version' as const,
    jsonText<ArtifactFilesMetadata>(eb.ref('files_metadata')).as('files_metadata'),
    jsonText<Subject>(eb.ref('created_by_subject')).as('created_by_subject'),
    'created_by_session_id' as const,
    'created_by_agent_id' as const,
    'created_at' as const,
  ];
}

function toArtifactRecord(row: ArtifactRecord): ArtifactRecord {
  return {
    ...row,
    created_by_subject: SubjectSchema.parse(row.created_by_subject),
    latest_file_metadata: ArtifactFilesMetadataSchema.parse(row.latest_file_metadata),
  };
}

function toVersionRecord(row: ArtifactVersionRecord): ArtifactVersionRecord {
  return {
    ...row,
    files_metadata: ArtifactFilesMetadataSchema.parse(row.files_metadata),
    created_by_subject: SubjectSchema.parse(row.created_by_subject),
  };
}

export class SqliteArtifactStore implements IArtifactStore {
  readonly #db: Kysely<Database>;

  constructor(db: Kysely<Database>) {
    this.#db = db;
  }

  async getArtifact(input: GetArtifactInput): Promise<ArtifactRecord | undefined> {
    const row = await this.#db
      .selectFrom('artifact')
      .select(recordColumns)
      .where('tenant_id', '=', input.tenant_id)
      .where('latest_file_metadata', 'is not', null)
      .where('id', '=', input.id)
      .executeTakeFirst();
    return row === undefined ? undefined : toArtifactRecord(row);
  }

  async updateArtifact(input: UpdateArtifactInput): Promise<ArtifactRecord | undefined> {
    const row = await this.#db
      .updateTable('artifact')
      .set({ name: input.name, updated_at: nowIso() })
      .where('tenant_id', '=', input.tenant_id)
      .where('latest_file_metadata', 'is not', null)
      .where('id', '=', input.id)
      .returning(recordColumns)
      .executeTakeFirst();
    return row === undefined ? undefined : toArtifactRecord(row);
  }

  async listArtifacts(input: ListArtifactsInput): Promise<{ data: ArtifactRecord[]; pagination: TokenPagination }> {
    const offset = decodeOffsetPageToken(input.page_token);
    const subjects = toStoredGrantSubjects({ tenant_id: input.tenant_id, subjects: input.granted_to_subjects });
    const grantedIds =
      subjects.length === 0
        ? []
        : (
            await this.#db
              .selectFrom('access_control')
              .select('resource_id')
              .distinct()
              .where('tenant_id', '=', input.tenant_id)
              .where('resource_type', '=', 'artifact')
              .where('role', 'in', ARTIFACT_READ_ROLES)
              .where(grant =>
                grant.or(
                  subjects.map(subject =>
                    grant.and([
                      grant('subject_type', '=', subject.subject_type),
                      grant('subject_id', '=', subject.subject_id),
                    ]),
                  ),
                ),
              )
              .execute()
          ).map(row => row.resource_id);
    let query = this.#db
      .selectFrom('artifact')
      .select(recordColumns)
      .where('tenant_id', '=', input.tenant_id)
      .where('latest_file_metadata', 'is not', null)
      .where(eb => {
        const createdByCaller = eb(
          sql`json_extract(created_by_subject, '$.subject_id')`,
          '=',
          input.created_by_subject_id,
        );
        return grantedIds.length === 0 ? createdByCaller : eb.or([createdByCaller, eb('id', 'in', grantedIds)]);
      });
    if (input.name !== undefined) {
      // Case-insensitive name substring search.
      query = query.where(sql<boolean>`instr(lower(name), lower(${input.name})) > 0`);
    }
    const rows = await query
      .orderBy('updated_at', 'desc')
      .orderBy('id')
      .limit(input.limit + 1)
      .offset(offset)
      .execute();
    const { data, pagination } = paginateOffsetRows(rows, input.limit, offset);
    return { data: data.map(toArtifactRecord), pagination };
  }

  async listSessionArtifacts(input: ListSessionArtifactsInput): Promise<ArtifactRecord[]> {
    const rows = await this.#db
      .selectFrom('artifact')
      .select(recordColumns)
      .where('tenant_id', '=', input.tenant_id)
      .where('latest_file_metadata', 'is not', null)
      .where(eb =>
        eb.exists(
          eb
            .selectFrom('artifact_version')
            .select('artifact_version.artifact_id')
            .whereRef('artifact_version.artifact_id', '=', 'artifact.id')
            .where('artifact_version.created_by_session_id', '=', input.session_id),
        ),
      )
      .orderBy('updated_at', 'desc')
      .orderBy('id')
      .execute();
    return rows.map(toArtifactRecord);
  }

  async createVersion(input: CreateArtifactVersionInput): Promise<ArtifactVersionRecord | undefined> {
    // BEGIN IMMEDIATE takes the write lock up front so the artifact bump and version insert cannot race another writer.
    return this.#db
      .transaction()
      .setAccessMode('read write')
      .execute(async db => {
        const timestamp = nowIso();
        if (input.name !== null) {
          await db
            .insertInto('artifact')
            .values({
              id: input.artifact_id,
              name: input.name,
              tenant_id: input.tenant_id,
              latest_version: 0,
              latest_file_metadata: jsonbBind(input.files_metadata),
              created_by_subject: jsonbBind(input.created_by_subject),
              created_by_session_id: input.created_by_session_id,
              created_by_agent_id: input.created_by_agent_id,
              created_at: timestamp,
              updated_at: timestamp,
            })
            .onConflict(oc => oc.column('id').doNothing())
            .execute();
        }
        // No row when the artifact is missing or in another tenant.
        let artifactQuery = db
          .selectFrom('artifact')
          .select('latest_version')
          .where('tenant_id', '=', input.tenant_id)
          .where('id', '=', input.artifact_id);
        if (input.name !== null) {
          // A create never adds a version to an artifact another subject created under the same id.
          artifactQuery = artifactQuery.where(
            sql`json_extract(created_by_subject, '$.subject_id')`,
            '=',
            input.created_by_subject.subject_id,
          );
        }
        const artifact = await artifactQuery.executeTakeFirst();
        if (artifact === undefined) {
          return undefined;
        }
        const version = artifact.latest_version + 1;
        const row = await db
          .insertInto('artifact_version')
          .values({
            artifact_id: input.artifact_id,
            version,
            files_metadata: jsonbBind(input.files_metadata),
            created_by_subject: jsonbBind(input.created_by_subject),
            created_by_session_id: input.created_by_session_id,
            created_by_agent_id: input.created_by_agent_id,
            created_at: timestamp,
          })
          .returning(versionColumns)
          .executeTakeFirstOrThrow();
        await db
          .updateTable('artifact')
          .set({
            latest_version: version,
            latest_file_metadata: jsonbBind(input.files_metadata),
            updated_at: timestamp,
          })
          .where('tenant_id', '=', input.tenant_id)
          .where('id', '=', input.artifact_id)
          .execute();
        return toVersionRecord(row);
      });
  }

  async getOwnedIds(input: GetOwnedIdsInput): Promise<readonly string[]> {
    if (input.ids.length === 0) {
      return [];
    }
    const rows = await this.#db
      .selectFrom('artifact')
      .select('id')
      .where('tenant_id', '=', input.tenant_id)
      .where('latest_file_metadata', 'is not', null)
      .where('id', 'in', [...input.ids])
      .where(sql`json_extract(created_by_subject, '$.subject_id')`, '=', input.subject_id)
      .execute();
    return rows.map(row => row.id);
  }

  async getCreatorIds(input: GetCreatorIdsInput): Promise<ReadonlyMap<string, string>> {
    if (input.resource_ids.length === 0) {
      return new Map();
    }
    const rows = await this.#db
      .selectFrom('artifact')
      .select(['id', sql<string>`json_extract(created_by_subject, '$.subject_id')`.as('creator_id')])
      .where('tenant_id', '=', input.tenant_id)
      .where('latest_file_metadata', 'is not', null)
      .where('id', 'in', [...input.resource_ids])
      .execute();
    return new Map(rows.map(row => [row.id, row.creator_id]));
  }
}
