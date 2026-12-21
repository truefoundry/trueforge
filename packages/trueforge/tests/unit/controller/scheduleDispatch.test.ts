import { AgentSpecSchema } from '@truefoundry/trueforge-core/agent-session';
import { internalTrueForgeClient } from '../../../src/controller/internalTrueForgeClient';
import {
  loadScheduleAgent,
  loadScheduleDispatchItem,
  prepareScheduleRun,
  ScheduleAgentNotFoundError,
  scheduleDispatchLoop,
  scheduleRunFailureReason,
  ScheduleRunNotFoundError,
} from '../../../src/controller/scheduleDispatch';
import type { AgentRecord } from '../../../src/db/agentStore';
import type { ScheduleDispatchItem, ScheduleRunRecord } from '../../../src/db/scheduleStore';
import { ScheduleManifestSchema } from '../../../src/schemas/schedule';

function agentRecord(): AgentRecord {
  return {
    id: 'agent-1',
    tenant_id: 'default',
    name: 'reporter',
    description: 'Test agent.',
    manifest: AgentSpecSchema.parse({
      model: { type: 'fixed', name: 'test-provider/test-model' },
      instructions: 'test',
    }),
    external_id: null,
    created_by_subject: { subject_id: 'tester', subject_type: 'user', subject_display_name: 'tester' },
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
  };
}

describe('scheduleRunFailureReason', () => {
  it('uses Error.message when non-empty', () => {
    expect(scheduleRunFailureReason(new Error('executor unavailable'))).toBe('executor unavailable');
  });

  it('falls back when message is blank or value is not an Error', () => {
    expect(scheduleRunFailureReason(new Error('   '))).toBe('Schedule run failed');
    expect(scheduleRunFailureReason('boom')).toBe('Schedule run failed');
    expect(scheduleRunFailureReason(null)).toBe('Schedule run failed');
  });
});

function item(): ScheduleDispatchItem {
  return {
    run: {
      id: 'run-1',
      tenant_id: 'default',
      schedule_id: 'sched-1',
      name: 'sched-1',
      scheduled_for: '2026-08-31T00:00:00.000Z',
      status: 'scheduled',
      created_by_subject: { subject_id: 'tester', subject_type: 'user', subject_display_name: 'tester' },
      triggered_at: null,
      reason: null,
      session_id: null,
      created_at: '2026-08-31T00:00:00.000Z',
      updated_at: '2026-08-31T00:00:00.000Z',
    },
    schedule: {
      id: 'sched-1',
      tenant_id: 'default',
      agent_id: 'agent-1',
      agent_name: 'reporter',
      name: 'daily',
      manifest: ScheduleManifestSchema.parse({
        task: 'Write the report',
        cron: '0 * * * *',
        timezone: 'UTC',
        status: 'active',
      }),
      status: 'active',
      created_by_subject: { subject_id: 'tester', subject_type: 'user', subject_display_name: 'tester' },
      created_at: '2026-08-31T00:00:00.000Z',
      updated_at: '2026-08-31T00:00:00.000Z',
    },
  };
}

function fakeLogger() {
  return { error: jest.fn(), debug: jest.fn(), info: jest.fn(), warn: jest.fn() };
}

function fakeSessions({ getOrCreateByExternalId }: { getOrCreateByExternalId?: jest.Mock }) {
  return {
    getOrCreateByExternalId: getOrCreateByExternalId ?? jest.fn(),
  };
}

function fakeStore(dispatchItem: ScheduleDispatchItem) {
  return {
    listScheduledRuns: jest.fn().mockResolvedValue([dispatchItem.run]),
    getSchedule: jest.fn().mockResolvedValue(dispatchItem.schedule),
    getScheduleForUpdate: jest.fn().mockResolvedValue(dispatchItem.schedule),
    updateRun: jest.fn().mockResolvedValue(dispatchItem.run satisfies ScheduleRunRecord),
    createRun: jest.fn().mockResolvedValue(undefined),
  };
}

async function tickDispatch() {
  const dispatchItem = item();
  const store = fakeStore(dispatchItem);
  const logger = fakeLogger();
  const loop = scheduleDispatchLoop({
    scheduleStore: store as never,
    logger: logger as never,
    withTransaction: async callback => callback({} as never),
  });
  await loop.tick(new AbortController().signal);
  return { store, logger };
}

