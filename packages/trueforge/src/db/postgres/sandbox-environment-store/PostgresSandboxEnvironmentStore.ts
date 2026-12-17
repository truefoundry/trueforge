import { SubjectSchema, type TokenPagination } from '@truefoundry/trueforge-core/agent-session';
import {
  decodeOffsetPageToken,
  paginateOffsetRows,
} from '@truefoundry/trueforge-core/agent-session/store/OffsetPageToken';
import type { Kysely, Selectable, Transaction } from 'kysely';
import { sql } from 'kysely';
import { NameSchema } from '../../../schemas/common';
import {
  RESERVED_SANDBOX_ENVIRONMENT_NAME,
  SandboxEnvironmentVersionInternalMetadataSchema,
} from '../../../schemas/sandboxEnvironment';
import { newId } from '../../../utils/id';
import { hashSandboxEnvironmentSecret, isRedactedSecretValue, SECRET_REDACTION } from '../../../utils/secretRedaction';
import {
  SANDBOX_ENVIRONMENT_TENANT_DEFAULT_UQ,
  SANDBOX_ENVIRONMENT_TENANT_NAME_ACTIVE_UQ,
  SANDBOX_ENVIRONMENT_VERSION_UQ,
} from '../../indexes';
import {
  parseStoredSandboxEnvironmentManifest,
  SandboxEnvironmentDefaultConflictError,
  SandboxEnvironmentDisabledError,
  SandboxEnvironmentNameConflictError,
  SandboxEnvironmentVersionConflictError,
  type CreateSandboxEnvironmentInput,
  type DeleteSandboxEnvironmentInput,
  type GetSandboxEnvironmentInput,
  type GetSandboxEnvironmentsByIdsInput,
  type GetSandboxEnvironmentVersionInput,
  type ISandboxEnvironmentStore,
  type ListSandboxEnvironmentsInput,
  type MarkSandboxEnvironmentVersionFailedInput,
  type MarkSandboxEnvironmentVersionReadyInput,
  type SandboxEnvironmentOwnership,
  type SandboxEnvironmentRecord,
  type SandboxEnvironmentSecretRecord,
  type SandboxEnvironmentVersionForProgress,
  type SandboxEnvironmentVersionRecord,
  type SandboxEnvironmentWithVersion,
  type SetDefaultSandboxEnvironmentInput,
  type SetSandboxEnvironmentEnabledInput,
  type UpsertSandboxEnvironmentInput,
  type UpsertSandboxEnvironmentVersionWrite,
} from '../../sandboxEnvironmentStore';
import { isPgConstraint, isUniqueViolation } from '../client';
import { json, now } from '../sqlExpressions';
import type {
  Database,
  SandboxEnvironmentSecretTable,
  SandboxEnvironmentTable,
  SandboxEnvironmentVersionTable,
} from '../types';

function toSecretRecord(row: Selectable<SandboxEnvironmentSecretTable>): SandboxEnvironmentSecretRecord {
  return {
    id: row.id,
    tenant_id: row.tenant_id,
    environment_id: row.environment_id,
    secret_name: row.secret_name,
    external_secret_name: row.external_secret_name,
    external_secret_id: row.external_secret_id,
    description: row.description,
    hash: row.hash,
    created_at: row.created_at.toISOString(),
    updated_at: row.updated_at.toISOString(),
  };
}

type JoinedRow = Selectable<SandboxEnvironmentTable> & {
  ver_id: string;
  ver_environment_id: string;
  ver_version: number;
  ver_manifest: Selectable<SandboxEnvironmentVersionTable>['manifest'];
  ver_status: Selectable<SandboxEnvironmentVersionTable>['status'];
  ver_status_reason: string | null;
  ver_external_ref: string;
  ver_internal_metadata: Selectable<SandboxEnvironmentVersionTable>['internal_metadata'];
  ver_created_by_subject: Selectable<SandboxEnvironmentVersionTable>['created_by_subject'];
  ver_created_at: Date;
  ver_updated_at: Date;
};

function toEnvironmentRecord(row: Selectable<SandboxEnvironmentTable>): SandboxEnvironmentRecord {
  return {
    id: row.id,
    tenant_id: row.tenant_id,
    name: NameSchema.parse(row.name),
    description: row.description,
    active_version: row.active_version,
    lifecycle_stage: row.lifecycle_stage,
    enabled: row.enabled,
    is_default: row.is_default,
    created_by_subject: SubjectSchema.parse(row.created_by_subject),
    created_at: row.created_at.toISOString(),
    updated_at: row.updated_at.toISOString(),
  };
}

