import { sql, type Kysely } from 'kysely';
import type { SessionMetricsChartDataResponse, SessionMetricsMeterResponse } from '../../../schemas/sessionMetrics';
import {
  buildSessionMetricsChartData,
  buildSessionMetricsMeters,
  buildSessionsByUserChartData,
  sessionMetricsStepSeconds,
  type GetSessionMetricsChartDataInput,
  type GetSessionMetricsInput,
  type GetSessionMetricsMetersInput,
  type SessionMetricsAggregate,
  type SessionMetricsBucket,
  type SessionMetricsUserCount,
} from '../../sessionMetricsStore';
import type { Database } from '../types';

async function fetchSessionMetricsAggregate(
  db: Kysely<Database>,
  input: GetSessionMetricsInput,
): Promise<SessionMetricsAggregate> {
  // Every session in the window (including zero-turn / zero-duration); matches foldSessionMetricsAggregate.
  // COALESCE keeps empty windows at 0 (percentile_cont would otherwise be null).
  let query = db
    .selectFrom('session')
    .select([
      sql<number>`COUNT(*)::int`.as('total_sessions'),
      sql<number>`COALESCE(SUM((metrics->>'total_turns')::bigint), 0)::double precision`.as('total_turns'),
      sql<number>`COALESCE(SUM((metrics->>'total_cost_in_usd')::double precision), 0)::double precision`.as(
        'total_cost_in_usd',
      ),
      sql<number>`COALESCE(MIN((metrics->>'total_turns')::bigint), 0)::double precision`.as('min_turns_per_session'),
      sql<number>`COALESCE(MAX((metrics->>'total_turns')::bigint), 0)::double precision`.as('max_turns_per_session'),
      sql<number>`COALESCE(percentile_cont(0.5) WITHIN GROUP (ORDER BY (metrics->>'total_turns')::double precision), 0)::double precision`.as(
        'median_turns_per_session',
      ),
      sql<number>`COALESCE(SUM((metrics->>'total_duration_ms')::bigint), 0)::double precision`.as(
        'total_session_duration_ms',
      ),
      sql<number>`COALESCE(MIN((metrics->>'total_duration_ms')::bigint), 0)::double precision`.as(
        'min_session_duration_ms',
      ),
      sql<number>`COALESCE(MAX((metrics->>'total_duration_ms')::bigint), 0)::double precision`.as(
        'max_session_duration_ms',
      ),
      sql<number>`COALESCE(percentile_cont(0.5) WITHIN GROUP (ORDER BY (metrics->>'total_duration_ms')::double precision), 0)::double precision`.as(
        'median_session_duration_ms',
      ),
      sql<number>`COALESCE(percentile_cont(0.95) WITHIN GROUP (ORDER BY (metrics->>'total_duration_ms')::double precision), 0)::double precision`.as(
        'p95_session_duration_ms',
      ),
    ])
    .where('tenant_id', '=', input.tenant_id)
    .where('agent_id', '=', input.agent_id);
  if (input.created_by_subject_id !== undefined) {
    query = query.where(sql`created_by_subject->>'subject_id'`, '=', input.created_by_subject_id);
  }
  const aggregateRow = await query
    .where('created_at', '>=', input.start_timestamp)
    .where('created_at', '<=', input.end_timestamp)
    .executeTakeFirstOrThrow();

  return {
    total_sessions: aggregateRow.total_sessions,
    total_turns: aggregateRow.total_turns,
    total_cost_in_usd: aggregateRow.total_cost_in_usd,
    min_turns_per_session: aggregateRow.min_turns_per_session,
    max_turns_per_session: aggregateRow.max_turns_per_session,
    median_turns_per_session: aggregateRow.median_turns_per_session,
    total_session_duration_ms: aggregateRow.total_session_duration_ms,
    min_session_duration_ms: aggregateRow.min_session_duration_ms,
    max_session_duration_ms: aggregateRow.max_session_duration_ms,
    median_session_duration_ms: aggregateRow.median_session_duration_ms,
    p95_session_duration_ms: aggregateRow.p95_session_duration_ms,
  };
}

