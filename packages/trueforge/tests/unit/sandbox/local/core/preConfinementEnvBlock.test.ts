import { PRE_CONFINEMENT_ENV_BLOCK } from '../../../../../src/sandbox/local/core/hostRun';

describe('PRE_CONFINEMENT_ENV_BLOCK', () => {
  it.each([
    'LD_PRELOAD',
    'LD_LIBRARY_PATH',
    'DYLD_INSERT_LIBRARIES',
    'DYLD_LIBRARY_PATH',
    'BASH_ENV',
    'ENV',
    'SHELLOPTS',
    'PS4',
  ])('blocks %s', key => {
    expect(PRE_CONFINEMENT_ENV_BLOCK.test(key)).toBe(true);
  });

  it.each(['PATH', 'HOME', 'TFY_MCP_SOCK', 'HTTP_PROXY', 'BASH_ENV_EXTRA', 'PS40'])('allows %s', key => {
    expect(PRE_CONFINEMENT_ENV_BLOCK.test(key)).toBe(false);
  });
});
