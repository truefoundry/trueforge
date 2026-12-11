import { Daytona, DaytonaError, Sandbox } from '@daytona/sdk';
import { DaytonaSandboxProvider } from '../../../../src/core/sandbox/provider/DaytonaProvider';
import { makeSilentLogger } from '../../harnessMocks';

const TENANT = 'test-tenant';
const OK = { exitCode: 0, result: 'ok' };

type ExecuteOutcome = Promise<typeof OK>;

interface SandboxDouble {
  sandbox: Sandbox;
  starts: () => number;
  executeCalls: () => number;
  setState: (state: string) => void;
  setExecute: (execute: (call: number) => ExecuteOutcome) => void;
}

/**
 * Stateful stand-in for one Daytona sandbox. The provider only touches the members defined here.
 * Its handle is cached per id, so every test uses its own id.
 */
function makeSandboxDouble(name: string): SandboxDouble {
  let state = 'started';
  let starts = 0;
  let executeCalls = 0;
  let execute: (call: number) => ExecuteOutcome = () => Promise.resolve(OK);
  // Built from Sandbox.prototype so the double is a Sandbox without a type assertion.
  const sandbox: Sandbox = Object.create(Sandbox.prototype);
  Object.defineProperties(sandbox, {
    name: { value: name },
    state: { get: () => state },
    recoverable: { value: false },
    refreshData: { value: () => Promise.resolve() },
    start: {
      value: () => {
        starts++;
        state = 'started';
        return Promise.resolve();
      },
    },
    stop: {
      // Force stop ends the sandbox; the caller's in-flight command fails separately.
      value: () => {
        state = 'stopped';
        return Promise.resolve();
      },
    },
    process: {
      value: {
        executeCommand: () => {
          executeCalls++;
          return execute(executeCalls);
        },
      },
    },
  });
  return {
    sandbox,
    starts: () => starts,
    executeCalls: () => executeCalls,
    setState: next => {
      state = next;
    },
    setExecute: next => {
      execute = next;
    },
  };
}

function makeProvider(double: SandboxDouble): DaytonaSandboxProvider {
  const client = new Daytona({ apiKey: 'dtn-test', useDeprecatedPolling: true, requestTimeoutMs: 1000 });
  jest.spyOn(client, 'get').mockImplementation(() => Promise.resolve(double.sandbox));
  return new DaytonaSandboxProvider({
    client,
    apiKey: 'dtn-test',
    apiUrl: 'https://daytona.test/api',
    tenantName: TENANT,
    timeoutMs: 1000,
    autoStopIntervalInMinutes: 5,
    autoArchiveIntervalInMinutes: 60,
    autoDeleteIntervalInMinutes: 7200,
    fileMaxBytesForDownload: 1024,
    logger: makeSilentLogger(),
  });
}

afterEach(() => {
  jest.restoreAllMocks();
});

describe('DaytonaSandboxProvider.stop during exec', () => {
  it('does not restart the sandbox or re-run the command when a stop interrupts it', async () => {
    const id = `${TENANT}.stop-interrupts`;
    const double = makeSandboxDouble(id);
    double.setExecute(
      () =>
        new Promise((_resolve, reject) => {
          // Daytona fails the in-flight toolbox request once the sandbox is down.
          setTimeout(() => {
            reject(new DaytonaError('sandbox is not running', 409));
          }, 50);
        }),
    );
    const provider = makeProvider(double);

    const exec = provider.exec({ sandboxId: id, command: 'sleep 360' });
    await new Promise(resolve => setTimeout(resolve, 10));
    await provider.stop(id);
    await exec;

    expect({ starts: double.starts(), executeCalls: double.executeCalls() }).toEqual({ starts: 0, executeCalls: 1 });
  });

  it('does not restart the sandbox when several in-flight calls are interrupted', async () => {
    const id = `${TENANT}.stop-interrupts-many`;
    const double = makeSandboxDouble(id);
    double.setExecute(
      call =>
        new Promise((_resolve, reject) => {
          setTimeout(() => {
            reject(new DaytonaError('sandbox is not running', 409));
          }, 30 * call);
        }),
    );
    const provider = makeProvider(double);

    const execs = [
      provider.exec({ sandboxId: id, command: 'sleep 360' }),
      provider.exec({ sandboxId: id, command: 'sleep 361' }),
    ];
    await new Promise(resolve => setTimeout(resolve, 10));
    await provider.stop(id);
    const results = await Promise.all(execs);

    expect(results.map(result => result.success)).toEqual([false, false]);
    expect({ starts: double.starts(), executeCalls: double.executeCalls() }).toEqual({ starts: 0, executeCalls: 2 });
  });

  it('restores the stopped sandbox for the next exec', async () => {
    const id = `${TENANT}.next-turn`;
    const double = makeSandboxDouble(id);
    const provider = makeProvider(double);
    await provider.stop(id);

    const result = await provider.exec({ sandboxId: id, command: 'echo hi' });

    expect(result).toEqual({ success: true, response: OK });
    expect({ starts: double.starts(), executeCalls: double.executeCalls() }).toEqual({ starts: 1, executeCalls: 1 });
  });

  it('still recovers a sandbox that stopped on its own (idle auto-stop)', async () => {
    const id = `${TENANT}.idle-stop`;
    const double = makeSandboxDouble(id);
    double.setExecute(call => {
      if (call !== 1) {
        return Promise.resolve(OK);
      }
      // The idle auto-stop lands while the command is running.
      double.setState('stopped');
      return Promise.reject(new DaytonaError('sandbox is not running', 409));
    });
    const provider = makeProvider(double);

    const result = await provider.exec({ sandboxId: id, command: 'echo hi' });

    expect(result).toEqual({ success: true, response: OK });
    expect({ starts: double.starts(), executeCalls: double.executeCalls() }).toEqual({ starts: 1, executeCalls: 2 });
  });
});