describe('scheduleDispatchLoop', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('hands the persisted run id to the execution client', async () => {
    const execute = jest.spyOn(internalTrueForgeClient, 'executeScheduleRun').mockResolvedValue(undefined);

    await tickDispatch();

    expect(execute).toHaveBeenCalledTimes(1);
    expect(execute).toHaveBeenCalledWith('run-1');
  });

  it('marks execution failures as failed', async () => {
    jest.spyOn(internalTrueForgeClient, 'executeScheduleRun').mockRejectedValue(new Error('request failed'));

    const { logger } = await tickDispatch();

    expect(logger.error).toHaveBeenCalledWith(
      'Failed to hand off triggered run',
      expect.objectContaining({ run_id: 'run-1' }),
    );
  });
});

describe('loadScheduleAgent', () => {
  it("looks up the schedule's agent by name", async () => {
    const getAgent = jest.fn().mockResolvedValue(agentRecord());
    expect(await loadScheduleAgent({ schedule: item().schedule, agentStore: { getAgent } as never })).toEqual(
      agentRecord(),
    );
    expect(getAgent).toHaveBeenCalledWith({ tenant_id: 'default', name: 'reporter' });
  });

  it('throws when the schedule agent is missing', async () => {
    await expect(
      loadScheduleAgent({
        schedule: item().schedule,
        agentStore: { getAgent: jest.fn().mockResolvedValue(undefined) } as never,
      }),
    ).rejects.toBeInstanceOf(ScheduleAgentNotFoundError);
  });
});

describe('prepareScheduleRun', () => {
  it('get-or-creates a session and returns a prepared turn with the schedule task', async () => {
    const dispatchItem = item();
    const listTurns = jest.fn().mockResolvedValue({ data: [] });
    const session = { session_id: 'session-1', listTurns };
    const getOrCreateByExternalId = jest.fn().mockResolvedValue({ session, created: true });
    const updateRun = jest.fn().mockResolvedValue(undefined);

    const prepared = await prepareScheduleRun({
      item: dispatchItem,
      agent: agentRecord(),
      sessions: fakeSessions({ getOrCreateByExternalId }) as never,
      scheduleStore: { updateRun },
    });

    expect(updateRun).toHaveBeenCalledWith({ tenant_id: 'default', id: 'run-1', session_id: 'session-1' });
    expect(getOrCreateByExternalId).toHaveBeenCalledWith({
      tenant_id: 'default',
      external_id: 'run-1',
      created_by_subject: { subject_id: 'tester', subject_type: 'user', subject_display_name: 'tester' },
      agent: { type: 'reference', id: 'agent-1', name: 'reporter' },
      source: { type: 'schedule', id: 'sched-1', run_id: 'run-1' },
      metadata: { 'tfg.source': 'schedule' },
    });
    expect(prepared).toEqual({
      session,
      input: [{ type: 'user.message', content: 'Write the report' }],
      previous_turn_id: 'none',
      userRef: 'tester',
    });
  });

  it('links the session and returns undefined when the session already has a turn', async () => {
    const listTurns = jest.fn().mockResolvedValue({ data: [{ turn_id: 'turn-1' }] });
    const getOrCreateByExternalId = jest.fn().mockResolvedValue({
      session: { session_id: 'session-1', listTurns },
      created: false,
    });
    const updateRun = jest.fn().mockResolvedValue(undefined);

    const prepared = await prepareScheduleRun({
      item: item(),
      agent: agentRecord(),
      sessions: fakeSessions({ getOrCreateByExternalId }) as never,
      scheduleStore: { updateRun },
    });

    expect(prepared).toBeUndefined();
    expect(updateRun).toHaveBeenCalledWith({ tenant_id: 'default', id: 'run-1', session_id: 'session-1' });
  });
});

describe('loadScheduleDispatchItem', () => {
  it('loads run context by id', async () => {
    const dispatchItem = item();
    const scheduleStore = {
      getRunById: jest.fn().mockResolvedValue(dispatchItem.run),
      getSchedule: jest.fn().mockResolvedValue(dispatchItem.schedule),
    };

    await expect(
      loadScheduleDispatchItem({
        scheduleRunId: 'run-1',
        scheduleStore: scheduleStore as never,
      }),
    ).resolves.toEqual(dispatchItem);

    expect(scheduleStore.getRunById).toHaveBeenCalledWith({ id: 'run-1' });
    expect(scheduleStore.getSchedule).toHaveBeenCalledWith({ tenant_id: 'default', id: 'sched-1' });
  });

  it('rejects an unknown run id before loading a schedule', async () => {
    const getSchedule = jest.fn();
    await expect(
      loadScheduleDispatchItem({
        scheduleRunId: 'missing',
        scheduleStore: { getRunById: jest.fn().mockResolvedValue(undefined), getSchedule } as never,
      }),
    ).rejects.toBeInstanceOf(ScheduleRunNotFoundError);
    expect(getSchedule).not.toHaveBeenCalled();
  });
});
