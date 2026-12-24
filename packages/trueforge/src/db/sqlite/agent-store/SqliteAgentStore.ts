import {
  SubjectSchema,
  type AgentSpec,
  type Subject,
  type TokenPagination,
} from '@truefoundry/trueforge-core/agent-session';
import {
  decodeOffsetPageToken,
  paginateOffsetRows,
} from '@truefoundry/trueforge-core/agent-session/store/OffsetPageToken';
import { sql, type ExpressionBuilder, type Kysely, type Transaction } from 'kysely';
import { newId } from '../../../utils/id';
import {
  AgentExternalIdConflictError,
  AgentNameConflictError,
  parseStoredAgentSpec,
  type AgentCatalogEntity,
  type AgentCatalogUsageRow,
  type AgentExternalIdRow,
  type AgentRecord,
  type CreateAgentInput,
  type DeleteAgentInput,
  type GetAgentInput,
  type GetExternalIdsByIdsInput,
  type GetOwnedIdsInput,
  type IAgentStore,
  type ListAgentCatalogUsageInput,
  type ListAgentNamesUsingSandboxEnvironmentInput,
  type ListAgentsInput,
  type UpdateAgentInput,
} from '../../agentStore';
import type { GetCreatorIdsInput } from '../../resourceOwnershipStore';
import { isUniqueViolation } from '../client';
import { jsonbBind, jsonText, nowIso } from '../sqlExpressions';
import type { Database } from '../types';

/** Column list projecting JSONB columns as parsed JSON (see JSON_RESULT_COLUMNS). */
function recordColumns(eb: ExpressionBuilder<Database, 'agent'>) {
  return [
    'id' as const,
    'tenant_id' as const,
    'name' as const,
    'description' as const,
    jsonText<AgentSpec>(eb.ref('manifest')).as('manifest'),
    'external_id' as const,
    jsonText<Subject>(eb.ref('created_by_subject')).as('created_by_subject'),
    'created_at' as const,
    'updated_at' as const,
  ];
}

function toRecord(row: {
  id: string;
  tenant_id: string;
  name: AgentRecord['name'];
  description: string;
  manifest: AgentSpec;
  external_id: string | null;
  created_by_subject: Subject;
  created_at: string;
  updated_at: string;
}): AgentRecord {
  return {
    ...row,
    manifest: parseStoredAgentSpec(row.manifest),
    created_by_subject: SubjectSchema.parse(row.created_by_subject),
  };
}

/** Every model an agent may run on: its fixed model, or each auto candidate. */
const MODEL_REFERENCES = sql`
  json_each(
    CASE WHEN json_extract(agent.manifest, '$.model.type') = 'auto'
      THEN json_extract(agent.manifest, '$.model.candidate_models')
      ELSE json_array(json_extract(agent.manifest, '$.model.name'))
    END
  ) AS model_ref`;

/**
 * Every `(agent, referenced name)` pair a manifest exposes for one entity kind.
 * A provider is referenced through the segment of a model name before the first `/`; the
 * appended separator keeps `instr` from returning 0 when a stored name has no `/`.
 */
function catalogUsagePairs({ entity, tenant_id }: { entity: AgentCatalogEntity; tenant_id: string }) {
  switch (entity) {
    case 'model_provider':
      return sql`
        SELECT agent.name AS agent_name,
          substr(model_ref.value, 1, instr(model_ref.value || '/', '/') - 1) AS reference_name
        FROM agent, ${MODEL_REFERENCES}
        WHERE tenant_id = ${tenant_id}`;
    case 'model':
      return sql`
        SELECT agent.name AS agent_name, model_ref.value AS reference_name
        FROM agent, ${MODEL_REFERENCES}
        WHERE tenant_id = ${tenant_id}`;
    case 'mcp_server':
      return sql`
        SELECT agent.name AS agent_name, json_extract(entry.value, '$.name') AS reference_name
        FROM agent, json_each(agent.manifest, '$.mcp_servers') AS entry
        WHERE tenant_id = ${tenant_id}`;
    case 'skill':
      return sql`
        SELECT agent.name AS agent_name, json_extract(entry.value, '$.name') AS reference_name
        FROM agent, json_each(agent.manifest, '$.skills') AS entry
        WHERE tenant_id = ${tenant_id}`;
  }
}

export class SqliteAgentStore implements IAgentStore<Transaction<Database>> {
  readonly #db: Kysely<Database>;

