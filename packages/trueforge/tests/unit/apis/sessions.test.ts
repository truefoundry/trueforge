import type {
  ISessionStore,
  SessionHandle,
  TurnHandle,
  TurnRecord,
  TurnState,
} from '@truefoundry/trueforge-core/agent-session';
import { CancellationReason, TurnNotFoundError } from '@truefoundry/trueforge-core/agent-session';
import { NoResponderError, redisRequest, RequestTimeoutError } from '@truefoundry/trueforge-core/request-reply';
import type { RedisClientType } from 'redis';
import { createLogger } from 'winston';
import { createInitialTurnMetricsCheckpoint } from '../../../../trueforge-core/src/agent-session/turnMetrics';
import { cancelSessionTurn } from '../../../src/apis/sessions';
import configuration from '../../../src/config';
import { ActiveTurnRegistry } from '../../../src/runtime/activeTurns';

const logger = createLogger({ silent: true });

jest.mock('@truefoundry/trueforge-core/request-reply', () => {
  const actual = jest.requireActual<typeof import('@truefoundry/trueforge-core/request-reply')>(
    '@truefoundry/trueforge-core/request-reply',
  );
  return {
    ...actual,
    redisRequest: jest.fn(),
  };
});

const redisRequestMock = jest.mocked(redisRequest);

const SESSION_ID = 's1';
const REDIS = {} as RedisClientType;
const REMOTE_EXECUTOR = 'other1';

function silentLogger(): { warn: jest.Mock } {
  return { warn: jest.fn() };
}

function turnRecord(input: { turnId: string; state: TurnState; activeExecutorId?: string }): TurnRecord {
  const createdAt = new Date('2026-07-31T00:00:00.000Z');
  return {
    turn_id: input.turnId,
    session_id: SESSION_ID,
    first_turn_id: input.turnId,
    ancestor_ids: [],
    previous_turn_id: null,
    active_executor_id: input.activeExecutorId ?? configuration.EXECUTOR_ID,
    state: input.state,
    input: [],
    snapshot: {
      threads: {},
      mcp_servers: null,
      sandbox_info: null,
      approval_auto_response: null,
      mcp_auth_auto_response: null,
      ask_user_questions: null,
      ...createInitialTurnMetricsCheckpoint(createdAt.toISOString()),
    },
    created_at: createdAt,
    updated_at: createdAt,
    custom: null,
  };
}

function storeReturning(turn: TurnRecord | undefined): Pick<ISessionStore, 'getTurn'> {
  return { getTurn: () => Promise.resolve(turn) };
}

function sessionHandle(): Pick<SessionHandle, 'session_id' | 'freezeTurn'> {
  return {
    session_id: SESSION_ID,
    freezeTurn: jest.fn().mockResolvedValue(undefined),
  };
}

function cancelDeps(input: {
  activeTurns: ActiveTurnRegistry;
  turn: TurnRecord | undefined;
  session?: Pick<SessionHandle, 'session_id' | 'freezeTurn'>;
  redis?: RedisClientType;
  logger?: { warn: jest.Mock };
}): {
  activeTurns: ActiveTurnRegistry;
  session: Pick<SessionHandle, 'session_id' | 'freezeTurn'>;
  sessionStore: Pick<ISessionStore, 'getTurn'>;
  redis?: RedisClientType;
  logger: { warn: jest.Mock };
} {
  return {
    activeTurns: input.activeTurns,
    session: input.session ?? sessionHandle(),
    sessionStore: storeReturning(input.turn),
    ...(input.redis === undefined ? {} : { redis: input.redis }),
    logger: input.logger ?? silentLogger(),
  };
}

/** Registers a live run without consuming its stream, mirroring a turn mid-execution. */
function trackRun(registry: ActiveTurnRegistry, turnId: string): AbortController {
  const abortController = new AbortController();
  registry.track({
    turn: { session_id: SESSION_ID, id: turnId, state: { status: 'running' } } as TurnHandle,
    abortController,
    callerKey: 'caller',
    stream: (async function* () {
      await new Promise(() => undefined);
      yield 'never';
    })(),
  });
  return abortController;
}

