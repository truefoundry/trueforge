import {
  SessionLastTurnDetailsSchema,
  SessionMetadataSchema,
  SessionSourceSchema,
  SubjectSchema,
  type AgentSpec,
  type SessionLastTurnDetails,
  type SessionMetadata,
  type SessionMetrics,
  type SessionSource,
  type Subject,
} from '@truefoundry/trueforge-core/agent-session';
import type { SessionRecord } from '@truefoundry/trueforge-core/agent-session/models/SessionRecord';
import type {
  CreateSessionInput,
  DeleteSessionInput,
  GetAgentIdsByIdsInput,
  GetOwnedIdsInput,
  GetSessionByExternalIdInput,
  GetSessionByIdInput,
  GetSessionInput,
  ListSessionsInput,
  UpdateSessionInput,
} from '@truefoundry/trueforge-core/agent-session/store/ISessionStore';
import {
  decodeSessionListPageToken,
  paginateSessionListRows,
} from '@truefoundry/trueforge-core/agent-session/store/SessionListPageToken';
import {
  SessionAlreadyExistsError,
  SessionExternalIdConflictError,
  SessionNotFoundError,
  SessionStoreInvariantError,
} from '@truefoundry/trueforge-core/agent-session/store/SessionStoreErrors';
import { sql, type Kysely } from 'kysely';
import { SESSION_RESOURCE_TYPE } from '../../../accessControlStore';
import { sessionAgentFromColumns, sessionAgentToColumns } from '../../../sessionAgentColumns';
import { isUniqueViolation } from '../../client';
import { jsonbBind, jsonText, nowIso, whereCreatedByOrAgentIds } from '../../sqlExpressions';
import type { Database } from '../../types';

type SessionCustom = Record<string, never>;
type ProtoSessionRecord = SessionRecord<SessionCustom>;

function isEmptyCustomRecord(value: Record<string, unknown>): value is SessionCustom {
  return Object.keys(value).length === 0;
}

function parseSessionCustom(value: Record<string, unknown> | null): SessionCustom | null {
  if (value === null) {
    return null;
  }
  if (!isEmptyCustomRecord(value)) {
    throw new SessionStoreInvariantError('non-empty session custom is not supported');
  }
  return value;
}

function parseSessionMetadata(value: unknown): SessionMetadata {
  return SessionMetadataSchema.parse(value);
}

function mapRowToSessionRecord(row: {
  tenant_id: string;
  session_id: string;
  created_by_subject: Subject;
  source: SessionSource | null;
  agent_id: string | null;
  agent_name: string | null;
  agent_spec: AgentSpec | null;
  title: string | null;
  last_turn_details: SessionLastTurnDetails | null;
  external_id: string | null;
  custom: Record<string, unknown> | null;
  metadata: SessionMetadata;
  metrics: SessionMetrics;
  created_at: string;
  updated_at: string;
  last_activity_timestamp_ms: number;
}): ProtoSessionRecord {
  return {
    tenant_id: row.tenant_id,
    session_id: row.session_id,
    created_by_subject: SubjectSchema.parse(row.created_by_subject),
    source: SessionSourceSchema.nullable().parse(row.source),
    agent: sessionAgentFromColumns({
      session_id: row.session_id,
      agent_id: row.agent_id,
      agent_name: row.agent_name,
      agent_spec: row.agent_spec,
    }),
    title: row.title,
    last_turn_details: SessionLastTurnDetailsSchema.nullable().parse(row.last_turn_details),
    external_id: row.external_id,
    custom: parseSessionCustom(row.custom),
    metadata: parseSessionMetadata(row.metadata),
    metrics: row.metrics,
    created_at: new Date(row.created_at),
    updated_at: new Date(row.updated_at),
    last_activity_timestamp_ms: row.last_activity_timestamp_ms,
  };
}

function sessionSelectColumns() {
  return [
    'tenant_id' as const,
    'session_id' as const,
    jsonText<Subject>(sql.ref('created_by_subject')).as('created_by_subject'),
    jsonText<SessionSource | null>(sql.ref('source')).as('source'),
    'agent_id' as const,
    'agent_name' as const,
    jsonText<AgentSpec | null>(sql.ref('agent_spec')).as('agent_spec'),
    'title' as const,
    jsonText<SessionLastTurnDetails | null>(sql.ref('last_turn_details')).as('last_turn_details'),
    'external_id' as const,
    jsonText<Record<string, unknown> | null>(sql.ref('custom')).as('custom'),
    jsonText<SessionMetadata>(sql.ref('metadata')).as('metadata'),
    jsonText<SessionMetrics>(sql.ref('metrics')).as('metrics'),
    'created_at' as const,
    'updated_at' as const,
    'last_activity_timestamp_ms' as const,
  ];
}

