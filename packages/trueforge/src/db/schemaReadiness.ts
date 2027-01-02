import type { TableMetadata } from 'kysely';

const common = {
  session: [
    'tenant_id',
    'session_id',
    'created_by_subject',
    'source',
    'agent_id',
    'agent_name',
    'agent_spec',
    'title',
    'last_turn_details',
    'external_id',
    'custom',
    'metadata',
    'metrics',
    'created_at',
    'updated_at',
    'last_activity_timestamp_ms',
  ],
  access_control: ['tenant_id', 'session_id', 'subject_type', 'subject_id', 'granted_by_subject', 'created_at'],
  memory_ingest_cursor: ['session_id', 'last_ingested_turn_id', 'external_thread_id', 'last_error', 'updated_at'],
  turn: [
    'session_id',
    'turn_id',
    'first_turn_id',
    'previous_turn_id',
    'ancestor_ids',
    'active_executor_id',
    'input',
    'state',
    'checkpoint',
    'custom',
    'created_at',
    'updated_at',
  ],
  turn_thread: [
    'session_id',
    'turn_id',
    'thread_id',
    'checkpoint',
    'agent_info',
    'current_context_usage',
    'updated_at',
  ],
  session_event: ['session_id', 'turn_id', 'event_id', 'event', 'created_at'],
  turn_inbound_events: ['session_id', 'turn_id', 'event_id', 'payload', 'consumed', 'created_at'],
  thread_context_log: ['append_id', 'session_id', 'thread_id', 'turn_id', 'body', 'created_at'],
  thread_capability_state: ['session_id', 'turn_id', 'thread_id', 'key', 'state', 'updated_at'],
  model_provider: ['tenant_id', 'name', 'manifest', 'created_at', 'updated_at'],
  web_search_provider: ['tenant_id', 'manifest', 'created_at', 'updated_at'],
  memory_provider: ['tenant_id', 'manifest', 'created_at', 'updated_at'],
  configuration: ['tenant_id', 'manifest', 'updated_at'],
  skill: ['tenant_id', 'name', 'manifest', 'created_at', 'updated_at'],
  sandbox_provider: ['tenant_id', 'manifest', 'created_at', 'updated_at'],
  agent: [
    'id',
    'tenant_id',
    'name',
    'description',
    'manifest',
    'external_id',
    'created_by_subject',
    'created_at',
    'updated_at',
  ],
  sandbox_environment: [
    'id',
    'tenant_id',
    'name',
    'description',
    'active_version',
    'lifecycle_stage',
    'enabled',
    'is_default',
    'created_by_subject',
    'created_at',
    'updated_at',
  ],
  sandbox_environment_version: [
    'id',
    'environment_id',
    'version',
    'manifest',
    'status',
    'status_reason',
    'external_ref',
    'internal_metadata',
    'created_by_subject',
    'created_at',
    'updated_at',
  ],
  sandbox_environment_secret: [
    'id',
    'tenant_id',
    'environment_id',
    'secret_name',
    'external_secret_name',
    'external_secret_id',
    'description',
    'hash',
    'created_at',
    'updated_at',
  ],
  schedule: [
    'id',
    'tenant_id',
    'agent_id',
    'agent_name',
    'name',
    'manifest',
    'status',
    'created_by_subject',
    'created_at',
    'updated_at',
  ],
  schedule_run: [
    'id',
    'tenant_id',
    'schedule_id',
    'name',
    'scheduled_for',
    'status',
    'created_by_subject',
    'triggered_at',
    'reason',
    'session_id',
    'created_at',
    'updated_at',
  ],
  mcp_server: ['id', 'tenant_id', 'name', 'manifest', 'oauth_server', 'oauth_client', 'created_at', 'updated_at'],
  oauth_token: ['oauth_server_id', 'user_id', 'token', 'updated_at'],
  oauth_pending_authorization: ['id', 'oauth_server_id', 'user_id', 'auth_data', 'created_at'],
};
const sqlite = {
  turn_thread_context: ['session_id', 'turn_id', 'thread_id', 'pos', 'append_id'],
};
const postgres = {
  turn_thread: ['context_ids'],
};

/** Read-only structural check; migration history alone cannot detect manual schema drift. */
export function assertDatabaseSchema(input: {
  tables: TableMetadata[];
  backend: 'sqlite' | 'postgres';
  schema: string | undefined;
}): void {
  const tables = new Map(
    input.tables
      .filter(table => !table.isView && (input.schema === undefined || table.schema === input.schema))
      .map(table => [table.name, new Set(table.columns.map(column => column.name))]),
  );
  const missing: string[] = [];
  for (const contract of [common, input.backend === 'sqlite' ? sqlite : postgres]) {
    for (const [name, columns] of Object.entries(contract)) {
      const actual = tables.get(name);
      if (actual === undefined) {
        missing.push(name);
        continue;
      }
      for (const column of columns) {
        if (!actual.has(column)) {
          missing.push(`${name}.${column}`);
        }
      }
    }
  }
  if (missing.length > 0) {
    throw new Error(`Database schema incompatible after migration; missing: ${[...new Set(missing)].join(', ')}`);
  }
}
