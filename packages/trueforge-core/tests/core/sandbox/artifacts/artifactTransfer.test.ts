import { spawn, spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  ARTIFACT_TRANSFER_MAX_OUTPUT_BYTES,
  artifactDownloadRequestPath,
  artifactDownloadUrlsEnvVar,
  artifactPullDir,
  artifactPullStagingDir,
  artifactUploadRequestPath,
  buildArtifactDownloadRequest,
  buildArtifactRequestCommand,
  buildArtifactUploadRequestFile,
} from '../../../../src/core/sandbox/artifacts/artifactTransfer';
import type { ExecResult, SandboxExecParams, SandboxProvider } from '../../../../src/core/sandbox/provider/Provider';
import { ArtifactTransferError, Sandbox } from '../../../../src/core/sandbox/Sandbox';
import { sandboxScripts } from '../../../../src/core/sandbox/sandboxScripts.gen';
import { NOOP_AGENT_TRACING } from '../../../../src/core/tracing/NoopAgentTracing';
import { makeSilentLogger } from '../../harnessMocks';

const isWindows = process.platform === 'win32';
// Windows CI can't create file symlinks (needs admin/Developer Mode) and chmod 000 doesn't deny reads there;
// the script's checks still apply.
const itUnix = isWindows ? it.skip : it;
const PYTHON = isWindows ? 'python' : 'python3';

