import { scrubHostShellStartupEnv } from '../../../../../src/sandbox/local/core/hostRun';

describe('scrubHostShellStartupEnv', () => {
  it('drops env vars the host wrap shell interprets at startup', () => {
    expect(
      scrubHostShellStartupEnv({
        BASH_ENV: '/sandbox/pwn.sh',
        ENV: '/sandbox/pwn.sh',
        SHELLOPTS: 'xtrace',
        BASHOPTS: 'extdebug',
        'BASH_FUNC_foo%%': '() { :; }',
        FOO: 'bar',
        PYTHONPATH: '/sandbox/lib',
      }),
    ).toEqual({ FOO: 'bar', PYTHONPATH: '/sandbox/lib' });
  });

  it('keeps env vars that merely resemble blocked names', () => {
    const env = { MY_BASH_ENV: '1', BASH_VERSION_HINT: '5' };
    expect(scrubHostShellStartupEnv(env)).toEqual(env);
  });
});