export async function createSession(db: Kysely<Database>, input: CreateSessionInput<SessionCustom>): Promise<void> {
  const columns = sessionAgentToColumns(input.agent);
  const now = nowIso();

  try {
    await db
      .insertInto('session')
      .values({
        tenant_id: input.tenant_id,
        session_id: input.session_id,
        created_by_subject: jsonbBind(input.created_by_subject),
        source: input.source !== null ? jsonbBind(input.source) : null,
        agent_id: columns.agent_id,
        agent_name: columns.agent_name,
        agent_spec: columns.agent_spec !== null ? jsonbBind(columns.agent_spec) : null,
        title: null,
        custom: input.custom !== null ? jsonbBind(input.custom) : null,
        metadata: jsonbBind(input.metadata),
        external_id: input.external_id,
        metrics: jsonbBind({
          total_duration_ms: 0,
          total_turns: 0,
        }),
        created_at: now,
        updated_at: now,
        last_activity_timestamp_ms: Date.now(),
      })
      .execute();
  } catch (error) {
    if (isUniqueViolation(error)) {
      // Which index fired is resolved by lookup, not by parsing the driver
      // message: SQLite describes a partial unique index by column list or by
      // index name depending on version. The failed INSERT already rolled back,
      // so a hit here is the pre-existing row that owns this external id.
      if (input.external_id !== null) {
        const owner = await getSessionByExternalId(db, {
          tenant_id: input.tenant_id,
          external_id: input.external_id,
        });
        if (owner !== undefined) {
          throw new SessionExternalIdConflictError(input.external_id, { cause: error });
        }
      }
      throw new SessionAlreadyExistsError(input.session_id, { cause: error });
    }
    throw error;
  }
}

export async function deleteSession(db: Kysely<Database>, input: DeleteSessionInput): Promise<void> {
  await db.transaction().execute(async trx => {
    await trx
      .deleteFrom('access_control')
      .where('tenant_id', '=', input.tenant_id)
      .where('resource_type', '=', SESSION_RESOURCE_TYPE)
      .where('resource_id', '=', input.session_id)
      .execute();
    await trx
      .deleteFrom('session')
      .where('tenant_id', '=', input.tenant_id)
      .where('session_id', '=', input.session_id)
      .execute();
  });
}

export async function getSession(
  db: Kysely<Database>,
  input: GetSessionInput,
): Promise<ProtoSessionRecord | undefined> {
  const row = await db
    .selectFrom('session')
    .select(sessionSelectColumns)
    .where('tenant_id', '=', input.tenant_id)
    .where('session_id', '=', input.session_id)
    .executeTakeFirst();

  if (row === undefined) {
    return undefined;
  }

  return mapRowToSessionRecord(row);
}

export async function getSessionById(
  db: Kysely<Database>,
  input: GetSessionByIdInput,
): Promise<ProtoSessionRecord | undefined> {
  const row = await db
    .selectFrom('session')
    .select(sessionSelectColumns)
    .where('session_id', '=', input.session_id)
    .executeTakeFirst();

  if (row === undefined) {
    return undefined;
  }

  return mapRowToSessionRecord(row);
}

export async function getAgentIdsByIds(
  db: Kysely<Database>,
  input: GetAgentIdsByIdsInput,
): Promise<ReadonlyMap<string, string>> {
  if (input.ids.length === 0) {
    return new Map();
  }
  const rows = await db
    .selectFrom('session')
    .select(['session_id', 'agent_id'])
    .where('tenant_id', '=', input.tenant_id)
    .where('session_id', 'in', [...input.ids])
    .where('agent_id', 'is not', null)
    .execute();
  return new Map(rows.flatMap(row => (row.agent_id === null ? [] : [[row.session_id, row.agent_id] as const])));
}

export async function getOwnedIds(db: Kysely<Database>, input: GetOwnedIdsInput): Promise<readonly string[]> {
  if (input.ids.length === 0) {
    return [];
  }
  const rows = await db
    .selectFrom('session')
    .select('session_id')
    .where('tenant_id', '=', input.tenant_id)
    .where('session_id', 'in', [...input.ids])
    .where(sql`json_extract(created_by_subject, '$.subject_id')`, '=', input.subject_id)
    .execute();
  return rows.map(row => row.session_id);
}