async function fetchSessionMetricsBuckets(
  db: Kysely<Database>,
  input: GetSessionMetricsInput,
  step_seconds: number,
): Promise<SessionMetricsBucket[]> {
  // Sparse buckets only; builders zero-fill missing intervals for the chart line.
  const bucketTimestamp = sql<number>`
    (FLOOR(EXTRACT(EPOCH FROM created_at) / ${step_seconds}) * ${step_seconds})::double precision
  `;
  let query = db
    .selectFrom('session')
    .select([
      bucketTimestamp.as('timestamp_seconds'),
      sql<number>`COUNT(*)::int`.as('sessions'),
      sql<number>`COALESCE(SUM((metrics->>'total_turns')::bigint), 0)::double precision`.as('turns'),
      sql<number>`COALESCE(SUM((metrics->>'total_cost_in_usd')::double precision), 0)::double precision`.as('cost'),
    ])
    .where('tenant_id', '=', input.tenant_id)
    .where('agent_id', '=', input.agent_id);
  if (input.created_by_subject_id !== undefined) {
    query = query.where(sql`created_by_subject->>'subject_id'`, '=', input.created_by_subject_id);
  }
  const bucketRows = await query
    .where('created_at', '>=', input.start_timestamp)
    .where('created_at', '<=', input.end_timestamp)
    .groupBy(sql`1`)
    .orderBy('timestamp_seconds')
    .execute();

  return bucketRows.map(row => ({
    timestamp_seconds: row.timestamp_seconds,
    sessions: row.sessions,
    turns: row.turns,
    cost: row.cost,
  }));
}

export async function getSessionMetricsMeters(
  db: Kysely<Database>,
  input: GetSessionMetricsMetersInput,
): Promise<SessionMetricsMeterResponse> {
  const created_by_me = await fetchSessionMetricsAggregate(db, { ...input, created_by_subject_id: input.subject_id });
  const total = input.include_total
    ? await fetchSessionMetricsAggregate(db, { ...input, created_by_subject_id: undefined })
    : null;
  return buildSessionMetricsMeters({ total, created_by_me });
}

async function fetchSessionsByUser(
  db: Kysely<Database>,
  input: GetSessionMetricsInput,
): Promise<SessionMetricsUserCount[]> {
  let query = db
    .selectFrom('session')
    .select([
      sql<string>`COALESCE(created_by_subject->>'subject_id', 'unknown')`.as('subject_id'),
      sql<string>`COALESCE(MAX(created_by_subject->>'subject_display_name'), created_by_subject->>'subject_id', 'unknown')`.as(
        'subject_display_name',
      ),
      sql<number>`COUNT(*)::int`.as('sessions'),
    ])
    .where('tenant_id', '=', input.tenant_id)
    .where('agent_id', '=', input.agent_id);
  if (input.created_by_subject_id !== undefined) {
    query = query.where(sql`created_by_subject->>'subject_id'`, '=', input.created_by_subject_id);
  }
  const rows = await query
    .where('created_at', '>=', input.start_timestamp)
    .where('created_at', '<=', input.end_timestamp)
    .groupBy(sql`created_by_subject->>'subject_id'`)
    .execute();

  return rows.map(row => ({
    subject_id: row.subject_id,
    subject_display_name: row.subject_display_name,
    sessions: row.sessions,
  }));
}

export async function getSessionMetricsChartData(
  db: Kysely<Database>,
  input: GetSessionMetricsChartDataInput,
): Promise<SessionMetricsChartDataResponse> {
  if (input.chart_name === 'sessions_by_user') {
    const rows = await fetchSessionsByUser(db, input);
    return buildSessionsByUserChartData(rows);
  }
  const step_seconds = sessionMetricsStepSeconds(input);
  const buckets = await fetchSessionMetricsBuckets(db, input, step_seconds);
  return buildSessionMetricsChartData({ query: input, buckets, step_seconds });
}
