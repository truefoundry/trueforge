import { context } from '@opentelemetry/api';
import { suppressTracing } from '@opentelemetry/core';
import dedent from 'dedent';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path/posix';
import type { Logger } from 'winston';
import { elapsedSeconds, getOperationMetrics } from '../../observability/operationMetrics';
import { describeUnknownError, extractErrorLogFields } from '../../util/errorLogFields';
import type { CodeModeTransport } from '../codeMode/CodeModeTransport';
import { CodeModeNatsTransport } from '../codeMode/nats/CodeModeNatsTransport';
import { DEFAULT_SANDBOX_NATS_WS_PORT } from '../constants';
import {
  SandboxFileNotFoundError,
  SandboxFileTooLargeError,
  SandboxPathIsDirectoryError,
  validateSandboxOwnedByTenant,
} from '../SandboxErrors';
import { absolutizeRelativeExecEnv } from './execEnv';
import { type ExecResult, type SandboxExecParams, type SandboxProvider } from './Provider';

// Must outlive a Code Mode approval window, so a script waiting on a person is still alive to
// run the call once they answer.
const DEFAULT_TIMEOUT_SECONDS = 120;
// Buffer for network latency + response processing on top of the server-side timeout.
const CLIENT_TIMEOUT_BUFFER_SECONDS = 5;

// TFY sandbox file upload/download timeout (same as Daytona SDK uploadFile default timeout).
const FILE_TRANSFER_TIMEOUT_MS = 30 * 60 * 1000;

const TFY_MCP_CLIENT_BIN = 'mcp-client/bin';

/** Put the layout CLI first on PATH (cwd-relative; {@link absolutizeRelativeExecEnv} makes it absolute). */
export function withMcpClientOnPath(path: string): string {
  const rest = path.split(':').filter(part => part.length > 0 && part !== TFY_MCP_CLIENT_BIN);
  return rest.length === 0 ? TFY_MCP_CLIENT_BIN : `${TFY_MCP_CLIENT_BIN}:${rest.join(':')}`;
}

function parsePwdAndPath(text: string): { root: string; inheritedPath: string } | undefined {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const root = lines[0];
  if (!root?.startsWith('/')) {
    return undefined;
  }
  return { root, inheritedPath: lines[1] ?? '' };
}

// The server stops a command at its timeout and replies before the client abort timer, so a failed
// reply that took the whole limit is a server-enforced timeout; the reply shape is not relied on.
function recordTimeoutIfLimitReached({
  failed,
  startedMs,
  timeoutSeconds,
}: {
  failed: boolean;
  startedMs: number;
  timeoutSeconds: number;
}): void {
  if (failed && elapsedSeconds(startedMs) >= timeoutSeconds) {
    getOperationMetrics()?.recordSandboxInterruption({ reason: 'exec_timeout' });
  }
}

export interface TFYSandboxProviderOptions {
  serverUrl: string;
  natsBridgeUrl: string;
  apiKey: string;
  tenantName: string;
  fileMaxBytesForDownload: number;
  defaultExecTimeoutMs?: number | undefined;
  logger: Logger;
}

export class TFYSandboxProvider implements SandboxProvider {
  readonly type = 'truefoundry';
  readonly envSupported = false;
  private readonly serverUrl: string;
  private readonly natsBridgeUrl: string;
  private readonly apiKey: string;
  private readonly tenantName: string;
  private readonly fileMaxBytesForDownload: number;
  readonly defaultExecTimeoutSeconds: number;
  private readonly logger: Logger;
  /** Discovered via `pwd` + `$PATH` — never a hardcoded host layout. */
  private readonly sandboxLayouts = new Map<string, { root: string; inheritedPath: string }>();