describe('artifact_transfer_v1.py', () => {
  let root: string;
  let scriptPath: string;
  let artifactsDir: string;

  beforeEach(() => {
    // Resolved, since the script rejects paths through symlinks such as macOS /var.
    root = realpathSync.native(mkdtempSync(join(tmpdir(), 'artifact-transfer-')));
    scriptPath = join(root, 'artifact_transfer_v1.py');
    artifactsDir = join(root, 'artifacts');
    mkdirSync(join(artifactsDir, 'uploads'), { recursive: true });
    writeFileSync(scriptPath, sandboxScripts.artifactTransfer);
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  function run(mode: string, arg: string): { status: number | null; output: Record<string, unknown> | undefined } {
    const result = spawnSync(PYTHON, [scriptPath, mode, arg], { encoding: 'utf-8' });
    return {
      status: result.status,
      output: result.stdout === '' ? undefined : (JSON.parse(result.stdout) as Record<string, unknown>),
    };
  }

  function makeReport(): string {
    const report = join(root, 'report');
    mkdirSync(join(report, 'img'), { recursive: true });
    writeFileSync(join(report, 'index.html'), 'hello');
    writeFileSync(join(report, 'img', 'chart.png'), 'png');
    return report;
  }

  it('metadata returns size and sha256 for every file under the dir', () => {
    const report = makeReport();
    const { status, output } = run('metadata', report);
    expect(status).toBe(0);
    expect(output).toEqual({
      success: true,
      exit_code: 0,
      error: null,
      base_path: report,
      files: [
        { relative_path: 'img/chart.png', size_bytes: 3, sha256_b64: expect.any(String) },
        {
          relative_path: 'index.html',
          size_bytes: 5,
          sha256_b64: 'LPJNul+wow4m6DsqxbninhsWHlwfp0JecwQzYpOLmCQ=',
        },
      ],
    });
  });

  function metadataPaths(report: string): string[] {
    const { status, output } = run('metadata', report);
    expect(status).toBe(0);
    expect(output).toMatchObject({ success: true, error: null });
    return (output?.['files'] as { relative_path: string }[]).map(f => f.relative_path);
  }

  function makeOutsideDir(): string {
    const outside = join(root, 'outside');
    mkdirSync(outside);
    writeFileSync(join(outside, 'secret.txt'), 'secret');
    return outside;
  }

  itUnix('metadata skips file symlinks', () => {
    const report = makeReport();
    symlinkSync(join(makeOutsideDir(), 'secret.txt'), join(report, 'secret.txt'));
    expect(metadataPaths(report)).toEqual(['img/chart.png', 'index.html']);
  });

  // 'junction' needs no privileges on Windows and is ignored elsewhere.
  it('metadata skips dir symlinks and junctions', () => {
    const report = makeReport();
    symlinkSync(makeOutsideDir(), join(report, 'outside'), 'junction');
    expect(metadataPaths(report)).toEqual(['img/chart.png', 'index.html']);
  });

  // Root can read a chmod 000 dir, so the walk would not fail.
  (process.getuid?.() === 0 ? it.skip : itUnix)('metadata fails on an unreadable subdir', () => {
    const report = makeReport();
    const locked = join(report, 'img');
    chmodSync(locked, 0o000);
    try {
      expect(run('metadata', report).output).toEqual({
        success: false,
        exit_code: 1,
        error: 'cannot read img: Permission denied',
        base_path: report,
        files: [],
      });
    } finally {
      chmodSync(locked, 0o700);
    }
  });

  it('metadata returns a single file relative to its parent dir', () => {
    const report = makeReport();
    const { status, output } = run('metadata', join(report, 'index.html'));
    expect(status).toBe(0);
    expect(output).toMatchObject({
      success: true,
      base_path: report,
      files: [{ relative_path: 'index.html', size_bytes: 5 }],
    });
  });

  it('metadata rejects a missing path', () => {
    const { output } = run('metadata', join(root, 'nope'));
    expect(output).toMatchObject({ success: false, exit_code: 1, error: expect.stringContaining('cannot read nope') });
  });

  it('upload deletes its request file and reports per-file status', () => {
    const report = makeReport();
    const requestPath = artifactUploadRequestPath({ artifactsDir, requestId: 'r1' });
    writeFileSync(
      requestPath,
      buildArtifactUploadRequestFile({
        base_path: report,
        files: [
          { relative_path: 'index.html', url: 'http://127.0.0.1:1/a', headers: { 'content-length': '5' } },
          { relative_path: 'missing.txt', url: 'http://127.0.0.1:1/b', headers: { 'Content-Length': '1' } },
          { relative_path: 'img/chart.png', url: 'http://127.0.0.1:1/c', headers: { 'content-length': '2' } },
        ],
      }),
    );
    const { status, output } = run('upload', requestPath);
    expect(status).toBe(1);
    expect(existsSync(requestPath)).toBe(false);
    expect(output).toEqual({
      success: false,
      exit_code: 1,
      files: [
        { path: 'index.html', status: null, error: expect.stringContaining('network:') },
        { path: 'missing.txt', status: null, error: expect.stringContaining('read_failed:') },
        { path: 'img/chart.png', status: null, error: 'read_failed: file changed since metadata' },
      ],
    });
  });

  it('upload sends a Content-Type guessed from the file name', async () => {
    const contentTypes = new Map<string | undefined, string | undefined>();
    const server = createHttpServer((req, res) => {
      contentTypes.set(req.url, req.headers['content-type']);
      req.resume();
      req.on('end', () => res.end());
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    const port = typeof address === 'object' && address !== null ? address.port : 0;
    const report = makeReport();
    writeFileSync(join(report, 'data.unknownext'), 'x');
    const requestPath = artifactUploadRequestPath({ artifactsDir, requestId: 'r1' });
    writeFileSync(
      requestPath,
      buildArtifactUploadRequestFile({
        base_path: report,
        files: [
          { relative_path: 'index.html', size_bytes: 5 },
          { relative_path: 'img/chart.png', size_bytes: 3 },
          { relative_path: 'data.unknownext', size_bytes: 1 },
        ].map(({ relative_path, size_bytes }) => ({
          relative_path,
          url: `http://127.0.0.1:${port}/${relative_path}`,
          headers: { 'content-length': String(size_bytes) },
        })),
      }),
    );
    try {
      const child = spawn(PYTHON, [scriptPath, 'upload', requestPath]);
      const status = await new Promise<number | null>(resolve => child.on('close', resolve));
      expect(status).toBe(0);
      expect(contentTypes).toEqual(
        new Map([
          ['/index.html', 'text/html'],
          ['/img/chart.png', 'image/png'],
          ['/data.unknownext', 'application/octet-stream'],
        ]),
      );
    } finally {
      server.close();
    }
  });

  it('upload removes request files older than the URL lifetime and keeps recent or unreadable ones', () => {
    const write = (name: string, content: string): string => {
      const path = join(artifactsDir, 'uploads', name);
      writeFileSync(path, content);
      return path;
    };
    const stale = write('stale.json', JSON.stringify({ created_at: new Date(Date.now() - 6 * 60_000).toISOString() }));
    const recent = write('recent.json', JSON.stringify({ created_at: new Date().toISOString() }));
    const partial = write('partial.json', '{"files": [');

    const requestPath = artifactUploadRequestPath({ artifactsDir, requestId: 'r1' });
    writeFileSync(requestPath, buildArtifactUploadRequestFile({ base_path: makeReport(), files: [] }));
    expect(run('upload', requestPath).status).toBe(2);
    expect(existsSync(stale)).toBe(false);
    expect(existsSync(recent)).toBe(true);
    expect(existsSync(partial)).toBe(true);
  });

  it('exits 2 on a malformed request', () => {
    expect(run('metadata', 'relative/dir').status).toBe(2);
  });

  it('upload exits 2 on an empty file list', () => {
    const requestPath = artifactUploadRequestPath({ artifactsDir, requestId: 'r1' });
    writeFileSync(requestPath, buildArtifactUploadRequestFile({ base_path: makeReport(), files: [] }));
    expect(run('upload', requestPath)).toEqual({ status: 2, output: undefined });
  });

  const pullDir = () => artifactPullDir({ artifactsDir, artifactId: 'art-1' });
  const stagingDir = () => artifactPullStagingDir({ artifactsDir, artifactId: 'art-1', requestId: 'r1' });

  function writeDownloadRequest(files: { relative_path: string; url: string }[]): {
    requestPath: string;
    env: Record<string, string>;
  } {
    const requestPath = artifactDownloadRequestPath({ artifactsDir, requestId: 'r1' });
    mkdirSync(join(artifactsDir, 'downloads'), { recursive: true });
    const { content, env } = buildArtifactDownloadRequest({
      requestId: 'r1',
      basePath: pullDir(),
      stagingPath: stagingDir(),
      request: { files },
    });
    writeFileSync(requestPath, content);
    return { requestPath, env };
  }

  async function download(params: {
    files: { relative_path: string; url: string }[];
    env?: (env: Record<string, string>) => Record<string, string>;
  }): Promise<{ status: number | null; output: Record<string, unknown> | undefined; requestPath: string }> {
    const { requestPath, env } = writeDownloadRequest(params.files);
    const child = spawn(PYTHON, [scriptPath, 'download', requestPath, artifactDownloadUrlsEnvVar('r1')], {
      env: { ...process.env, ...(params.env ?? (e => e))(env) },
    });
    let stdout = '';
    child.stdout.on('data', (chunk: Buffer) => (stdout += chunk.toString()));
    const status = await new Promise<number | null>(resolve => child.on('close', resolve));
    return {
      status,
      output: stdout === '' ? undefined : (JSON.parse(stdout) as Record<string, unknown>),
      requestPath,
    };
  }

  async function withFileServer<T>(fn: (baseUrl: string) => Promise<T>): Promise<T> {
    const server = createHttpServer((req, res) => {
      if (req.url === '/missing') {
        res.statusCode = 404;
        res.end('<Error><Code>NoSuchKey</Code></Error>');
        return;
      }
      res.end(`body of ${req.url ?? ''}`);
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    const port = typeof address === 'object' && address !== null ? address.port : 0;
    try {
      return await fn(`http://127.0.0.1:${port}`);
    } finally {
      server.close();
    }
  }

  function writePreviousPull(): void {
    mkdirSync(pullDir(), { recursive: true });
    writeFileSync(join(pullDir(), 'old.txt'), 'old');
  }

  it('download replaces the previous pull with every file and deletes its request file', async () => {
    writePreviousPull();
    const { status, output, requestPath } = await withFileServer(url =>
      download({
        files: [
          { relative_path: 'index.html', url: `${url}/a` },
          { relative_path: 'img/chart.png', url: `${url}/b` },
        ],
      }),
    );
    expect(status).toBe(0);
    expect(existsSync(requestPath)).toBe(false);
    expect(output).toEqual({
      success: true,
      exit_code: 0,
      base_path: pullDir(),
      files: [
        { path: 'index.html', status: 200, error: null },
        { path: 'img/chart.png', status: 200, error: null },
      ],
    });
    expect(readdirSync(pullDir()).sort()).toEqual(['img', 'index.html']);
    expect(readFileSync(join(pullDir(), 'index.html'), 'utf-8')).toBe('body of /a');
    expect(readFileSync(join(pullDir(), 'img', 'chart.png'), 'utf-8')).toBe('body of /b');
    expect(readdirSync(dirname(stagingDir()))).toEqual([]);
  });

  it('download removes staging entries older than the URL lifetime and keeps recent ones', async () => {
    const stale = join(dirname(stagingDir()), 'art-1.old-request');
    const recent = join(dirname(stagingDir()), 'art-1.live-request');
    mkdirSync(stale, { recursive: true });
    mkdirSync(recent);
    const sixMinutesAgo = new Date(Date.now() - 6 * 60_000);
    utimesSync(stale, sixMinutesAgo, sixMinutesAgo);
    const { status } = await withFileServer(url => download({ files: [{ relative_path: 'a.txt', url: `${url}/a` }] }));
    expect(status).toBe(0);
    expect(existsSync(stale)).toBe(false);
    expect(existsSync(recent)).toBe(true);
  });

  it('download reports HTTP errors and paths escaping base_path per file, keeping the previous pull', async () => {
    writePreviousPull();
    const { status, output } = await withFileServer(url =>
      download({
        files: [
          { relative_path: 'gone.txt', url: `${url}/missing` },
          { relative_path: '../escape.txt', url: `${url}/a` },
        ],
      }),
    );
    expect(status).toBe(1);
    expect(output).toMatchObject({
      success: false,
      files: [
        { path: 'gone.txt', status: 404, error: 'NoSuchKey' },
        { path: '../escape.txt', status: null, error: 'invalid_path' },
      ],
    });
    expect(readdirSync(pullDir())).toEqual(['old.txt']);
    expect(existsSync(join(dirname(stagingDir()), 'escape.txt'))).toBe(false);
  });

  it('download exits 2 when the URLs env var is missing', async () => {
    const { status, output } = await download({
      files: [{ relative_path: 'index.html', url: 'http://127.0.0.1:1/a' }],
      env: () => ({}),
    });
    expect(status).toBe(2);
    expect(output).toBeUndefined();
  });

  // The cleanup lives in the POSIX shell wrapper the sandbox runs.
  itUnix('a timed-out download leaves no staging dir and keeps the previous pull once the wrapper exits', async () => {
    writeFileSync(
      scriptPath,
      sandboxScripts.artifactTransfer.replace('DOWNLOAD_TIMEOUT_SECONDS = 240', 'DOWNLOAD_TIMEOUT_SECONDS = 1'),
    );
    // Sends part of the body, then stalls past the script's deadline.
    const server = createHttpServer((_req, res) => {
      res.writeHead(200, { 'Content-Length': '10' });
      res.write('part');
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    const port = typeof address === 'object' && address !== null ? address.port : 0;
    writePreviousPull();
    const { requestPath, env } = writeDownloadRequest([
      { relative_path: 'index.html', url: `http://127.0.0.1:${String(port)}/a` },
    ]);
    const command = buildArtifactRequestCommand({
      scriptPath,
      mode: 'download',
      requestPath,
      urlsEnvVar: artifactDownloadUrlsEnvVar('r1'),
      stagingPath: stagingDir(),
    });
    try {
      const child = spawn('sh', ['-c', command], { env: { ...process.env, ...env } });
      let stdout = '';
      child.stdout.on('data', (chunk: Buffer) => (stdout += chunk.toString()));
      const status = await new Promise<number | null>(resolve => child.on('close', resolve));
      expect(status).toBe(1);
      expect(JSON.parse(stdout)).toMatchObject({ success: false, files: [{ path: 'index.html', error: 'timeout' }] });
      expect(existsSync(stagingDir())).toBe(false);
      expect(readdirSync(pullDir())).toEqual(['old.txt']);
    } finally {
      server.closeAllConnections();
      server.close();
    }
  });
});

describe('Sandbox artifact transfer', () => {
  const ARTIFACTS_DIR = '/prov/artifacts';
  const SCRIPT = '/prov/artifact_transfer_v1.py';
  const METADATA_OUTPUT = { success: true, exit_code: 0, error: null, base_path: '/home/trueforge/report', files: [] };
  const UPLOAD_OUTPUT = { success: true, exit_code: 0, files: [] };
  const DOWNLOAD_OUTPUT = { success: true, exit_code: 0, base_path: 'ignored', files: [] };

  function makeSandbox(metadataResult: string | ExecResult = JSON.stringify(METADATA_OUTPUT)): {
    sandbox: Sandbox;
    execs: SandboxExecParams[];
    uploads: string[];
    uploadedContent: Map<string, Buffer>;
  } {
    const execs: SandboxExecParams[] = [];
    const uploads: string[] = [];
    const uploadedContent = new Map<string, Buffer>();
    const unsupported = () => Promise.reject(new Error('unsupported'));
    const provider: SandboxProvider = {
      type: 'test',
      envSupported: false,
      defaultExecTimeoutSeconds: 60,
      createSandbox: () => Promise.resolve({ sandboxId: 'raw-1' }),
      createSecret: unsupported,
      updateSecret: unsupported,
      deleteSecret: unsupported,
      exec: (params): Promise<ExecResult> => {
        execs.push(params);
        const result = params.command.includes(' metadata ')
          ? metadataResult
          : params.command.includes(' upload ')
            ? JSON.stringify(UPLOAD_OUTPUT)
            : params.command.includes(' download ')
              ? JSON.stringify(DOWNLOAD_OUTPUT)
              : '';
        return Promise.resolve(
          typeof result === 'string' ? { success: true, response: { exitCode: 0, result } } : result,
        );
      },
      getAdditionalInstructions: () => undefined,
      getToolResultDumpDir: () => '/prov/tool-results',
      getGitCredentialsPath: () => '/prov/.git-credentials',
      getFileUploadsDir: () => '/prov/uploads',
      getSkillsDir: () => '/prov/skills',
      getSkillDownloaderPath: () => '/prov/skill_downloader.py',
      getArtifactTransferPath: () => SCRIPT,
      getArtifactsDir: () => ARTIFACTS_DIR,
      downloadFile: jest.fn(),
      uploadFile: params => {
        uploads.push(params.remotePath);
        uploadedContent.set(params.remotePath, params.content);
        return Promise.resolve();
      },
      createCodeModeTransport: jest.fn(),
    };
    const sandbox = new Sandbox({
      provider,
      codeModeApprovalsEnabled: false,
      codeModeApprovalTimeoutMs: 60_000,
      mcpRequestTimeoutMs: 60_000,
      mcpConnectTimeoutMs: 5_000,
      logger: makeSilentLogger(),
      tracing: NOOP_AGENT_TRACING,
    });
    return { sandbox, execs, uploads, uploadedContent };
  }

  it('metadata runs the script uploaded at init on the dir in one exec', async () => {
    const { sandbox, execs, uploads } = makeSandbox();
    const run = await sandbox.gatherArtifactDirMetadata("/home/trueforge/it's");

    expect(run.result).toEqual(METADATA_OUTPUT);
    expect(run.sandboxCreated).toBe(true);
    expect(uploads).toEqual([SCRIPT]);
    const command = execs.at(-1)?.command;
    expect(command).toContain(`umask 077 && mkdir -p '${ARTIFACTS_DIR}/uploads'`);
    expect(command).toContain(`python3 '${SCRIPT}' metadata '/home/trueforge/it'\\''s'`);
    expect(execs.at(-1)?.timeoutSeconds).toBe(120);
  });

  it('rejects output over the cap before parsing it', async () => {
    const parse = jest.spyOn(JSON, 'parse');
    const oversized = 'x'.repeat(ARTIFACT_TRANSFER_MAX_OUTPUT_BYTES + 1);
    const { sandbox } = makeSandbox(oversized);

    await expect(sandbox.gatherArtifactDirMetadata('/home/trueforge/report')).rejects.toThrow(
      `artifact transfer output exceeds ${String(ARTIFACT_TRANSFER_MAX_OUTPUT_BYTES)} bytes`,
    );
    expect(parse).not.toHaveBeenCalledWith(oversized);
    parse.mockRestore();
  });

  it('carries the newly created sandbox on a failure after the sandbox is ready', async () => {
    const { sandbox } = makeSandbox({ success: false, error: 'connection reset' });

    const error: unknown = await sandbox.gatherArtifactDirMetadata('/home/trueforge/report').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ArtifactTransferError);
    expect(error).toMatchObject({
      message: 'connection reset',
      sandboxInfo: { sandbox_id: 'v1:test:raw-1' },
      sandboxCreated: true,
    });
  });

  it('upload copies the request, then runs and deletes the request in one exec', async () => {
    const { sandbox, execs, uploads } = makeSandbox();
    const run = await sandbox.uploadArtifactFiles({
      requestId: 'p1',
      request: { base_path: '/home/trueforge/report', files: [] },
    });

    const requestPath = `${ARTIFACTS_DIR}/uploads/uploadFile_p1.json`;
    expect(run.result).toEqual(UPLOAD_OUTPUT);
    expect(uploads).toEqual([SCRIPT, requestPath]);
    const last = execs.at(-1);
    expect(last?.command).toBe(`python3 '${SCRIPT}' upload '${requestPath}'; rc=$?; rm -f '${requestPath}'; exit $rc`);
    expect(last?.timeoutSeconds).toBe(300);
  });

  it('uploads the script once at init, not on every transfer', async () => {
    const { sandbox, uploads } = makeSandbox();
    await sandbox.gatherArtifactDirMetadata('/home/trueforge/report');
    await sandbox.uploadArtifactFiles({ requestId: 'p1', request: { base_path: '/home/trueforge/report', files: [] } });

    expect(uploads).toEqual([SCRIPT, `${ARTIFACTS_DIR}/uploads/uploadFile_p1.json`]);
  });

  it('download copies a URL-free request into the downloads dir, passing the URLs only in the exec env', async () => {
    const { sandbox, execs, uploads, uploadedContent } = makeSandbox();
    const run = await sandbox.downloadArtifactFiles({
      requestId: 'p1',
      artifactId: 'art-1',
      request: { files: [{ relative_path: 'index.html', url: 'https://s3.test/secret' }] },
    });

    const requestPath = `${ARTIFACTS_DIR}/downloads/downloadFile_p1.json`;
    expect(run.result).toEqual(DOWNLOAD_OUTPUT);
    expect(uploads).toEqual([SCRIPT, requestPath]);
    const last = execs.at(-1);
    expect(last?.command).toBe(
      `python3 '${SCRIPT}' download '${requestPath}' 'TFG_ARTIFACTS_URLS_p1'; rc=$?; rm -f '${requestPath}'; unset 'TFG_ARTIFACTS_URLS_p1'; [ $rc -eq 0 ] || rm -rf '${ARTIFACTS_DIR}/downloads/.staging/art-1.p1'; exit $rc`,
    );
    expect(last?.timeoutSeconds).toBe(300);
    expect(last?.env).toEqual({ TFG_ARTIFACTS_URLS_p1: JSON.stringify({ '0': 'https://s3.test/secret' }) });
    expect(JSON.parse(uploadedContent.get(requestPath)?.toString('utf-8') ?? '')).toEqual({
      base_path: `${ARTIFACTS_DIR}/downloads/art-1`,
      staging_path: `${ARTIFACTS_DIR}/downloads/.staging/art-1.p1`,
      files: [{ relative_path: 'index.html', env_var_index: 0 }],
    });
  });
});
