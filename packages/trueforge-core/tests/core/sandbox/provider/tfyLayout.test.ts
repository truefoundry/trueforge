import { absolutizeRelativeExecEnv } from '../../../../src/core/sandbox/provider/execEnv';
import { TFYSandboxProvider, withMcpClientOnPath } from '../../../../src/core/sandbox/provider/TFYSandboxProvider';
import { makeSilentLogger } from '../../harnessMocks';

describe('TFYSandboxProvider layout', () => {
  it('keeps exec writes cwd-relative (no extra FS jail)', () => {
    const provider = new TFYSandboxProvider({
      serverUrl: 'http://sandbox.example',
      natsBridgeUrl: 'ws://nats.example',
      apiKey: 'sandbox-token',
      tenantName: 'acme',
      fileMaxBytesForDownload: 1024,
      logger: makeSilentLogger(),
    });
    const sandboxId = 'acme.00000000-0000-0000-0000-000000000001';
    const layout = [
      provider.getToolResultDumpDir(),
      provider.getGitCredentialsPath(),
      provider.getFileUploadsDir(),
      provider.getSkillsDir(),
      provider.getSkillDownloaderPath(),
      provider.getArtifactTransferPath(),
      provider.getArtifactsDir(),
    ];
    for (const path of layout) {
      expect(path.startsWith('/')).toBe(false);
    }
    const install = provider.createCodeModeTransport().getClientInstall({ sandboxId });
    expect(install.remotePath.startsWith('/')).toBe(false);
    expect(install.pathBinSymlink).toBeUndefined();
    const instructions = provider.getAdditionalInstructions();
    expect(instructions).toContain(
      "The Agent's first sandbox command should be `pwd` to discover the working directory.",
    );
    expect(instructions).toContain('uploads, skills, tool-results, and artifacts live in that working directory');
    expect(instructions).toContain('artifacts is reserved for the platform');
    expect(instructions).not.toContain('/data/sandboxes');
  });

  it('absolutizes GIT_CONFIG store --file and PATH for git/mcp-client after cd', () => {
    const env = absolutizeRelativeExecEnv({
      root: '/discovered/root',
      env: {
        GIT_CONFIG_VALUE_0: 'store --file .git-credentials',
        PATH: 'mcp-client/bin:/usr/bin',
        PYTHONPATH: 'mcp-client',
        TFY_SKILLS_DIR: 'skills',
        TFY_NATS_URL: 'ws://localhost',
      },
    });
    expect(env['GIT_CONFIG_VALUE_0']).toBe('store --file /discovered/root/.git-credentials');
    expect(env['PATH']).toBe('/discovered/root/mcp-client/bin:/usr/bin');
    expect(env['PYTHONPATH']).toBe('/discovered/root/mcp-client');
    expect(env['TFY_SKILLS_DIR']).toBe('/discovered/root/skills');
    expect(env['TFY_NATS_URL']).toBe('ws://localhost');
  });

  it('puts mcp-client/bin first on PATH without duplicating it', () => {
    expect(withMcpClientOnPath('')).toBe('mcp-client/bin');
    expect(withMcpClientOnPath('/usr/bin:/bin')).toBe('mcp-client/bin:/usr/bin:/bin');
    expect(withMcpClientOnPath('mcp-client/bin:/usr/bin')).toBe('mcp-client/bin:/usr/bin');
  });
});