  constructor(options: TFYSandboxProviderOptions) {
    this.serverUrl = options.serverUrl.replace(/\/+$/, '');
    this.natsBridgeUrl = options.natsBridgeUrl;
    this.apiKey = options.apiKey;
    this.tenantName = options.tenantName;
    this.fileMaxBytesForDownload = options.fileMaxBytesForDownload;
    this.defaultExecTimeoutSeconds = Math.ceil((options.defaultExecTimeoutMs ?? DEFAULT_TIMEOUT_SECONDS * 1000) / 1000);
    this.logger = options.logger.child({ module: 'TFYSandboxProvider' });
  }

  validateAccess(): Promise<void> {
    return Promise.resolve();
  }

  createSandbox(): Promise<{ sandboxId: string }> {
    const sandboxId = `${this.tenantName}.${randomUUID()}`;
    this.logger.debug(`Sandbox created: id=${sandboxId}`);
    return Promise.resolve({ sandboxId });
  }

  createSecret(): Promise<{ id: string; name: string }> {
    return Promise.reject(new Error('TrueFoundry sandbox provider does not support org secrets'));
  }

  updateSecret(): Promise<void> {
    return Promise.reject(new Error('TrueFoundry sandbox provider does not support org secrets'));
  }

  deleteSecret(): Promise<void> {
    return Promise.reject(new Error('TrueFoundry sandbox provider does not support org secrets'));
  }

  /**
   * No extra FS jail: exec cwd is the logical sandbox root. Layout getters are cwd-relative
   * so writes cannot escape it. `GIT_CONFIG` / PATH / PYTHONPATH must still be absolute so
   * git and `mcp-client` work after `cd` — resolved from `pwd` / `$PATH`, not a hardcoded prefix.
   */
  async exec(params: SandboxExecParams): Promise<ExecResult> {
    validateSandboxOwnedByTenant({ sandboxId: params.sandboxId, tenantName: this.tenantName });
    const { root, inheritedPath } = await this.sandboxLayout(params.sandboxId);
    const incoming = params.env ?? {};
    const env = absolutizeRelativeExecEnv({
      root,
      env: { ...incoming, PATH: withMcpClientOnPath(incoming['PATH'] ?? inheritedPath) },
    });
    return this.postExec({ ...params, env });
  }

  private async sandboxLayout(sandboxId: string): Promise<{ root: string; inheritedPath: string }> {
    const cached = this.sandboxLayouts.get(sandboxId);
    if (cached !== undefined) {
      return cached;
    }
    const result = await this.postExec({
      sandboxId,
      command: 'printf \'%s\\n%s\\n\' "$(pwd)" "$PATH"',
    });
    if (!result.success) {
      throw new Error(`Failed to resolve sandbox working directory: ${result.error}`);
    }
    const parsed = parsePwdAndPath(result.response.result);
    if (parsed === undefined) {
      throw new Error(`sandbox pwd did not return an absolute path: ${result.response.result}`);
    }
    this.sandboxLayouts.set(sandboxId, parsed);
    return parsed;
  }