function toVersionRecord(row: Selectable<SandboxEnvironmentVersionTable>): SandboxEnvironmentVersionRecord {
  return {
    id: row.id,
    environment_id: row.environment_id,
    version: row.version,
    manifest: parseStoredSandboxEnvironmentManifest(row.manifest),
    status: row.status,
    status_reason: row.status_reason,
    external_ref: row.external_ref,
    internal_metadata: SandboxEnvironmentVersionInternalMetadataSchema.parse(row.internal_metadata),
    created_by_subject: SubjectSchema.parse(row.created_by_subject),
    created_at: row.created_at.toISOString(),
    updated_at: row.updated_at.toISOString(),
  };
}

function toWithVersion(row: JoinedRow): SandboxEnvironmentWithVersion {
  return {
    environment: toEnvironmentRecord(row),
    version: toVersionRecord({
      id: row.ver_id,
      environment_id: row.ver_environment_id,
      version: row.ver_version,
      manifest: row.ver_manifest,
      status: row.ver_status,
      status_reason: row.ver_status_reason,
      external_ref: row.ver_external_ref,
      internal_metadata: row.ver_internal_metadata,
      created_by_subject: row.ver_created_by_subject,
      created_at: row.ver_created_at,
      updated_at: row.ver_updated_at,
    }),
  };
}

function activeVersionJoin(db: Kysely<Database> | Transaction<Database>) {
  return db
    .selectFrom('sandbox_environment as env')
    .innerJoin('sandbox_environment_version as ver', join =>
      join.onRef('ver.environment_id', '=', 'env.id').onRef('ver.version', '=', 'env.active_version'),
    )
    .selectAll('env')
    .select([
      'ver.id as ver_id',
      'ver.environment_id as ver_environment_id',
      'ver.version as ver_version',
      'ver.manifest as ver_manifest',
      'ver.status as ver_status',
      'ver.status_reason as ver_status_reason',
      'ver.external_ref as ver_external_ref',
      'ver.internal_metadata as ver_internal_metadata',
      'ver.created_by_subject as ver_created_by_subject',
      'ver.created_at as ver_created_at',
      'ver.updated_at as ver_updated_at',
    ]);
}

function latestVersionJoin(db: Kysely<Database> | Transaction<Database>) {
  return db
    .selectFrom('sandbox_environment as env')
    .innerJoin('sandbox_environment_version as ver', 'ver.environment_id', 'env.id')
    .selectAll('env')
    .select([
      'ver.id as ver_id',
      'ver.environment_id as ver_environment_id',
      'ver.version as ver_version',
      'ver.manifest as ver_manifest',
      'ver.status as ver_status',
      'ver.status_reason as ver_status_reason',
      'ver.external_ref as ver_external_ref',
      'ver.internal_metadata as ver_internal_metadata',
      'ver.created_by_subject as ver_created_by_subject',
      'ver.created_at as ver_created_at',
      'ver.updated_at as ver_updated_at',
    ])
    .where(
      sql<boolean>`ver.version = (
        SELECT MAX(latest.version)
        FROM sandbox_environment_version AS latest
        WHERE latest.environment_id = env.id
      )`,
    );
}

export class PostgresSandboxEnvironmentStore implements ISandboxEnvironmentStore<Transaction<Database>> {
  readonly #db: Kysely<Database>;

  constructor(db: Kysely<Database>) {
    this.#db = db;
  }

  async listEnvironments(
    input: ListSandboxEnvironmentsInput,
    transaction?: Transaction<Database>,
  ): Promise<{ data: SandboxEnvironmentWithVersion[]; pagination: TokenPagination }> {
    const db = transaction ?? this.#db;
    const query = latestVersionJoin(db)
      .where('env.tenant_id', '=', input.tenant_id)
      .where('env.lifecycle_stage', '=', 'active')
      .orderBy('env.is_default', 'desc')
      .orderBy('env.updated_at', 'desc')
      .orderBy('env.name');
    if (!input.limit) {
      const rows = await query.execute();
      return { data: rows.map(toWithVersion), pagination: { limit: rows.length } };
    }
    const offset = decodeOffsetPageToken(input.page_token);
    const rows = await query
      .limit(input.limit + 1)
      .offset(offset)
      .execute();
    const { data, pagination } = paginateOffsetRows(rows, input.limit, offset);
    return { data: data.map(toWithVersion), pagination };
  }