  constructor(db: Kysely<Database>) {
    this.#db = db;
  }

  async listAgents(
    input: ListAgentsInput,
    transaction?: Transaction<Database>,
  ): Promise<{ data: AgentRecord[]; pagination: TokenPagination }> {
    if (input.external_ids?.length === 0) {
      return { data: [], pagination: { limit: input.limit ?? 0 } };
    }
    const db = transaction ?? this.#db;
    let query = db.selectFrom('agent').select(recordColumns).where('tenant_id', '=', input.tenant_id);
    if (input.external_ids !== undefined) {
      query = query.where('external_id', 'in', [...input.external_ids]);
    }
    if (input.ids_or_created_by !== undefined) {
      const { ids, created_by_subject_id } = input.ids_or_created_by;
      query = query.where(eb =>
        eb.or([
          ...(ids.length > 0 ? [eb('id', 'in', [...ids])] : []),
          eb(sql`json_extract(created_by_subject, '$.subject_id')`, '=', created_by_subject_id),
        ]),
      );
    }
    if (input.agent_name !== undefined) {
      query = query.where(sql<boolean>`instr(lower(name), lower(${input.agent_name})) > 0`);
    }
    query = query.orderBy('updated_at', 'desc').orderBy('name');
    if (input.limit === undefined) {
      const rows = await query.execute();
      const data = rows.map(toRecord);
      return { data, pagination: { limit: data.length } };
    }
    const offset = decodeOffsetPageToken(input.page_token);
    const rows = await query
      .limit(input.limit + 1)
      .offset(offset)
      .execute();
    const { data, pagination } = paginateOffsetRows(rows, input.limit, offset);
    return { data: data.map(toRecord), pagination };
  }

  async getOwnedIds(input: GetOwnedIdsInput, transaction?: Transaction<Database>): Promise<readonly string[]> {
    if (input.ids.length === 0) {
      return [];
    }
    const db = transaction ?? this.#db;
    const rows = await db
      .selectFrom('agent')
      .select('id')
      .where('tenant_id', '=', input.tenant_id)
      .where('id', 'in', [...input.ids])
      .where(sql`json_extract(created_by_subject, '$.subject_id')`, '=', input.subject_id)
      .execute();
    return rows.map(row => row.id);
  }

  async getCreatorIds(
    input: GetCreatorIdsInput,
    transaction?: Transaction<Database>,
  ): Promise<ReadonlyMap<string, string>> {
    if (input.resource_ids.length === 0) {
      return new Map();
    }
    const db = transaction ?? this.#db;
    const rows = await db
      .selectFrom('agent')
      .select(['id', sql<string>`json_extract(created_by_subject, '$.subject_id')`.as('creator_id')])
      .where('tenant_id', '=', input.tenant_id)
      .where('id', 'in', [...input.resource_ids])
      .execute();
    return new Map(rows.map(row => [row.id, row.creator_id]));
  }

  async getExternalIdsByIds(
    input: GetExternalIdsByIdsInput,
    transaction?: Transaction<Database>,
  ): Promise<readonly AgentExternalIdRow[]> {
    if (input.ids.length === 0) {
      return [];
    }
    const db = transaction ?? this.#db;
    const rows = await db
      .selectFrom('agent')
      .select(['id', 'external_id'])
      .where('tenant_id', '=', input.tenant_id)
      .where('id', 'in', [...input.ids])
      .where('external_id', 'is not', null)
      .execute();
    return rows.flatMap(row => (row.external_id ? [{ id: row.id, external_id: row.external_id }] : []));
  }

  async getAgent(input: GetAgentInput, transaction?: Transaction<Database>): Promise<AgentRecord | undefined> {
    const db = transaction ?? this.#db;
    let query = db.selectFrom('agent').select(recordColumns).where('tenant_id', '=', input.tenant_id);
    if ('id' in input) {
      query = query.where('id', '=', input.id);
    } else {
      query = query.where('name', '=', input.name);
    }
    const row = await query.executeTakeFirst();
    return row === undefined ? undefined : toRecord(row);
  }