  private async postExec(params: SandboxExecParams): Promise<ExecResult> {
    return context.with(suppressTracing(context.active()), async (): Promise<ExecResult> => {
      // Honor the per-call timeout (e.g. the longer skill-download timeout) for both the server-side
      // request timeout and the client abort timer; fall back to the provider default otherwise.
      const timeoutSeconds = params.timeoutSeconds ?? this.defaultExecTimeoutSeconds;
      const body = {
        sandbox_id: params.sandboxId,
        command: params.command,
        cwd: params.cwd,
        env: params.env,
        timeout: timeoutSeconds,
      };

      const execUrl = `${this.serverUrl}/exec`;
      const controller = new AbortController();
      const clientTimeoutMs = (timeoutSeconds + CLIENT_TIMEOUT_BUFFER_SECONDS) * 1000;
      const timer = setTimeout(() => {
        controller.abort();
      }, clientTimeoutMs);
      const startedMs = performance.now();

      try {
        const response = await fetch(execUrl, {
          method: 'POST',
          headers: this.authHeaders('application/json'),
          body: JSON.stringify(body),
          signal: controller.signal,
        });

        if (!response.ok) {
          recordTimeoutIfLimitReached({ failed: true, startedMs, timeoutSeconds });
          const text = await response.text();
          this.logger.error(`Sandbox server returned ${String(response.status)}: ${text}`, {
            url: execUrl,
            ...(response.status >= 500
              ? {
                  reportable_error: {
                    error: new Error(`Sandbox server returned ${String(response.status)}`),
                    extra: { status: response.status },
                  },
                }
              : {}),
          });
          return {
            success: false,
            error: `Sandbox server returned ${String(response.status)} from ${execUrl}: ${text}`,
          };
        }

        const result = (await response.json()) as ExecResult;
        recordTimeoutIfLimitReached({
          failed: !result.success || result.response.exitCode !== 0,
          startedMs,
          timeoutSeconds,
        });
        return result;
      } catch (e: unknown) {
        if (e instanceof Error && e.name === 'AbortError') {
          getOperationMetrics()?.recordSandboxInterruption({ reason: 'exec_timeout' });
          this.logger.error(`Sandbox exec timed out after ${String(timeoutSeconds)}s`, {
            url: execUrl,
            ...extractErrorLogFields(e),
            reportable_error: { error: e },
          });
          return {
            success: false,
            error: `Sandbox exec to ${execUrl} timed out after ${String(timeoutSeconds)}s`,
          };
        }
        this.logger.error('Sandbox exec failed', {
          url: execUrl,
          ...extractErrorLogFields(e),
          reportable_error: { error: e },
        });
        return {
          success: false,
          error: `Sandbox exec to ${execUrl} failed: ${describeUnknownError(e)}`,
        };
      } finally {
        clearTimeout(timer);
      }
    });
  }

  async downloadFile(params: { sandboxId: string; path: string }): Promise<Buffer> {
    validateSandboxOwnedByTenant({ sandboxId: params.sandboxId, tenantName: this.tenantName });

    return context.with(suppressTracing(context.active()), async () => {
      const query = new URLSearchParams({ sandbox_id: params.sandboxId, path: params.path });
      const downloadUrl = `${this.serverUrl}/files/download?${query.toString()}`;
      let response: Response;
      try {
        response = await fetch(downloadUrl, {
          method: 'GET',
          headers: { Authorization: `Bearer ${this.apiKey}` },
          signal: AbortSignal.timeout(FILE_TRANSFER_TIMEOUT_MS),
        });
      } catch (e: unknown) {
        throw new Error(`File download from ${downloadUrl} failed: ${describeUnknownError(e)}`, { cause: e });
      }

      if (!response.ok) {
        const error = await downloadErrorMessage(response);
        if (response.status === 404) {
          throw new SandboxFileNotFoundError(params.path);
        }
        if (response.status === 400 && error.includes('must be a file')) {
          throw new SandboxPathIsDirectoryError(params.path);
        }
        throw new Error(
          `File download from sandbox failed: Sandbox server returned ${String(response.status)} from ${downloadUrl}: ${error}`,
        );
      }

      const declaredSize = contentLength(response);
      if (declaredSize !== undefined && declaredSize > this.fileMaxBytesForDownload) {
        await response.body?.cancel();
        throw new SandboxFileTooLargeError(params.path, declaredSize, this.fileMaxBytesForDownload);
      }

      const content = Buffer.from(await response.arrayBuffer());
      if (content.byteLength > this.fileMaxBytesForDownload) {
        throw new SandboxFileTooLargeError(params.path, content.byteLength, this.fileMaxBytesForDownload);
      }
      return content;
    });
  }