  async getEnvironment(
    input: GetSandboxEnvironmentInput,
    transaction?: Transaction<Database>,
  ): Promise<SandboxEnvironmentWithVersion | undefined> {
    const db = transaction ?? this.#db;
    let query = latestVersionJoin(db)
      .where('env.tenant_id', '=', input.tenant_id)
      .where('env.name', '=', input.name)
      .where('env.lifecycle_stage', '=', 'active');
    if (input.created_by_subject_id && input.name !== RESERVED_SANDBOX_ENVIRONMENT_NAME) {
      query = query.where(sql`env.created_by_subject->>'subject_id'`, '=', input.created_by_subject_id);
    }
    const row = await query.executeTakeFirst();
    if (!row) {
      return undefined;
    }
    return this.#withMountedSecrets(toWithVersion(row), db);
  }

  async getEnvironmentsByIds(
    input: GetSandboxEnvironmentsByIdsInput,
    transaction?: Transaction<Database>,
  ): Promise<SandboxEnvironmentOwnership[]> {
    if (input.ids.length === 0) {
      return [];
    }
    const db = transaction ?? this.#db;
    const rows = await db
      .selectFrom('sandbox_environment')
      .select(['id', 'name', 'created_by_subject'])
      .where('tenant_id', '=', input.tenant_id)
      .where('id', 'in', [...input.ids])
      .where('lifecycle_stage', '=', 'active')
      .execute();
    return rows.map(row => ({
      id: row.id,
      name: row.name,
      created_by_subject: SubjectSchema.parse(row.created_by_subject),
    }));
  }

  async getActiveEnvironment(
    input: GetSandboxEnvironmentInput,
    transaction?: Transaction<Database>,
  ): Promise<SandboxEnvironmentWithVersion | undefined> {
    const db = transaction ?? this.#db;
    let query = activeVersionJoin(db)
      .where('env.tenant_id', '=', input.tenant_id)
      .where('env.name', '=', input.name)
      .where('env.lifecycle_stage', '=', 'active');
    if (input.created_by_subject_id && input.name !== RESERVED_SANDBOX_ENVIRONMENT_NAME) {
      query = query.where(sql`env.created_by_subject->>'subject_id'`, '=', input.created_by_subject_id);
    }
    const row = await query.executeTakeFirst();
    if (!row) {
      return undefined;
    }
    return this.#withMountedSecrets(toWithVersion(row), db);
  }

  async getDefaultEnvironment(
    input: { tenant_id: string },
    transaction?: Transaction<Database>,
  ): Promise<SandboxEnvironmentWithVersion | undefined> {
    const db = transaction ?? this.#db;
    const row = await activeVersionJoin(db)
      .where('env.tenant_id', '=', input.tenant_id)
      .where('env.is_default', '=', true)
      // We keep lifecycle_stage=active, because if the env is not ready,
      // even if default, it should not be used.
      .where('env.lifecycle_stage', '=', 'active')
      .executeTakeFirst();
    if (!row) {
      return undefined;
    }
    return this.#withMountedSecrets(toWithVersion(row), db);
  }

  async hasUsableEnvironment(input: { tenant_id: string }, transaction?: Transaction<Database>): Promise<boolean> {
    const db = transaction ?? this.#db;
    const row = await activeVersionJoin(db)
      .where('env.tenant_id', '=', input.tenant_id)
      .where('env.lifecycle_stage', '=', 'active')
      .where('env.enabled', '=', true)
      .where('ver.status', '=', 'ready')
      .limit(1)
      .executeTakeFirst();
    return row !== undefined;
  }

