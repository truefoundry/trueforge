import { sql, type Kysely, type Transaction } from 'kysely';
import {
  toFileRecord,
  type CreateFilesInput,
  type DeleteUnreferencedFilesInput,
  type FileMetadata,
  type FileRecord,
  type GetFilesInput,
  type IFileStore,
  type ListSessionFileIdsInput,
} from '../../fileStore';
import { jsonbBind, jsonText, nowIso } from '../sqlExpressions';
import type { Database } from '../types';

export class SqliteFileStore implements IFileStore<Transaction<Database>> {
  readonly #db: Kysely<Database>;

  constructor(db: Kysely<Database>) {
    this.#db = db;
  }

  async createFiles(input: CreateFilesInput): Promise<void> {
    if (input.files.length === 0) {
      return;
    }
    await this.#db
      .insertInto('file')
      .values(
        input.files.map(file => ({
          id: file.id,
          tenant_id: input.tenant_id,
          content: file.content,
          object_key: file.object_key,
          file_metadata: jsonbBind(file.file_metadata),
          created_by_subject: jsonbBind(input.created_by_subject),
          created_at: nowIso(),
        })),
      )
      .execute();
  }

  async getFiles(input: GetFilesInput): Promise<FileRecord[]> {
    if (input.ids.length === 0) {
      return [];
    }
    const rows = await this.#db
      .selectFrom('file')
      .select([
        'file.id',
        'file.content',
        'file.object_key',
        jsonText<FileMetadata>(sql.ref('file.file_metadata')).as('file_metadata'),
      ])
      .where('file.tenant_id', '=', input.tenant_id)
      .where('file.id', 'in', [...input.ids])
      .where(eb =>
        eb.exists(
          eb
            .selectFrom('session_file')
            .select('session_file.file_id')
            .whereRef('session_file.file_id', '=', 'file.id')
            .where('session_file.tenant_id', '=', input.tenant_id)
            .where('session_file.session_id', '=', input.session_id),
        ),
      )
      .execute();
    return rows.map(toFileRecord);
  }

  async listSessionFileIds(input: ListSessionFileIdsInput, transaction?: Transaction<Database>): Promise<string[]> {
    const rows = await (transaction ?? this.#db)
      .selectFrom('session_file')
      .select('file_id')
      .distinct()
      .where('tenant_id', '=', input.tenant_id)
      .where('session_id', '=', input.session_id)
      .execute();
    return rows.map(row => row.file_id);
  }

  async deleteUnreferencedFiles(
    input: DeleteUnreferencedFilesInput,
    transaction?: Transaction<Database>,
  ): Promise<void> {
    if (input.ids.length === 0) {
      return;
    }
    await (transaction ?? this.#db)
      .deleteFrom('file')
      .where('tenant_id', '=', input.tenant_id)
      .where('id', 'in', [...input.ids])
      .where(eb =>
        eb.not(
          eb.exists(
            eb
              .selectFrom('session_file')
              .select('session_file.file_id')
              .whereRef('session_file.file_id', '=', 'file.id'),
          ),
        ),
      )
      .execute();
  }
}