  async uploadFile(params: { sandboxId: string; remotePath: string; content: Buffer }): Promise<void> {
    validateSandboxOwnedByTenant({ sandboxId: params.sandboxId, tenantName: this.tenantName });

    return context.with(suppressTracing(context.active()), async () => {
      const query = new URLSearchParams({ sandbox_id: params.sandboxId, path: params.remotePath });
      const uploadUrl = `${this.serverUrl}/files/upload?${query.toString()}`;
      const bytes = params.content.byteLength;
      this.logger.info('Uploading file to sandbox', {
        sandboxId: params.sandboxId,
        remotePath: params.remotePath,
        bytes,
      });
      let response: Response;
      try {
        response = await fetch(uploadUrl, {
          method: 'POST',
          headers: this.authHeaders('application/octet-stream'),
          body: params.content,
          signal: AbortSignal.timeout(FILE_TRANSFER_TIMEOUT_MS),
        });
      } catch (e: unknown) {
        throw new Error(`File upload to ${uploadUrl} failed: ${describeUnknownError(e)}`, { cause: e });
      }
      if (!response.ok) {
        throw new Error(
          `File upload to sandbox failed: Sandbox server returned ${String(response.status)} from ${uploadUrl}: ${await response.text()}`,
        );
      }

      const result = (await response.json()) as { success: true } | { success: false; error: string };
      if (!result.success) {
        throw new Error(`File upload to sandbox failed: ${result.error}`);
      }
      this.logger.info('Uploaded file to sandbox', {
        sandboxId: params.sandboxId,
        remotePath: params.remotePath,
        bytes,
      });
    });
  }

  private authHeaders(contentType: string): Record<string, string> {
    return {
      'Content-Type': contentType,
      Authorization: `Bearer ${this.apiKey}`,
    };
  }

  // The TFY sandbox exposes a static, cluster-internal NATS WebSocket URL (no signed URLs).
  createCodeModeTransport(): CodeModeTransport {
    return new CodeModeNatsTransport({
      resolveHostUrl: () => Promise.resolve(this.natsBridgeUrl),
      sandboxClientNatsUrl: `ws://localhost:${String(DEFAULT_SANDBOX_NATS_WS_PORT)}`,
      headers: { Authorization: `Bearer ${this.apiKey}` },
      logger: this.logger,
      mcpClientInstall: { remotePath: join('mcp-client', 'mcp_client.py') },
    });
  }

  getAdditionalInstructions(): string {
    return dedent`
    SANDBOX RULES:
    - The Agent's first sandbox command should be \`pwd\` to discover the working directory.
    - uploads, skills, tool-results, and artifacts live in that working directory (not /tmp or /opt).
    - artifacts is reserved for the platform; the Agent must NOT put its own files there.
    - ALL file creation and writes MUST stay within that working directory.
    - The Agent must NOT write to /tmp/, ~/, or any absolute path outside the working directory.
  `;
  }

  // Cwd-relative (no FS jail). exec() pwd-joins GIT_CONFIG / PATH / PYTHONPATH.
  //   uploads, skills, tool-results, artifacts, skill_downloader.py, artifact_transfer_v1.py, .git-credentials
  //   mcp-client/mcp_client.py  (no /usr/local/bin symlink)
  getToolResultDumpDir(): string {
    return 'tool-results';
  }

  getGitCredentialsPath(): string {
    return '.git-credentials';
  }

  getFileUploadsDir(): string {
    return 'uploads';
  }

  getSkillsDir(): string {
    return 'skills';
  }

  getSkillDownloaderPath(): string {
    return 'skill_downloader.py';
  }

  getArtifactTransferPath(): string {
    return 'artifact_transfer_v1.py';
  }

  getArtifactsDir(): string {
    return 'artifacts';
  }
}

function contentLength(response: Response): number | undefined {
  const raw = response.headers.get('content-length');
  if (raw === null || raw === '') {
    return undefined;
  }
  const size = Number(raw);
  return Number.isFinite(size) && size >= 0 ? size : undefined;
}

async function downloadErrorMessage(response: Response): Promise<string> {
  const text = await response.text();
  try {
    const parsed: unknown = JSON.parse(text);
    if (
      parsed !== null &&
      typeof parsed === 'object' &&
      'error' in parsed &&
      typeof parsed.error === 'string' &&
      parsed.error.length > 0
    ) {
      return parsed.error;
    }
  } catch {
    // Non-JSON error bodies are returned as-is.
  }
  return text;
}
