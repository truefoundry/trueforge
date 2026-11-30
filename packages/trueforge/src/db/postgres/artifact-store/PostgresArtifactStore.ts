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
      let artifact = await this.#lockArtifact(input, db);
      if (artifact === undefined && input.name !== null) {
        await db
          .insertInto('artifact')
          .values({
            id: input.artifact_id,
            name: input.name,
            tenant_id: input.tenant_id,
            latest_version: 0,
            latest_entry_point: null,
            created_by_subject: json(input.created_by_subject),
            created_by_session_id: input.created_by_session_id,
            created_by_agent_id: input.created_by_agent_id,
            created_at: now(),
            updated_at: now(),
          })
          .onConflict(oc => oc.column('id').doNothing())
          .execute();
        // Re-read: a concurrent push may have inserted the id first, or it may belong to another tenant.
        artifact = await this.#lockArtifact(input, db);
      }
      if (artifact?.created_by_subject_id !== input.created_by_subject.subject_id) {
        return undefined;
      }
      const version = artifact.latest_version + 1;
      const row = await db
        .insertInto('artifact_version')
        .values({
          artifact_id: artifact.id,
          version,
          files_metadata: json(input.files_metadata),
          created_by_subject: json(input.created_by_subject),
          created_by_session_id: input.created_by_session_id,
          created_by_agent_id: input.created_by_agent_id,
          created_at: now(),
        })
        .returningAll()
        .executeTakeFirstOrThrow();
      await db
        .updateTable('artifact')
        .set({
          latest_version: version,
          latest_entry_point: input.files_metadata.entry_point,
          updated_at: now(),
        })
        .where('id', '=', artifact.id)
        .execute();
      return toVersionRecord(row);
    });
  }

  /** Row lock so concurrent version writes for one artifact queue instead of racing. */
  async #lockArtifact(
    input: { tenant_id: string; artifact_id: string },
    db: Transaction<Database>,
  ): Promise<{ id: string; latest_version: number; created_by_subject_id: string } | undefined> {
    return db
      .selectFrom('artifact')
      .select(['id', 'latest_version', sql<string>`created_by_subject->>'subject_id'`.as('created_by_subject_id')])
      .where('tenant_id', '=', input.tenant_id)
      .where('id', '=', input.artifact_id)
      .forUpdate()
      .executeTakeFirst();
  }
}