describe('cancelSessionTurn', () => {
  beforeEach(() => {
    redisRequestMock.mockReset();
  });

  it('aborts a turn running in this process without freezing', async () => {
    const activeTurns = new ActiveTurnRegistry({ logger });
    const turnId = 'turn-local-running';
    const abortController = trackRun(activeTurns, turnId);
    const session = sessionHandle();

    await cancelSessionTurn(
      cancelDeps({ activeTurns, turn: turnRecord({ turnId: turnId, state: { status: 'running' } }), session }),
      {
        turnId,
      },
    );

    expect(abortController.signal.aborted).toBe(true);
    expect(abortController.signal.reason).toBe(CancellationReason.ClientCancelled);
    expect(session.freezeTurn).not.toHaveBeenCalled();
  });

  it('freezes when this executor owns the turn but the run is gone', async () => {
    const activeTurns = new ActiveTurnRegistry({ logger });
    const turnId = 'turn-local-gone';
    const session = sessionHandle();

    await cancelSessionTurn(
      cancelDeps({ activeTurns, turn: turnRecord({ turnId: turnId, state: { status: 'running' } }), session }),
      {
        turnId,
      },
    );

    expect(session.freezeTurn).toHaveBeenCalledWith({
      turn_id: turnId,
      reason: CancellationReason.ClientCancelled,
    });
  });

  it('aborts a paused turn parked in this process, then drops it from the registry', async () => {
    const activeTurns = new ActiveTurnRegistry({ logger });
    const turnId = 'turn-local-paused';
    const abortController = new AbortController();
    const parked = Promise.withResolvers<undefined>();
    const tracked = activeTurns.track({
      turn: { session_id: SESSION_ID, id: turnId, state: { status: 'paused' } } as TurnHandle,
      abortController,
      callerKey: 'caller',
      stream: (async function* () {
        yield 'paused';
        parked.resolve(undefined);
        await new Promise<void>(resolve => {
          abortController.signal.addEventListener('abort', () => resolve(), { once: true });
          if (abortController.signal.aborted) {
            resolve();
          }
        });
      })(),
    });
    const drain = (async () => {
      for await (const value of tracked) {
        void value;
      }
    })();
    const session = sessionHandle();

    await parked.promise;
    await cancelSessionTurn(
      cancelDeps({ activeTurns, turn: turnRecord({ turnId, state: { status: 'paused' } }), session }),
      { turnId },
    );

    expect(abortController.signal.aborted).toBe(true);
    expect(abortController.signal.reason).toBe(CancellationReason.ClientCancelled);
    expect(session.freezeTurn).not.toHaveBeenCalled();
    await drain;
    expect(
      activeTurns.cancelIfRunning({
        sessionId: SESSION_ID,
        turnId,
        abortReason: CancellationReason.ClientCancelled,
      }),
    ).toBe(false);
  });

  it('freezes a paused turn this executor owns when the run is gone', async () => {
    const activeTurns = new ActiveTurnRegistry({ logger });
    const turnId = 'turn-paused-gone';
    const session = sessionHandle();

    await cancelSessionTurn(
      cancelDeps({ activeTurns, turn: turnRecord({ turnId, state: { status: 'paused' } }), session }),
      { turnId },
    );

    expect(session.freezeTurn).toHaveBeenCalledWith({
      turn_id: turnId,
      reason: CancellationReason.ClientCancelled,
    });
  });

  it('asks the owning peer to cancel a paused turn and does not freeze when the peer aborts', async () => {
    const activeTurns = new ActiveTurnRegistry({ logger });
    const turnId = 'turn-paused-remote';
    const session = sessionHandle();
    redisRequestMock.mockResolvedValue({ status: 200, body: {} });

    await cancelSessionTurn(
      cancelDeps({
        activeTurns,
        turn: turnRecord({ turnId, state: { status: 'paused' }, activeExecutorId: REMOTE_EXECUTOR }),
        session,
        redis: REDIS,
      }),
      { turnId },
    );

    expect(redisRequestMock).toHaveBeenCalledWith(expect.objectContaining({ executorId: REMOTE_EXECUTOR }));
    expect(session.freezeTurn).not.toHaveBeenCalled();
  });

  it('freezes when the run is not in this process and there is no Redis client', async () => {
    const activeTurns = new ActiveTurnRegistry({ logger });
    const turnId = 'turn-remote-no-redis';
    const session = sessionHandle();

    await cancelSessionTurn(
      cancelDeps({
        activeTurns,
        turn: turnRecord({ turnId: turnId, state: { status: 'running' }, activeExecutorId: REMOTE_EXECUTOR }),
        session,
      }),
      { turnId },
    );

    expect(session.freezeTurn).toHaveBeenCalledWith({
      turn_id: turnId,
      reason: CancellationReason.ClientCancelled,
    });
  });

  it('does not freeze when the owning peer aborts', async () => {
    const activeTurns = new ActiveTurnRegistry({ logger });
    const turnId = 'turn-remote-ok';
    const session = sessionHandle();
    redisRequestMock.mockResolvedValue({ status: 200, body: {} });

    await cancelSessionTurn(
      cancelDeps({
        activeTurns,
        turn: turnRecord({ turnId: turnId, state: { status: 'running' }, activeExecutorId: REMOTE_EXECUTOR }),
        session,
        redis: REDIS,
      }),
      { turnId },
    );

    expect(redisRequestMock).toHaveBeenCalledWith(
      expect.objectContaining({
        executorId: REMOTE_EXECUTOR,
      }),
    );
    expect(session.freezeTurn).not.toHaveBeenCalled();
  });

  it('freezes when the owning peer is alive but the turn is not running there', async () => {
    const activeTurns = new ActiveTurnRegistry({ logger });
    const turnId = 'turn-remote-412';
    const session = sessionHandle();
    redisRequestMock.mockResolvedValue({ status: 412, body: { message: 'Turn is not running on this executor' } });

    await cancelSessionTurn(
      cancelDeps({
        activeTurns,
        turn: turnRecord({ turnId: turnId, state: { status: 'running' }, activeExecutorId: REMOTE_EXECUTOR }),
        session,
        redis: REDIS,
      }),
      { turnId },
    );

    expect(session.freezeTurn).toHaveBeenCalled();
  });

  it('freezes when the owning executor is unreachable', async () => {
    const activeTurns = new ActiveTurnRegistry({ logger });
    const turnId = 'turn-remote-no-responder';
    const session = sessionHandle();
    const cancelLogger = silentLogger();
    redisRequestMock.mockRejectedValue(new NoResponderError(REMOTE_EXECUTOR));

    await expect(
      cancelSessionTurn(
        cancelDeps({
          activeTurns,
          turn: turnRecord({ turnId: turnId, state: { status: 'running' }, activeExecutorId: REMOTE_EXECUTOR }),
          session,
          redis: REDIS,
          logger: cancelLogger,
        }),
        { turnId },
      ),
    ).resolves.toBeUndefined();
    expect(session.freezeTurn).toHaveBeenCalled();
    expect(cancelLogger.warn).toHaveBeenCalledWith(
      'Failed to reach owning executor over Redis; freezing the turn',
      expect.objectContaining({ turn_id: turnId, owner: REMOTE_EXECUTOR }),
    );
  });

  it('freezes when waiting for the owning executor times out', async () => {
    const activeTurns = new ActiveTurnRegistry({ logger });
    const turnId = 'turn-remote-timeout';
    const session = sessionHandle();
    const cancelLogger = silentLogger();
    redisRequestMock.mockRejectedValue(new RequestTimeoutError(60_000));

    await expect(
      cancelSessionTurn(
        cancelDeps({
          activeTurns,
          turn: turnRecord({ turnId: turnId, state: { status: 'running' }, activeExecutorId: REMOTE_EXECUTOR }),
          session,
          redis: REDIS,
          logger: cancelLogger,
        }),
        { turnId },
      ),
    ).resolves.toBeUndefined();
    expect(session.freezeTurn).toHaveBeenCalled();
    expect(cancelLogger.warn).toHaveBeenCalledWith(
      'Timed out waiting for owning executor to cancel; freezing the turn',
      expect.objectContaining({ turn_id: turnId, owner: REMOTE_EXECUTOR }),
    );
  });

  it('freezes when Redis itself cannot be reached', async () => {
    const activeTurns = new ActiveTurnRegistry({ logger });
    const turnId = 'turn-remote-redis-down';
    const session = sessionHandle();
    const cancelLogger = silentLogger();
    redisRequestMock.mockRejectedValue(new Error('Redis connection closed'));

    await expect(
      cancelSessionTurn(
        cancelDeps({
          activeTurns,
          turn: turnRecord({ turnId: turnId, state: { status: 'running' }, activeExecutorId: REMOTE_EXECUTOR }),
          session,
          redis: REDIS,
          logger: cancelLogger,
        }),
        { turnId },
      ),
    ).resolves.toBeUndefined();
    expect(session.freezeTurn).toHaveBeenCalled();
    expect(cancelLogger.warn).toHaveBeenCalledWith(
      'Failed to reach owning executor over Redis; freezing the turn',
      expect.objectContaining({
        turn_id: turnId,
        owner: REMOTE_EXECUTOR,
        error: 'Redis connection closed',
      }),
    );
  });

  it('treats a missing turn as a successful cancel', async () => {
    const activeTurns = new ActiveTurnRegistry({ logger });
    const turnId = 'turn-missing';
    const session = sessionHandle();
    session.freezeTurn = jest.fn().mockRejectedValue(new TurnNotFoundError(turnId));

    await expect(
      cancelSessionTurn(
        cancelDeps({ activeTurns, turn: turnRecord({ turnId: turnId, state: { status: 'running' } }), session }),
        {
          turnId,
        },
      ),
    ).resolves.toBeUndefined();
  });
});