  async setEnvironmentEnabled(
    input: SetSandboxEnvironmentEnabledInput,
    transaction?: Transaction<Database>,
  ): Promise<SandboxEnvironmentWithVersion | undefined> {
    if (input.enabled) {
      const db = transaction ?? this.#db;
      const updated = await db
        .updateTable('sandbox_environment')
        // `updated_at` tracks edits to the environment definition, which a flag change is not.
        .set({ enabled: true })
        .where('tenant_id', '=', input.tenant_id)
        .where('name', '=', input.name)
        .where('lifecycle_stage', '=', 'active')
        .executeTakeFirst();
      if (updated.numUpdatedRows === 0n) {
        return undefined;
      }
      return this.getEnvironment({ tenant_id: input.tenant_id, name: input.name }, transaction);
    }

    const disable = async (db: Transaction<Database>) => {
      const current = await db
        .selectFrom('sandbox_environment')
        .select(['id', 'is_default'])
        .where('tenant_id', '=', input.tenant_id)
        .where('name', '=', input.name)
        .where('lifecycle_stage', '=', 'active')
        .forUpdate()
        .executeTakeFirst();
      if (current === undefined) {
        return undefined;
      }
      if (current.is_default) {
        throw new SandboxEnvironmentDefaultConflictError({ tenant_id: input.tenant_id });
      }
      const updated = await db
        .updateTable('sandbox_environment')
        .set({ enabled: false })
        .where('id', '=', current.id)
        .where('is_default', '=', false)
        .executeTakeFirst();
      if (updated.numUpdatedRows === 0n) {
        throw new SandboxEnvironmentDefaultConflictError({ tenant_id: input.tenant_id });
      }
      return this.getEnvironment({ tenant_id: input.tenant_id, name: input.name }, db);
    };

    if (transaction) {
      return disable(transaction);
    }
    return this.#db.transaction().execute(db => disable(db));
  }

  async setDefaultEnvironment(
    input: SetDefaultSandboxEnvironmentInput,
    transaction?: Transaction<Database>,
  ): Promise<SandboxEnvironmentWithVersion | undefined> {
    if (transaction) {
      return this.#setDefaultEnvironment(input, transaction);
    }
    return this.#db.transaction().execute(db => this.#setDefaultEnvironment(input, db));
  }

