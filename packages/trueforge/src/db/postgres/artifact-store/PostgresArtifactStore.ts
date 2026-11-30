import { SubjectSchema, type TokenPagination } from '@truefoundry/trueforge-core/agent-session';
import {
  decodeOffsetPageToken,
  paginateOffsetRows,
} from '@truefoundry/trueforge-core/agent-session/store/OffsetPageToken';
import { sql, type Kysely, type Selectable, type Transaction } from 'kysely';
import { ArtifactFilesMetadataSchema } from '../../../schemas/artifact';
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
import { json, now } from '../sqlExpressions';
import type { ArtifactTable, ArtifactVersionTable, Database } from '../types';

function toArtifactRecord(row: Selectable<ArtifactTable>): ArtifactRecord {
  return {
    id: row.id,
    tenant_id: row.tenant_id,
    name: row.name,
    latest_version: row.latest_version,
    latest_entry_point: row.latest_entry_point,
    created_by_subject: SubjectSchema.parse(row.created_by_subject),
    created_by_session_id: row.created_by_session_id,
    created_by_agent_id: row.created_by_agent_id,
    created_at: row.created_at.toISOString(),
    updated_at: row.updated_at.toISOString(),
  };
}

function toVersionRecord(row: Selectable<ArtifactVersionTable>): ArtifactVersionRecord {
  return {
    artifact_id: row.artifact_id,
    version: row.version,
    files_metadata: ArtifactFilesMetadataSchema.parse(row.files_metadata),
    created_by_subject: SubjectSchema.parse(row.created_by_subject),
    created_by_session_id: row.created_by_session_id,
    created_by_agent_id: row.created_by_agent_id,
    created_at: row.created_at.toISOString(),
  };
}

export class PostgresArtifactStore implements IArtifactStore {
  readonly #db: Kysely<Database>;

  constructor(db: Kysely<Database>) {
    this.#db = db;
  }

  async getArtifact(input: GetArtifactInput): Promise<ArtifactRecord | undefined> {
    const row = await this.#db
      .selectFrom('artifact')
      .selectAll()
      .where('tenant_id', '=', input.tenant_id)
      .where('id', '=', input.id)
      .executeTakeFirst();
    return row === undefined ? undefined : toArtifactRecord(row);
  }

  async updateArtifact(input: UpdateArtifactInput): Promise<ArtifactRecord | undefined> {
    const row = await this.#db
      .updateTable('artifact')
      .set({ name: input.name, updated_at: now() })
      .where('tenant_id', '=', input.tenant_id)
      .where('id', '=', input.id)
      .where(sql`created_by_subject->>'subject_id'`, '=', input.created_by_subject_id)
      .returningAll()
      .executeTakeFirst();
    return row === undefined ? undefined : toArtifactRecord(row);
  }

  async listArtifacts(input: ListArtifactsInput): Promise<{ data: ArtifactRecord[]; pagination: TokenPagination }> {
    const offset = decodeOffsetPageToken(input.page_token);
    let query = this.#db
      .selectFrom('artifact')
      .selectAll()
      .where('tenant_id', '=', input.tenant_id)
      .where(sql`created_by_subject->>'subject_id'`, '=', input.created_by_subject_id);
    if (input.name !== undefined) {
      // Case-insensitive name substring search.
      query = query.where(sql<boolean>`position(lower(${input.name}) in lower(name)) > 0`);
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
      .selectAll()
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
    return this.#db.transaction().execute(async db => {
      const artifact = await this.#advanceArtifact(input, db);
      if (artifact === undefined) {
        return undefined;
      }
      const row = await db
        .insertInto('artifact_version')
        .values({
          artifact_id: input.artifact_id,
          version: artifact.latest_version,
          files_metadata: json(input.files_metadata),
          created_by_subject: json(input.created_by_subject),
          created_by_session_id: input.created_by_session_id,
          created_by_agent_id: input.created_by_agent_id,
          created_at: now(),
        })
        .returningAll()
        .executeTakeFirstOrThrow();
      return toVersionRecord(row);
    });
  }

  /**
   * Creates the artifact at version 1 or bumps the caller's existing one in a single row-locking statement,
   * so concurrent pushes serialize; undefined when it is missing (without a name), in another tenant, or not the caller's.
   */
  async #advanceArtifact(
    input: CreateArtifactVersionInput,
    db: Transaction<Database>,
  ): Promise<{ latest_version: number } | undefined> {
    const latest = { latest_entry_point: input.files_metadata.entry_point, updated_at: now() };
    if (input.name === null) {
      return db
        .updateTable('artifact')
        .set(eb => ({ latest_version: eb('latest_version', '+', 1), ...latest }))
        .where('tenant_id', '=', input.tenant_id)
        .where('id', '=', input.artifact_id)
        .where(sql`created_by_subject->>'subject_id'`, '=', input.created_by_subject.subject_id)
        .returning('latest_version')
        .executeTakeFirst();
    }
    return db
      .insertInto('artifact')
      .values({
        id: input.artifact_id,
        name: input.name,
        tenant_id: input.tenant_id,
        latest_version: 1,
        ...latest,
        created_by_subject: json(input.created_by_subject),
        created_by_session_id: input.created_by_session_id,
        created_by_agent_id: input.created_by_agent_id,
        created_at: now(),
      })
      .onConflict(oc =>
        oc
          .column('id')
          .doUpdateSet(eb => ({ latest_version: eb('artifact.latest_version', '+', 1), ...latest }))
          .where('artifact.tenant_id', '=', input.tenant_id)
          .where(sql`artifact.created_by_subject->>'subject_id'`, '=', input.created_by_subject.subject_id),
      )
      .returning('latest_version')
      .executeTakeFirst();
  }
}
