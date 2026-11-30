import { SubjectSchema, type Subject, type TokenPagination } from '@truefoundry/trueforge-core/agent-session';
import {
  decodeOffsetPageToken,
  paginateOffsetRows,
} from '@truefoundry/trueforge-core/agent-session/store/OffsetPageToken';
import { sql, type ExpressionBuilder, type Kysely } from 'kysely';
import { ArtifactFilesMetadataSchema, type ArtifactFilesMetadata } from '../../../schemas/artifact';
import {
  type ArtifactRecord,
  type ArtifactVersionRecord,
  type CreateArtifactVersionInput,
  type GetArtifactInput,
  type IArtifactStore,
  type ListArtifactsInput,
  type ListSessionArtifactsInput,
  type UpdateArtifactInput,
} from '../../artifactStore';
import { jsonbBind, jsonText, nowIso } from '../sqlExpressions';
import type { Database } from '../types';

/** Column list projecting JSONB columns as parsed JSON (see JSON_RESULT_COLUMNS). */
function recordColumns(eb: ExpressionBuilder<Database, 'artifact'>) {
  return [
    'id' as const,
    'tenant_id' as const,
    'name' as const,
    'latest_version' as const,
    'latest_entry_point' as const,
    jsonText<Subject>(eb.ref('created_by_subject')).as('created_by_subject'),
    'created_by_session_id' as const,
    'created_by_agent_id' as const,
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

function toArtifactRecord(row: {
  id: string;
  tenant_id: string;
  name: string;
  latest_version: number;
  latest_entry_point: string | null;
  created_by_subject: Subject;
  created_by_session_id: string;
  created_by_agent_id: string | null;
  created_at: string;
  updated_at: string;
}): ArtifactRecord {
  return { ...row, created_by_subject: SubjectSchema.parse(row.created_by_subject) };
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
      .where('id', '=', input.id)
      .executeTakeFirst();
    return row === undefined ? undefined : toArtifactRecord(row);
  }

  async updateArtifact(input: UpdateArtifactInput): Promise<ArtifactRecord | undefined> {
    const row = await this.#db
      .updateTable('artifact')
      .set({ name: input.name, updated_at: nowIso() })
      .where('tenant_id', '=', input.tenant_id)
      .where('id', '=', input.id)
      .where(sql`json_extract(created_by_subject, '$.subject_id')`, '=', input.created_by_subject_id)
      .returning(recordColumns)
      .executeTakeFirst();
    return row === undefined ? undefined : toArtifactRecord(row);
  }

  async listArtifacts(input: ListArtifactsInput): Promise<{ data: ArtifactRecord[]; pagination: TokenPagination }> {
    const offset = decodeOffsetPageToken(input.page_token);
    let query = this.#db
      .selectFrom('artifact')
      .select(recordColumns)
      .where('tenant_id', '=', input.tenant_id)
      .where(sql`json_extract(created_by_subject, '$.subject_id')`, '=', input.created_by_subject_id);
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
        const latest = { latest_entry_point: input.files_metadata.entry_point, updated_at: timestamp };
        const createdBySubjectId = input.created_by_subject.subject_id;
        // Creates at version 1 or bumps the caller's artifact; no row when it is missing (without a name),
        // in another tenant, or not the caller's.
        const artifact =
          input.name === null
            ? await db
                .updateTable('artifact')
                .set(eb => ({ latest_version: eb('latest_version', '+', 1), ...latest }))
                .where('tenant_id', '=', input.tenant_id)
                .where('id', '=', input.artifact_id)
                .where(sql`json_extract(created_by_subject, '$.subject_id')`, '=', createdBySubjectId)
                .returning('latest_version')
                .executeTakeFirst()
            : await db
                .insertInto('artifact')
                .values({
                  id: input.artifact_id,
                  name: input.name,
                  tenant_id: input.tenant_id,
                  latest_version: 1,
                  ...latest,
                  created_by_subject: jsonbBind(input.created_by_subject),
                  created_by_session_id: input.created_by_session_id,
                  created_by_agent_id: input.created_by_agent_id,
                  created_at: timestamp,
                })
                .onConflict(oc =>
                  oc
                    .column('id')
                    .doUpdateSet(eb => ({ latest_version: eb('artifact.latest_version', '+', 1), ...latest }))
                    .where('artifact.tenant_id', '=', input.tenant_id)
                    .where(sql`json_extract(artifact.created_by_subject, '$.subject_id')`, '=', createdBySubjectId),
                )
                .returning('latest_version')
                .executeTakeFirst();
        if (artifact === undefined) {
          return undefined;
        }
        const row = await db
          .insertInto('artifact_version')
          .values({
            artifact_id: input.artifact_id,
            version: artifact.latest_version,
            files_metadata: jsonbBind(input.files_metadata),
            created_by_subject: jsonbBind(input.created_by_subject),
            created_by_session_id: input.created_by_session_id,
            created_by_agent_id: input.created_by_agent_id,
            created_at: timestamp,
          })
          .returning(versionColumns)
          .executeTakeFirstOrThrow();
        return toVersionRecord(row);
      });
  }
}