  async createAgent(input: CreateAgentInput, transaction?: Transaction<Database>): Promise<AgentRecord> {
    const db = transaction ?? this.#db;
    const timestamp = nowIso();
    try {
      const row = await db
        .insertInto('agent')
        .values({
          id: newId(),
          tenant_id: input.tenant_id,
          name: input.name,
          description: input.description,
          manifest: jsonbBind(input.manifest),
          external_id: input.external_id,
          created_by_subject: jsonbBind(input.created_by_subject),
          created_at: timestamp,
          updated_at: timestamp,
        })
        .returning(recordColumns)
        .executeTakeFirstOrThrow();
      return toRecord(row);
    } catch (error) {
      if (isUniqueViolation(error)) {
        await this.throwCreateUnique({
          error,
          tenant_id: input.tenant_id,
          name: input.name,
          external_id: input.external_id,
          ...(transaction === undefined ? {} : { transaction }),
        });
      }
      throw error;
    }
  }

  async updateAgent(input: UpdateAgentInput, transaction?: Transaction<Database>): Promise<AgentRecord | undefined> {
    if (input.manifest === undefined && input.description === undefined && input.external_id === undefined) {
      throw new Error('updateAgent requires manifest, description, and/or external_id');
    }
    const db = transaction ?? this.#db;
    try {
      const row = await db
        .updateTable('agent')
        .set({
          ...(input.manifest === undefined ? {} : { manifest: jsonbBind(input.manifest) }),
          ...(input.description === undefined ? {} : { description: input.description }),
          ...(input.external_id === undefined ? {} : { external_id: input.external_id }),
          updated_at: nowIso(),
        })
        .where('tenant_id', '=', input.tenant_id)
        .where('id', '=', input.id)
        .returning(recordColumns)
        .executeTakeFirst();
      return row === undefined ? undefined : toRecord(row);
    } catch (error) {
      if (isUniqueViolation(error) && input.external_id) {
        throw new AgentExternalIdConflictError(
          { tenant_id: input.tenant_id, external_id: input.external_id },
          { cause: error },
        );
      }
      throw error;
    }
  }

  async deleteAgent(input: DeleteAgentInput, transaction?: Transaction<Database>): Promise<void> {
    if (transaction === undefined) {
      await this.#db.transaction().execute(trx => this.deleteAgent(input, trx));
      return;
    }
    await transaction
      .deleteFrom('access_control')
      .where('tenant_id', '=', input.tenant_id)
      .where('resource_type', '=', 'agent')
      .where('resource_id', '=', input.id)
      .execute();
    await transaction.deleteFrom('agent').where('tenant_id', '=', input.tenant_id).where('id', '=', input.id).execute();
  }

  async listAgentCatalogUsage(
    input: ListAgentCatalogUsageInput,
    transaction?: Transaction<Database>,
  ): Promise<readonly AgentCatalogUsageRow[]> {
    if (input.names.length === 0) {
      return [];
    }
    const db = transaction ?? this.#db;
    const wanted = sql.join(input.names.map(name => sql`${name}`));
    const { rows } = await sql<AgentCatalogUsageRow>`
      SELECT agent_name, reference_name
      FROM (${catalogUsagePairs({ entity: input.entity, tenant_id: input.tenant_id })})
      WHERE reference_name IN (${wanted})
      ORDER BY agent_name`.execute(db);
    return rows;
  }

  async listAgentNamesUsingSandboxEnvironment(
    input: ListAgentNamesUsingSandboxEnvironmentInput,
    transaction?: Transaction<Database>,
  ): Promise<readonly string[]> {
    const db = transaction ?? this.#db;
    const rows = await db
      .selectFrom('agent')
      .select('name')
      .where('tenant_id', '=', input.tenant_id)
      .where(sql`json_extract(manifest, '$.config.sandbox.environment_name')`, '=', input.environment_name)
      .orderBy('name', 'asc')
      .execute();
    return rows.map(row => row.name);
  }

  /** Map unique violations to external_id vs name conflicts. */
  private async throwCreateUnique({
    error,
    tenant_id,
    name,
    external_id,
    transaction,
  }: {
    error: unknown;
    tenant_id: string;
    name: string;
    external_id: string | null;
    transaction?: Transaction<Database>;
  }): Promise<never> {
    if (external_id !== null) {
      const db = transaction ?? this.#db;
      const owner = await db
        .selectFrom('agent')
        .select('id')
        .where('tenant_id', '=', tenant_id)
        .where('external_id', '=', external_id)
        .executeTakeFirst();
      if (owner !== undefined) {
        throw new AgentExternalIdConflictError({ tenant_id, external_id }, { cause: error });
      }
    }
    throw new AgentNameConflictError({ tenant_id, name }, { cause: error });
  }
}
