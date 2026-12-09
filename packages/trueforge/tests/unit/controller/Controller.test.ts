import winston from 'winston';
import { Controller } from '../../../src/controller/Controller';

async function errorLogOfFailedPass(failure: Error) {
  const logger = winston.createLogger({ silent: true });
  const error = jest.spyOn(logger, 'error');
  const controller = new Controller({
    loops: [{ name: 'failing', intervalMs: 60_000, tick: () => Promise.reject(failure) }],
    logger,
  });
  controller.start();
  await new Promise(resolve => setImmediate(resolve));
  await controller.stop();
  expect(error).toHaveBeenCalledTimes(1);
  return error;
}

describe('Controller', () => {
  it('reports a failed pass', async () => {
    const failure = new Error('boom');

    expect(await errorLogOfFailedPass(failure)).toHaveBeenCalledWith('Control loop pass failed', {
      loop: 'failing',
      error: failure,
      reportable_error: { error: failure, extra: { loop: 'failing' } },
    });
  });

  it('logs but does not report a connection failure', async () => {
    const failure = Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:5432'), { code: 'ECONNREFUSED' });

    expect(await errorLogOfFailedPass(failure)).toHaveBeenCalledWith('Control loop pass failed', {
      loop: 'failing',
      error: failure,
    });
  });
});