export async function getSessionByExternalId(
  db: Kysely<Database>,
  input: GetSessionByExternalIdInput,
): Promise<ProtoSessionRecord | undefined> {
  const row = await db
    .selectFrom('session')
    .select(sessionSelectColumns)
    .where('tenant_id', '=', input.tenant_id)
    .where('external_id', '=', input.external_id)
    .executeTakeFirst();

  if (row === undefined) {
    return undefined;
  }

  return mapRowToSessionRecord(row);
}

export async function updateSession(db: Kysely<Database>, input: UpdateSessionInput<SessionCustom>): Promise<void> {
  const agent = input.agent;
  const title = input.title;
  const metadata = input.metadata;

  if (agent !== undefined) {
    const existing = await getSession(db, { tenant_id: input.tenant_id, session_id: input.session_id });
    if (existing === undefined) {
      throw new SessionNotFoundError(input.session_id);
    }
    if (existing.agent.type === 'reference') {
      throw new SessionStoreInvariantError(`Session ${input.session_id} is named; agent cannot be updated`);
    }
  }

  let qb = db
    .updateTable('session')
    .set({
      updated_at: nowIso(),
      last_activity_timestamp_ms: Date.now(),
    })
    .where('tenant_id', '=', input.tenant_id)
    .where('session_id', '=', input.session_id);

  if (agent !== undefined) {
    qb = qb.set({ agent_spec: jsonbBind(agent.spec) });
  }
  if (title !== undefined) {
    qb = qb.set({ title });
  }
  if (metadata !== undefined) {
    qb = qb.set({ metadata: jsonbBind(metadata) });
  }

  const result = await qb.executeTakeFirst();

  const numUpdatedRows = Number(result.numUpdatedRows);
  if (numUpdatedRows === 0) {
    throw new SessionNotFoundError(input.session_id);
  }
}

export async function listSessions(
  db: Kysely<Database>,
  input: ListSessionsInput,
): Promise<{
  data: ProtoSessionRecord[];
  pagination: { next_page_token?: string | undefined; previous_page_token?: string | undefined };
}> {
  const limit = input.limit;
  const order = input.order ?? 'desc';
  const cursor = decodeSessionListPageToken(input.page_token);

  let query = db.selectFrom('session').select(sessionSelectColumns).where('tenant_id', '=', input.tenant_id);

  if (input.agent_id !== undefined) {
    query = query.where('agent_id', '=', input.agent_id);
  }
  query = whereCreatedByOrAgentIds(query, input.created_by_or_agent_ids);
  if (input.metadata !== undefined) {
    if (Object.keys(input.metadata).length === 0) {
      query = query.where(sql<boolean>`NOT EXISTS (SELECT 1 FROM json_each(metadata))`);
    } else {
      for (const [key, value] of Object.entries(input.metadata)) {
        // Match metadata keys exactly; some key names are parsed as JSON paths.
        query = query.where(
          sql<boolean>`EXISTS (SELECT 1 FROM json_each(metadata) WHERE key = ${key} AND atom = ${value})`,
        );
      }
    }
  }
  if (input.source_type !== undefined) {
    query = query.where(sql`json_extract(source, '$.type')`, '=', input.source_type);
  }
  if (input.source_id !== undefined) {
    query = query.where(sql`json_extract(source, '$.id')`, '=', input.source_id);
  }
  if (input.start_timestamp !== undefined) {
    query = query.where('created_at', '>=', input.start_timestamp.toISOString());
  }
  if (input.end_timestamp !== undefined) {
    query = query.where('created_at', '<=', input.end_timestamp.toISOString());
  }

  if (cursor) {
    const cursorUpdatedAt = cursor.updated_at;
    const sessionId = cursor.session_id;
    if (order === 'asc') {
      query = query.where(eb =>
        eb.or([
          eb('updated_at', '>', cursorUpdatedAt),
          eb.and([eb('updated_at', '=', cursorUpdatedAt), eb('session_id', '>', sessionId)]),
        ]),
      );
    } else {
      query = query.where(eb =>
        eb.or([
          eb('updated_at', '<', cursorUpdatedAt),
          eb.and([eb('updated_at', '=', cursorUpdatedAt), eb('session_id', '<', sessionId)]),
        ]),
      );
    }
  }

  if (order === 'asc') {
    query = query.orderBy('updated_at', 'asc').orderBy('session_id', 'asc');
  } else {
    query = query.orderBy('updated_at', 'desc').orderBy('session_id', 'desc');
  }

  const rows = await query.limit(limit + 1).execute();
  // SQLite stores updated_at as ISO text already — use it directly for the keyset cursor.
  const { data: pageRows, pagination } = paginateSessionListRows(rows, limit, row => row.updated_at);

  return { data: pageRows.map(mapRowToSessionRecord), pagination };
}
