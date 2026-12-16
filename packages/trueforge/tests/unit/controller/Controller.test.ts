import { TrueForgeError } from '@truefoundry/trueforge-sdk';
import { Controller } from '../../../src/controller/Controller';

function fakeLogger() {
  return { error: jest.fn(), debug: jest.fn(), info: jest.fn(), warn: jest.fn() };
}

async function failedPassFields(error: unknown): Promise<Record<string, unknown>> {
  const logger = fakeLogger();
  const controller = new Controller({
    loops: [
      {
        name: 'failing',
        intervalMs: 60_000,
        tick: () => {
          throw error;
        },
      },
    ],
    logger: logger as never,
  });
  controller.start();
  await new Promise(resolve => setImmediate(resolve));
  await controller.stop();
  expect(logger.error).toHaveBeenCalledWith('Control loop pass failed', expect.any(Object));
  return logger.error.mock.calls[0][1] as Record<string, unknown>;
}

describe('Controller failed pass reporting', () => {
  it.each([
    ['a server 500', new TrueForgeError({ statusCode: 500 })],
    ['a server 503', new TrueForgeError({ statusCode: 503 })],
    ['a connection refused error', Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' })],
    ['a pool connect timeout', new Error('timeout exceeded when trying to connect')],
  ])('logs %s without reporting it', async (_name, error) => {
    const fields = await failedPassFields(error);
    expect(fields).not.toHaveProperty('reportable_error');
  });

  it.each([
    ['a server 401', new TrueForgeError({ statusCode: 401 })],
    ['a call with no server response', new TrueForgeError({ message: 'Timeout' })],
    ['a controller error', new Error('boom')],
  ])('reports %s', async (_name, error) => {
    const fields = await failedPassFields(error);
    expect(fields).toHaveProperty('reportable_error');
  });
});