  async #setDefaultEnvironment(
    input: SetDefaultSandboxEnvironmentInput,
    db: Transaction<Database>,
  ): Promise<SandboxEnvironmentWithVersion | undefined> {
    // Lock the target first so concurrent callers queue rather than race the partial index.
    // `enabled` must come from this locked read: a disable committed between a caller's check and
    // this statement would otherwise be invisible and hand the slot to a disabled environment.
    const target = await db
      .selectFrom('sandbox_environment')
      .select(['id', 'enabled'])
      .where('tenant_id', '=', input.tenant_id)
      .where('name', '=', input.name)
      .where('lifecycle_stage', '=', 'active')
      .forUpdate()
      .executeTakeFirst();
    if (target === undefined) {
      return undefined;
    }
    if (!target.enabled) {
      throw new SandboxEnvironmentDisabledError({ tenant_id: input.tenant_id, name: input.name });
    }
    try {
      await db
        .updateTable('sandbox_environment')
        .set({ is_default: false })
        .where('tenant_id', '=', input.tenant_id)
        .where('is_default', '=', true)
        .where('id', '!=', target.id)
        .execute();
      await db.updateTable('sandbox_environment').set({ is_default: true }).where('id', '=', target.id).execute();
    } catch (error) {
      if (isUniqueViolation(error) && isPgConstraint(error, SANDBOX_ENVIRONMENT_TENANT_DEFAULT_UQ)) {
        throw new SandboxEnvironmentDefaultConflictError({ tenant_id: input.tenant_id }, { cause: error });
      }
      throw error;
    }
    return this.getEnvironment({ tenant_id: input.tenant_id, name: input.name }, db);
  }

  async clearDefaultEnvironment(
    input: SetDefaultSandboxEnvironmentInput,
    transaction?: Transaction<Database>,
  ): Promise<SandboxEnvironmentWithVersion | undefined> {
    const write = async (db: Transaction<Database>) => {
      const target = await db
        .selectFrom('sandbox_environment')
        .select(['id'])
        .where('tenant_id', '=', input.tenant_id)
        .where('name', '=', input.name)
        .where('lifecycle_stage', '=', 'active')
        .forUpdate()
        .executeTakeFirst();
      if (target === undefined) {
        return undefined;
      }
      // `updated_at` tracks edits to the environment definition, which a flag change is not.
      await db
        .updateTable('sandbox_environment')
        .set({ is_default: false })
        .where('id', '=', target.id)
        .where('is_default', '=', true)
        .execute();
      return this.getEnvironment({ tenant_id: input.tenant_id, name: input.name }, db);
    };
    return transaction ? write(transaction) : this.#db.transaction().execute(write);
  }

  async listLatestPendingVersions(transaction?: Transaction<Database>): Promise<string[]> {
    const db = transaction ?? this.#db;
    // One pending tip per environment.
    const rows = await sql<{ id: string }>`
      SELECT version.id
      FROM sandbox_environment_version AS version
      INNER JOIN sandbox_environment AS environment
        ON environment.id = version.environment_id
      INNER JOIN (
        SELECT environment_id, MAX(version) AS version
        FROM sandbox_environment_version
        WHERE status = 'pending'
        GROUP BY environment_id
      ) AS tip
        ON tip.environment_id = version.environment_id
       AND tip.version = version.version
      WHERE version.status = 'pending'
      ORDER BY version.created_at ASC
    `.execute(db);
    return rows.rows.map(row => row.id);
  }

  async getSandboxEnvironmentVersion(
    input: GetSandboxEnvironmentVersionInput,
    transaction?: Transaction<Database>,
  ): Promise<SandboxEnvironmentVersionForProgress | undefined> {
    const db = transaction ?? this.#db;
    const row = await db
      .selectFrom('sandbox_environment_version as ver')
      .innerJoin('sandbox_environment as env', 'env.id', 'ver.environment_id')
      .select([
        'ver.id',
        'env.tenant_id',
        'env.name as environment_name',
        'ver.environment_id',
        'ver.version',
        'ver.external_ref',
        'env.lifecycle_stage',
        'env.updated_at as environment_updated_at',
        'ver.manifest',
        'ver.internal_metadata',
      ])
      .where('ver.id', '=', input.environment_version_id)
      .executeTakeFirst();
    if (!row) {
      return undefined;
    }
    return {
      id: row.id,
      tenant_id: row.tenant_id,
      environment_id: row.environment_id,
      environment_name: row.environment_name,
      version: row.version,
      external_ref: row.external_ref,
      environment_deleted_at: row.lifecycle_stage === 'deleted' ? row.environment_updated_at.toISOString() : null,
      manifest: parseStoredSandboxEnvironmentManifest(row.manifest),
      internal_metadata: SandboxEnvironmentVersionInternalMetadataSchema.parse(row.internal_metadata),
    };
  }

  async createEnvironment(
    input: CreateSandboxEnvironmentInput,
    transaction?: Transaction<Database>,
  ): Promise<SandboxEnvironmentWithVersion> {
    if (transaction) {
      return this.#writeEnvironment(input, transaction, { mode: 'create' });
    }
    return this.#db.transaction().execute(db => this.#writeEnvironment(input, db, { mode: 'create' }));
  }

  async upsertEnvironment(
    input: UpsertSandboxEnvironmentInput,
    transaction?: Transaction<Database>,
  ): Promise<SandboxEnvironmentWithVersion> {
    if (transaction) {
      return this.#writeEnvironment(input, transaction, { mode: 'upsert' });
    }
    return this.#db.transaction().execute(db => this.#writeEnvironment(input, db, { mode: 'upsert' }));
  }

  async #writeEnvironment(
    input: UpsertSandboxEnvironmentInput,
    db: Transaction<Database>,
    options: { mode: 'create' | 'upsert' },
  ): Promise<SandboxEnvironmentWithVersion> {
    const isReserved = input.name === RESERVED_SANDBOX_ENVIRONMENT_NAME;
    let environmentQuery = db
      .selectFrom('sandbox_environment')
      .selectAll()
      .where('tenant_id', '=', input.tenant_id)
      .where('name', '=', input.name)
      .where('lifecycle_stage', '=', 'active');
    if (!isReserved) {
      environmentQuery = environmentQuery.where(
        sql`created_by_subject->>'subject_id'`,
        '=',
        input.created_by_subject.subject_id,
      );
    }
    const environmentRow = await environmentQuery.forUpdate().executeTakeFirst();

    if (environmentRow && options.mode === 'create') {
      throw new SandboxEnvironmentNameConflictError({ tenant_id: input.tenant_id, name: input.name });
    }

    if (!environmentRow) {
      const environment_id = newId();
      // Parent first so secret FKs can resolve in this transaction.
      // The reserved environment claims the default slot on insert.
      const insertParent = () =>
        db
          .insertInto('sandbox_environment')
          .values({
            id: environment_id,
            tenant_id: input.tenant_id,
            name: input.name,
            description: input.description,
            active_version: 1,
            lifecycle_stage: 'active',
            enabled: true,
            is_default: isReserved,
            created_by_subject: json(input.created_by_subject),
            created_at: now(),
            updated_at: now(),
          })
          .returningAll()
          .executeTakeFirstOrThrow();
      try {
        const created = await insertParent();
        const versionWrite = await this.#buildVersion({
          input,
          environment_id,
          db,
        });
        const version = await this.#insertVersionRow(db, environment_id, versionWrite);
        return {
          environment: toEnvironmentRecord({
            ...created,
            active_version: versionWrite.version,
          }),
          version,
        };
      } catch (error) {
        if (isUniqueViolation(error) || isPgConstraint(error, SANDBOX_ENVIRONMENT_TENANT_NAME_ACTIVE_UQ)) {
          throw new SandboxEnvironmentNameConflictError(
            { tenant_id: input.tenant_id, name: input.name },
            { cause: error },
          );
        }
        throw error;
      }
    }

    const previousVersion = await db
      .selectFrom('sandbox_environment_version')
      .selectAll()
      .where('environment_id', '=', environmentRow.id)
      .orderBy('version', 'desc')
      .executeTakeFirstOrThrow();
    const versionWrite = await this.#buildVersion({
      input,
      environment_id: environmentRow.id,
      db,
      existing_version: previousVersion.version,
      existing_manifest: parseStoredSandboxEnvironmentManifest(previousVersion.manifest),
      existing_external_ref: previousVersion.external_ref,
    });

    const version = await this.#insertVersionRow(db, environmentRow.id, versionWrite);
    const updated = await db
      .updateTable('sandbox_environment')
      .set({
        ...(versionWrite.status === 'ready' ? { active_version: versionWrite.version } : {}),
        description: input.description,
        updated_at: now(),
      })
      .where('tenant_id', '=', input.tenant_id)
      .where('id', '=', environmentRow.id)
      .where('lifecycle_stage', '=', 'active')
      .returningAll()
      .executeTakeFirst();
    if (!updated) {
      throw new SandboxEnvironmentVersionConflictError(
        { environment_id: environmentRow.id, version: versionWrite.version },
        { cause: new Error('Sandbox environment disappeared during upsert') },
      );
    }
    return { environment: toEnvironmentRecord(updated), version };
  }

  async markVersionReady(
    input: MarkSandboxEnvironmentVersionReadyInput,
    transaction?: Transaction<Database>,
  ): Promise<SandboxEnvironmentWithVersion | undefined> {
    if (transaction) {
      return this.#markVersionReady(input, transaction);
    }
    return this.#db.transaction().execute(db => this.#markVersionReady(input, db));
  }

  async #markVersionReady(
    input: MarkSandboxEnvironmentVersionReadyInput,
    db: Transaction<Database>,
  ): Promise<SandboxEnvironmentWithVersion | undefined> {
    // Locks the parent against a concurrent delete. A deleted environment's version stays pending,
    // so the build loop still deletes its snapshot.
    const parent = await db
      .selectFrom('sandbox_environment as env')
      .innerJoin('sandbox_environment_version as ver', 'ver.environment_id', 'env.id')
      .select('env.id')
      .where('ver.id', '=', input.environment_version_id)
      .where('env.lifecycle_stage', '=', 'active')
      .forUpdate('env')
      .executeTakeFirst();
    if (!parent) {
      return undefined;
    }
    const versionRow = await db
      .updateTable('sandbox_environment_version')
      .set({
        status: 'ready',
        status_reason: null,
        updated_at: now(),
      })
      .where('id', '=', input.environment_version_id)
      .returningAll()
      .executeTakeFirst();
    if (!versionRow) {
      return undefined;
    }
    // Only advance the parent pointer forward (never roll back to an older tip).
    const parentUpdated = await db
      .updateTable('sandbox_environment')
      .set({
        active_version: versionRow.version,
        updated_at: now(),
      })
      .where('id', '=', versionRow.environment_id)
      .where('lifecycle_stage', '=', 'active')
      .where('active_version', '<=', versionRow.version)
      .executeTakeFirst();
    if (!Number(parentUpdated.numUpdatedRows)) {
      // Version marked ready but pointer already ahead — still return the join on current tip.
      const row = await activeVersionJoin(db).where('env.id', '=', versionRow.environment_id).executeTakeFirst();
      return row ? toWithVersion(row) : undefined;
    }
    const row = await activeVersionJoin(db).where('env.id', '=', versionRow.environment_id).executeTakeFirst();
    return row ? toWithVersion(row) : undefined;
  }

  async markVersionFailed(
    input: MarkSandboxEnvironmentVersionFailedInput,
    transaction?: Transaction<Database>,
  ): Promise<SandboxEnvironmentVersionRecord | undefined> {
    const db = transaction ?? this.#db;
    const row = await db
      .updateTable('sandbox_environment_version')
      .set({
        status: 'failed',
        status_reason: input.status_reason,
        updated_at: now(),
      })
      .where('id', '=', input.environment_version_id)
      .returningAll()
      .executeTakeFirst();
    return row ? toVersionRecord(row) : undefined;
  }

  async deleteEnvironment(input: DeleteSandboxEnvironmentInput): Promise<string | undefined> {
    return this.#db.transaction().execute(async db => {
      const environment = await db
        .selectFrom('sandbox_environment')
        .select(['id', 'is_default'])
        .where('tenant_id', '=', input.tenant_id)
        .where('name', '=', input.name)
        .where('lifecycle_stage', '=', 'active')
        .forUpdate()
        .executeTakeFirst();
      if (environment === undefined) {
        return;
      }
      if (environment.is_default) {
        throw new SandboxEnvironmentDefaultConflictError({ tenant_id: input.tenant_id });
      }
      const deleted = await db
        .updateTable('sandbox_environment')
        .set({
          lifecycle_stage: 'deleted',
          updated_at: now(),
        })
        .where('id', '=', environment.id)
        .where('lifecycle_stage', '=', 'active')
        .returning('id')
        .executeTakeFirst();
      return deleted?.id;
    });
  }

  async #insertVersionRow(
    db: Kysely<Database> | Transaction<Database>,
    environment_id: string,
    version: UpsertSandboxEnvironmentVersionWrite,
  ): Promise<SandboxEnvironmentVersionRecord> {
    try {
      const row = await db
        .insertInto('sandbox_environment_version')
        .values({
          id: newId(),
          environment_id,
          version: version.version,
          manifest: json(version.manifest),
          status: version.status,
          status_reason: version.status_reason,
          external_ref: version.external_ref,
          internal_metadata: json(version.internal_metadata),
          created_by_subject: json(version.created_by_subject),
          created_at: now(),
          updated_at: now(),
        })
        .returningAll()
        .executeTakeFirstOrThrow();
      return toVersionRecord(row);
    } catch (error) {
      if (isUniqueViolation(error) || isPgConstraint(error, SANDBOX_ENVIRONMENT_VERSION_UQ)) {
        throw new SandboxEnvironmentVersionConflictError(
          { environment_id, version: version.version },
          { cause: error },
        );
      }
      throw error;
    }
  }

  async #buildVersion({
    input,
    environment_id,
    db,
    existing_version,
    existing_manifest,
    existing_external_ref,
  }: {
    input: UpsertSandboxEnvironmentInput;
    environment_id: string;
    db: Transaction<Database>;
    existing_version?: number;
    existing_manifest?: ReturnType<typeof parseStoredSandboxEnvironmentManifest>;
    existing_external_ref?: string;
  }): Promise<UpsertSandboxEnvironmentVersionWrite> {
    const built = await input.buildVersion({
      environment_id,
      ...(existing_version ? { existing_version } : {}),
      ...(existing_manifest ? { existing_manifest } : {}),
      ...(existing_external_ref ? { existing_external_ref } : {}),
    });
    const secretDescription = `Secret value of environment ${built.manifest.name}`;
    const existingSecretByName = new Map(
      (await this.listSecretsByEnvironment({ environment_id }, db)).map(row => [row.secret_name, row]),
    );
    const syncedByName = new Map(input.synced_secrets.map(secret => [secret.secret_name, secret]));
    const desiredNames = new Set((built.manifest.networking?.secrets ?? []).map(secret => secret.env));
    const secrets: { key: string; id: string }[] = [];
    for (const secret of built.manifest.networking?.secrets ?? []) {
      const existing = existingSecretByName.get(secret.env);
      const synced = syncedByName.get(secret.env);
      if (synced === undefined) {
        throw new Error(`Synced sandbox environment secret missing for ${secret.env}`);
      }
      const hash = !isRedactedSecretValue(secret.value)
        ? hashSandboxEnvironmentSecret({ tenant_id: input.tenant_id, value: secret.value })
        : existing?.hash;
      if (!hash) {
        throw new Error(`Sandbox environment secret hash missing for ${secret.env}`);
      }
      const timestamp = now();
      const row = await db
        .insertInto('sandbox_environment_secret')
        .values({
          id: newId(),
          tenant_id: input.tenant_id,
          environment_id,
          secret_name: secret.env,
          external_secret_name: synced.external_secret_name,
          external_secret_id: synced.external_secret_id,
          description: secretDescription,
          hash,
          created_at: timestamp,
          updated_at: timestamp,
        })
        .onConflict(oc =>
          oc.columns(['environment_id', 'secret_name']).doUpdateSet({
            external_secret_name: synced.external_secret_name,
            external_secret_id: synced.external_secret_id,
            description: secretDescription,
            hash,
            updated_at: timestamp,
          }),
        )
        .returning('id')
        .executeTakeFirstOrThrow();
      secrets.push({ key: secret.env, id: row.id });
    }
    const removedIds = [...existingSecretByName.values()]
      .filter(row => !desiredNames.has(row.secret_name))
      .map(row => row.id);
    if (removedIds.length > 0) {
      await db.deleteFrom('sandbox_environment_secret').where('id', 'in', removedIds).execute();
    }
    const networking = built.manifest.networking;
    return {
      ...built,
      manifest: {
        ...built.manifest,
        ...(networking?.secrets
          ? {
              networking: {
                ...networking,
                secrets: networking.secrets.map(secret => ({ ...secret, value: SECRET_REDACTION })),
              },
            }
          : {}),
      },
      internal_metadata: { secrets },
    };
  }

  async listVersionExternalRefs(
    input: { environment_id: string },
    transaction?: Transaction<Database>,
  ): Promise<string[]> {
    const db = transaction ?? this.#db;
    const rows = await db
      .selectFrom('sandbox_environment_version')
      .select('external_ref')
      .distinct()
      .where('environment_id', '=', input.environment_id)
      .execute();
    return rows.map(row => row.external_ref);
  }

  async listExternalRefsInUse(
    input: { external_refs: readonly string[] },
    transaction?: Transaction<Database>,
  ): Promise<string[]> {
    if (input.external_refs.length === 0) {
      return [];
    }
    const db = transaction ?? this.#db;
    const rows = await db
      .selectFrom('sandbox_environment_version as ver')
      .innerJoin('sandbox_environment as env', 'env.id', 'ver.environment_id')
      .select('ver.external_ref')
      .distinct()
      .where('env.lifecycle_stage', '=', 'active')
      .where('ver.external_ref', 'in', [...input.external_refs])
      .where(eb =>
        eb.or([
          eb('ver.version', '=', eb.ref('env.active_version')),
          eb.and([eb('ver.status', '=', 'pending'), eb('ver.version', '>', eb.ref('env.active_version'))]),
        ]),
      )
      .execute();
    return rows.map(row => row.external_ref);
  }

  async listSecretsByEnvironment(
    input: { environment_id: string },
    transaction?: Transaction<Database>,
  ): Promise<SandboxEnvironmentSecretRecord[]> {
    const db = transaction ?? this.#db;
    const rows = await db
      .selectFrom('sandbox_environment_secret')
      .selectAll()
      .where('environment_id', '=', input.environment_id)
      .execute();
    return rows.map(toSecretRecord);
  }

  async deleteSecretsByEnvironment(
    input: { environment_id: string },
    transaction?: Transaction<Database>,
  ): Promise<void> {
    const db = transaction ?? this.#db;
    await db.deleteFrom('sandbox_environment_secret').where('environment_id', '=', input.environment_id).execute();
  }

  async #withMountedSecrets(
    loaded: SandboxEnvironmentWithVersion,
    db: Kysely<Database> | Transaction<Database>,
  ): Promise<SandboxEnvironmentWithVersion> {
    const refs = loaded.version.internal_metadata.secrets;
    if (refs.length === 0) {
      return loaded;
    }
    const rows = await db
      .selectFrom('sandbox_environment_secret')
      .selectAll()
      .where(
        'id',
        'in',
        refs.map(ref => ref.id),
      )
      .execute();
    const byId = new Map(rows.map(row => [row.id, row]));
    const mounted_secrets: Record<string, string> = {};
    for (const ref of refs) {
      const row = byId.get(ref.id);
      if (row !== undefined) {
        mounted_secrets[ref.key] = row.external_secret_name;
      }
    }
    return Object.keys(mounted_secrets).length > 0 ? { ...loaded, mounted_secrets } : loaded;
  }
}
