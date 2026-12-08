import { context } from '@opentelemetry/api';
import { suppressTracing } from '@opentelemetry/core';
import {
  ALL_TRAFFIC,
  AuthenticationError,
  CommandExitError,
  FileNotFoundError,
  FileType,
  InvalidArgumentError,
  ReadyCmd,
  SandboxNotFoundError,
  Secret,
  SecretError,
  SecretNotFoundError,
  TemplateNotFoundError,
  type E2B,
  type Sandbox as E2BSandbox,
  type SandboxNetworkOpts,
  type SandboxNetworkRule,
  type TemplateBuildStatus,
} from 'e2b';
import { dirname, join } from 'node:path/posix';
import type { Logger } from 'winston';
import { observeE2bSandboxOperation } from '../../observability/operationMetrics';
import { extractErrorLogFields } from '../../util/errorLogFields';
import type { CodeModeTransport } from '../codeMode/CodeModeTransport';
import { CodeModeNatsTransport, type CodeModeHostConnection } from '../codeMode/nats/CodeModeNatsTransport';
import { DEFAULT_SANDBOX_NATS_WS_PORT } from '../constants';
import {
  SandboxCapacityError,
  SandboxError,
  SandboxFileNotFoundError,
  SandboxFileTooLargeError,
  SandboxNotAvailableError,
  SandboxPathIsDirectoryError,
  SandboxSecretsUnavailableError,
  validateSandboxTenantMetadata,
} from '../SandboxErrors';
import {
  E2B_TEMPLATE_NOT_STARTED_REASON,
  type E2BSandboxEnvironment,
  type E2BSandboxSecretInjection,
} from './E2BSandboxEnvironment';
import type {
  ExecResult,
  SandboxBuild,
  SandboxCreateSecretParams,
  SandboxDeleteSecretParams,
  SandboxExecParams,
  SandboxFileInfo,
  SandboxProvider,
  SandboxUpdateSecretParams,
} from './Provider';

/** Default cwd for commands; created at sandbox start because E2B templates only guarantee /home/user. */
const E2B_WORKSPACE_DIR = '/home/user/workspace';
/** The release image's tooling lives under /opt/tf and is root-owned, same as on Daytona. */
const E2B_USER = 'root';
const TENANT_METADATA_KEY = 'trueforge_tenant_id';
const TRAFFIC_ACCESS_TOKEN_HEADER = 'E2B-Traffic-Access-Token';
/**
 * Connections are reused across the tool calls of a turn; stale entries re-verify ownership.
 * The TTL is also capped by the idle timeout so a cached handle is never older than the sandbox's pause window.
 */
const SANDBOX_CACHE_TTL_MS = 60_000;
/** Bounds the heap held by handles of sandboxes that are never used again. */
const SANDBOX_CACHE_MAX_ENTRIES = 1000;
/** A logged download URL stops working shortly after the request that used it. */
const DOWNLOAD_URL_TTL_SECONDS = 60;
const MIB_PER_GIB = 1024;
/** Same entrypoint as sandbox.Dockerfile: E2B does not inherit it from the base image. */
const SANDBOX_START_CMD = '/usr/bin/supervisord -n';

/**
 * The release image is python-slim without iproute2, so the SDK's `waitForPort` (which runs `ss`)
 * never succeeds and the build fails after the builder's 10 minute ready timeout. Bash's own
 * /dev/tcp needs no extra tools; the inner `bash -c` keeps it working if the ready command is run by `sh`.
 */
function waitForTcpPort(port: number): ReadyCmd {
  return new ReadyCmd(`bash -c 'exec 3<>/dev/tcp/127.0.0.1/${String(port)}'`);
}

interface CachedSandbox {
  sandbox: E2BSandbox;
  expiresAt: number;
}

/** Combined stdout and stderr kept per command, so a chatty command cannot exhaust server memory. */
const EXEC_OUTPUT_MAX_BYTES = 1_048_576;
const EXEC_OUTPUT_TRUNCATED_MARKER = `\n[output truncated after ${String(EXEC_OUTPUT_MAX_BYTES)} bytes]`;
/** A paused sandbox that stays unused this long is deleted by E2B (the clock restarts on every pause). */
const PAUSED_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

function createOutputCollector(): { push(chunk: string): void; text(): string } {
  const chunks: string[] = [];
  let bytes = 0;
  let truncated = false;
  return {
    push(chunk) {
      if (truncated) {
        return;
      }
      const remaining = EXEC_OUTPUT_MAX_BYTES - bytes;
      const size = Buffer.byteLength(chunk);
      if (size <= remaining) {
        chunks.push(chunk);
        bytes += size;
        return;
      }
      chunks.push(Buffer.from(chunk).subarray(0, remaining).toString());
      truncated = true;
    },
    text: () => chunks.join('') + (truncated ? EXEC_OUTPUT_TRUNCATED_MARKER : ''),
  };
}

/** Counts the bytes actually read, since a symlink's reported size is its own, not its target's. */
async function readBounded({
  stream,
  path,
  maxBytes,
}: {
  stream: ReadableStream<Uint8Array>;
  path: string;
  maxBytes: number;
}): Promise<Buffer> {
  const reader = stream.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      total += value.byteLength;
      if (total > maxBytes) {
        throw new SandboxFileTooLargeError(path, total, maxBytes);
      }
      parts.push(value);
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  return Buffer.concat(parts);
}

function toBuildStatus(status: TemplateBuildStatus): SandboxBuild['status'] {
  switch (status) {
    case 'ready':
      return 'ready';
    case 'error':
      return 'failed';
    case 'building':
    case 'waiting':
      return 'pending';
  }
}

/**
 * Resolves the secure E2B host and its sandbox-bound upgrade credential as one value.
 * The token exists only when public traffic is disabled at create time.
 */
export function resolveE2BCodeModeHost({
  sandbox,
  port,
}: {
  sandbox: E2BSandbox;
  port: number;
}): CodeModeHostConnection {
  const trafficAccessToken = sandbox.trafficAccessToken;
  if (trafficAccessToken === undefined) {
    throw new Error('E2B did not return a traffic access token for the sandbox ingress.');
  }
  return {
    url: `wss://${sandbox.getHost(port)}`,
    webSocketHeaders: { [TRAFFIC_ACCESS_TOKEN_HEADER]: trafficAccessToken },
  };
}

/** Block-all and allow-list are mutually exclusive in the environment schema. */
function toNetworkOpts(environment: E2BSandboxEnvironment): SandboxNetworkOpts {
  const networking = environment.networking;
  const allowList = networking?.domain_allow_list;
  const allowOut =
    allowList
      ?.split(',')
      .map(domain => domain.trim())
      .filter(domain => domain.length > 0) ?? [];
  const rules = toSecretRules(networking?.secrets ?? []);
  return {
    // Public traffic off makes E2B issue the per-sandbox token the Code Mode bridge needs.
    allowPublicTraffic: false,
    ...(networking?.network_block_all ? { denyOut: [ALL_TRAFFIC] } : {}),
    // An allow list that parses to nothing still means deny-all, never open egress.
    ...(allowList !== undefined ? { denyOut: [ALL_TRAFFIC], allowOut } : {}),
    ...(Object.keys(rules).length > 0 ? { rules } : {}),
  };
}

/**
 * Each secret becomes a per-host header rule whose value is the E2B secret placeholder, so the
 * egress proxy writes the real value and the sandbox never holds it. Rules do not open egress:
 * when a domain allow list is set, the host must also be on it.
 */
function toSecretRules(secrets: readonly E2BSandboxSecretInjection[]): Record<string, SandboxNetworkRule[]> {
  const rules: Record<string, SandboxNetworkRule[]> = {};
  for (const secret of secrets) {
    const value = `${secret.prefix ?? ''}${Secret.fill(secret.secret_name)}`;
    for (const host of secret.hosts) {
      rules[host] = [...(rules[host] ?? []), { transform: { headers: { [secret.header]: value } } }];
    }
  }
  return rules;
}

export interface E2BSandboxProviderOptions {
  /** Caller-owned E2B client; its credentials and domain isolate this tenant from others. */
  client: E2B;
  /** Opaque id of the credentials and endpoint behind `client`; cached sandbox handles never cross scopes. */
  credentialScope: string;
  tenantName: string;
  /** Default command timeout. */
  timeoutMs: number;
  /** How long an idle sandbox stays alive before E2B pauses it. */
  sandboxTimeoutMs: number;
  fileMaxBytesForDownload: number;
  /** Running sandboxes one tenant may hold at once; 0 or unset means no limit. */
  maxSandboxesPerTenant?: number;
  /** Defaults to the built-in sandbox NATS WebSocket port (4444). */
  natsBridgePort?: number;
  logger: Logger;
}

export class E2BSandboxProvider implements SandboxProvider<E2BSandboxEnvironment> {
  readonly type = 'e2b';
  readonly envSupported = true;
  private readonly client: E2B;
  private readonly credentialScope: string;
  private readonly tenantName: string;
  private readonly timeoutMs: number;
  private readonly sandboxTimeoutMs: number;
  private readonly fileMaxBytesForDownload: number;
  private readonly maxSandboxesPerTenant: number;
  private readonly natsBridgePort: number;
  private readonly logger: Logger;
  // Provider instances are built per request, so the cache is static; keys carry the tenant so a
  // hit can only be served to the tenant that already proved ownership.
  private static readonly cachedSandboxes = new Map<string, CachedSandbox>();

  constructor(options: E2BSandboxProviderOptions) {
    this.client = options.client;
    this.credentialScope = options.credentialScope;
    this.tenantName = options.tenantName;
    this.timeoutMs = options.timeoutMs;
    this.sandboxTimeoutMs = options.sandboxTimeoutMs;
    this.fileMaxBytesForDownload = options.fileMaxBytesForDownload;
    this.maxSandboxesPerTenant = options.maxSandboxesPerTenant ?? 0;
    this.natsBridgePort = options.natsBridgePort ?? DEFAULT_SANDBOX_NATS_WS_PORT;
    this.logger = options.logger.child({ module: 'E2BProvider' });
  }

  private cacheKey(sandboxId: string): string {
    return `${this.credentialScope}:${this.tenantName}:${sandboxId}`;
  }

  private requireEnvironment(environment?: E2BSandboxEnvironment): E2BSandboxEnvironment {
    if (environment === undefined) {
      throw new Error('E2B sandbox create requires an E2BSandboxEnvironment');
    }
    return environment;
  }

  /** Lightweight authz probe (list one sandbox) — no template build. */
  async validateAccess(): Promise<void> {
    await this.client.Sandbox.list({ limit: 1 }).nextItems();
  }

  /**
   * Secrets live behind an optional backend that self-hosted deployments often lack. A listing
   * answers 403 or 503 there, which this surfaces before an environment is saved with secrets.
   */
  async assertSecretsAvailable(): Promise<void> {
    try {
      await this.client.Secret.list({ limit: 1 }).nextItems();
    } catch (error) {
      // A 503 (ServiceBusyError) is transient, so it propagates instead of reading as "no secrets".
      if (error instanceof SecretError) {
        throw new SandboxSecretsUnavailableError('This E2B deployment does not provide secrets', { cause: error });
      }
      throw error;
    }
  }

  async createSecret(params: SandboxCreateSecretParams): Promise<{ id: string; name: string }> {
    const secret = await this.client.Secret.create(params.name, params.value);
    return { id: secret.secretId, name: secret.name };
  }

  /**
   * Only a rotated value is stored with the secret. Hosts and header live in each sandbox's rules,
   * so edits to them reach sandboxes created afterwards, not running ones.
   */
  async updateSecret(params: SandboxUpdateSecretParams): Promise<void> {
    if (params.value !== undefined) {
      await this.client.Secret.update(params.secretId, params.value);
    }
  }

  // A secret already gone, or a row left by another provider whose id E2B rejects, is not an error:
  // removing the environment must still succeed.
  async deleteSecret(params: SandboxDeleteSecretParams): Promise<void> {
    try {
      await this.client.Secret.destroy(params.secretId);
    } catch (error) {
      if (!(error instanceof SecretNotFoundError || error instanceof InvalidArgumentError)) {
        throw error;
      }
    }
  }

  private metadata(environment: E2BSandboxEnvironment): Record<string, string> {
    return { build_ref: environment.template_ref, image_uri: environment.image_uri };
  }

  /** Registers this environment's template and returns without waiting for the build. */
  async build(environment: E2BSandboxEnvironment): Promise<SandboxBuild> {
    return observeE2bSandboxOperation({
      operation: 'build',
      run: async () => {
        const buildScript = environment.image?.type === 'build' ? environment.image.build_script : undefined;
        const base = this.client.Template().fromImage(environment.image_uri).setUser(E2B_USER);
        const template = (buildScript !== undefined && buildScript.length > 0 ? base.runCmd(buildScript) : base)
          .setWorkdir(E2B_WORKSPACE_DIR)
          .setStartCmd(SANDBOX_START_CMD, waitForTcpPort(this.natsBridgePort));
        await this.client.Template.buildInBackground(template, environment.template_ref, {
          cpuCount: Math.ceil(environment.resources.cpu),
          memoryMB: Math.ceil(environment.resources.memory * MIB_PER_GIB),
        });
        return {
          status: 'pending',
          reason: 'Sandbox image build started.',
          metadata: this.metadata(environment),
        };
      },
    });
  }

  /** Current build status for this environment. Read-only: never kicks off a build. */
  async getBuildStatus(environment: E2BSandboxEnvironment): Promise<SandboxBuild> {
    return observeE2bSandboxOperation({
      operation: 'build_status',
      run: async () => {
        const metadata = this.metadata(environment);
        let latest: { status: TemplateBuildStatus; buildId: string } | undefined;
        try {
          [latest] = await this.client.Template.listBuilds(environment.template_ref, { limit: 1 }).nextItems();
        } catch (error) {
          if (!(error instanceof TemplateNotFoundError)) {
            throw error;
          }
        }
        if (latest === undefined) {
          return { status: 'pending', reason: E2B_TEMPLATE_NOT_STARTED_REASON, metadata };
        }
        const status = toBuildStatus(latest.status);
        if (status === 'ready') {
          return { status, reason: null, metadata };
        }
        if (status === 'failed') {
          return {
            status,
            reason: await this.buildFailureReason({ templateRef: environment.template_ref, buildId: latest.buildId }),
            metadata,
          };
        }
        return { status, reason: `Sandbox image build in progress (${latest.status}).`, metadata };
      },
    });
  }

  /** Best effort: a failed lookup must not hide the failure, so it falls back to a generic message. */
  private async buildFailureReason({
    templateRef,
    buildId,
  }: {
    templateRef: string;
    buildId: string;
  }): Promise<string> {
    const fallback = 'Sandbox image build failed.';
    try {
      const detail = await this.client.Template.getBuildStatus({ templateId: templateRef, buildId });
      const message = detail.reason?.message;
      if (message === undefined || message === '') {
        return fallback;
      }
      return detail.reason?.step === undefined
        ? `${fallback} ${message}`
        : `${fallback} ${message} (${detail.reason.step})`;
    } catch (error) {
      this.logger.warn('Could not read E2B build failure reason', extractErrorLogFields(error));
      return fallback;
    }
  }

  private async restoreExistingSandbox(sandboxId: string): Promise<E2BSandbox> {
    try {
      const info = await this.client.Sandbox.getInfo(sandboxId);
      validateSandboxTenantMetadata({
        tenantName: this.tenantName,
        ownerTenantName: info.metadata[TENANT_METADATA_KEY],
      });
      // connect() also resumes a paused sandbox and extends its lifetime.
      return await this.client.Sandbox.connect(sandboxId, { timeoutMs: this.sandboxTimeoutMs });
    } catch (error) {
      if (error instanceof SandboxNotFoundError) {
        throw new SandboxNotAvailableError(sandboxId, { cause: error });
      }
      throw error;
    }
  }

  /**
   * Soft limit: replicas can race past it, but one tenant cannot run away with a shared project's
   * concurrent-sandbox quota. Paused sandboxes do not count against that quota.
   */
  private async assertTenantCapacity(): Promise<void> {
    const max = this.maxSandboxesPerTenant;
    if (max <= 0) {
      return;
    }
    const running = await this.client.Sandbox.list({
      query: { metadata: { [TENANT_METADATA_KEY]: this.tenantName }, state: ['running'] },
      limit: max,
    }).nextItems();
    if (running.length >= max) {
      throw new SandboxCapacityError(
        `This workspace already has ${String(max)} running sandboxes. Wait for one to pause or delete a session.`,
      );
    }
  }

  private async createFreshSandbox(environment?: E2BSandboxEnvironment): Promise<E2BSandbox> {
    const env = this.requireEnvironment(environment);
    await this.assertTenantCapacity();
    const sandbox = await this.client.Sandbox.create(env.template_ref, {
      timeoutMs: this.sandboxTimeoutMs,
      metadata: { [TENANT_METADATA_KEY]: this.tenantName },
      network: toNetworkOpts(env),
      // Paused sandboxes keep the workspace for the next turn instead of being killed on timeout.
      lifecycle: { onTimeout: 'pause', autoResume: true, pausedRetentionMs: PAUSED_RETENTION_MS },
      ...(env.environment_variables ? { envs: env.environment_variables } : {}),
    });
    await sandbox.commands.run(`mkdir -p ${E2B_WORKSPACE_DIR}`, { user: E2B_USER });
    return sandbox;
  }

  private async getOrCreateSandbox(sandboxId?: string, environment?: E2BSandboxEnvironment): Promise<E2BSandbox> {
    if (sandboxId !== undefined) {
      const cached = E2BSandboxProvider.cachedSandboxes.get(this.cacheKey(sandboxId));
      if (cached !== undefined && cached.expiresAt > Date.now()) {
        return cached.sandbox;
      }
    }
    const sandbox =
      sandboxId === undefined
        ? await this.createFreshSandbox(environment)
        : await this.restoreExistingSandbox(sandboxId);
    this.remember({
      sandbox,
      expiresAt: Date.now() + Math.min(SANDBOX_CACHE_TTL_MS, Math.floor(this.sandboxTimeoutMs / 2)),
    });
    return sandbox;
  }

  /** Drops expired entries on every insert, then the oldest ones beyond the cap. */
  private remember(entry: CachedSandbox): void {
    const cache = E2BSandboxProvider.cachedSandboxes;
    const now = Date.now();
    for (const [key, cached] of cache) {
      if (cached.expiresAt <= now) {
        cache.delete(key);
      }
    }
    const key = this.cacheKey(entry.sandbox.sandboxId);
    cache.delete(key);
    cache.set(key, entry);
    for (const oldest of cache.keys()) {
      if (cache.size <= SANDBOX_CACHE_MAX_ENTRIES) {
        break;
      }
      cache.delete(oldest);
    }
  }

  private evict(sandboxId: string): void {
    E2BSandboxProvider.cachedSandboxes.delete(this.cacheKey(sandboxId));
  }

  /** Request faults (missing or oversized file) say nothing about the connection, so they keep the cache entry. */
  private evictOnConnectionFault({ sandboxId, error }: { sandboxId: string; error: unknown }): void {
    if (!(error instanceof SandboxError || error instanceof FileNotFoundError)) {
      this.evict(sandboxId);
    }
  }

  async createSandbox(environment?: E2BSandboxEnvironment): Promise<{ sandboxId: string }> {
    return observeE2bSandboxOperation({
      operation: 'create',
      run: async () => {
        return context.with(suppressTracing(context.active()), async () => {
          const sandbox = await this.getOrCreateSandbox(undefined, environment);
          this.logger.debug(`Sandbox created: id=${sandbox.sandboxId}`);
          return { sandboxId: sandbox.sandboxId };
        });
      },
    });
  }

  /** Idempotent; refuses a sandbox stamped for another tenant. */
  async deleteSandbox(sandboxId: string): Promise<void> {
    this.evict(sandboxId);
    try {
      const info = await this.client.Sandbox.getInfo(sandboxId);
      validateSandboxTenantMetadata({
        tenantName: this.tenantName,
        ownerTenantName: info.metadata[TENANT_METADATA_KEY],
      });
      await this.client.Sandbox.kill(sandboxId);
    } catch (error) {
      if (!(error instanceof SandboxNotFoundError)) {
        throw error;
      }
    }
  }

  async exec(params: SandboxExecParams): Promise<ExecResult> {
    return observeE2bSandboxOperation({
      operation: 'exec',
      outcomeOf: result => (result.success ? 'success' : 'error'),
      run: async () => {
        return context.with(suppressTracing(context.active()), async (): Promise<ExecResult> => {
          const output = createOutputCollector();
          try {
            const sandbox = await this.getOrCreateSandbox(params.sandboxId);
            const commandTimeoutMs = (params.timeoutSeconds ?? this.timeoutMs / 1000) * 1000;
            // E2B's timeout is a hard deadline, so it must outlast the command itself or the sandbox pauses mid-run.
            await sandbox.setTimeout(this.sandboxTimeoutMs + commandTimeoutMs);
            const result = await sandbox.commands.run(params.command, {
              user: E2B_USER,
              cwd: params.cwd ?? E2B_WORKSPACE_DIR,
              envs: params.env ?? {},
              timeoutMs: commandTimeoutMs,
              onStdout: chunk => {
                output.push(chunk);
              },
              onStderr: chunk => {
                output.push(chunk);
              },
              retainOutput: false,
            });
            return {
              success: true,
              response: {
                exitCode: result.exitCode,
                result: output.text(),
              },
            };
          } catch (error) {
            // A non-zero exit is a command result, not an infrastructure failure.
            if (error instanceof CommandExitError) {
              return {
                success: true,
                response: {
                  exitCode: error.exitCode,
                  result: output.text(),
                },
              };
            }
            this.evict(params.sandboxId);
            if (error instanceof SandboxNotAvailableError) {
              throw error;
            }
            if (error instanceof SandboxNotFoundError) {
              throw new SandboxNotAvailableError(params.sandboxId, { cause: error });
            }
            this.logger.error('Sandbox execution error', {
              ...extractErrorLogFields(error),
              reportable_error: { error },
            });
            return { success: false, error: error instanceof Error ? error.message : 'Unknown error' };
          }
        });
      },
    });
  }

  /** Resolves null when the path does not exist. */
  private async getFileInfo(sandbox: E2BSandbox, path: string): Promise<SandboxFileInfo | null> {
    try {
      const info = await sandbox.files.getInfo(path, { user: E2B_USER });
      return { size: info.size, isDir: info.type === FileType.DIR };
    } catch (error) {
      if (error instanceof FileNotFoundError) {
        return null;
      }
      throw error;
    }
  }

  async downloadFile(params: { sandboxId: string; path: string }): Promise<Buffer> {
    return observeE2bSandboxOperation({
      operation: 'download',
      run: async () => {
        return context.with(suppressTracing(context.active()), async () => {
          try {
            const sandbox = await this.getOrCreateSandbox(params.sandboxId);
            await sandbox.setTimeout(this.sandboxTimeoutMs);
            const info = await this.getFileInfo(sandbox, params.path);
            if (info === null) {
              throw new SandboxFileNotFoundError(params.path);
            }
            if (info.isDir) {
              throw new SandboxPathIsDirectoryError(params.path);
            }
            if (info.size > this.fileMaxBytesForDownload) {
              throw new SandboxFileTooLargeError(params.path, info.size, this.fileMaxBytesForDownload);
            }
            const stream = await this.openDownloadStream({ sandbox, path: params.path });
            return await readBounded({ stream, path: params.path, maxBytes: this.fileMaxBytesForDownload });
          } catch (error) {
            this.evictOnConnectionFault({ sandboxId: params.sandboxId, error });
            if (error instanceof FileNotFoundError) {
              throw new SandboxFileNotFoundError(params.path, { cause: error });
            }
            if (error instanceof SandboxNotFoundError) {
              throw new SandboxNotAvailableError(params.sandboxId, { cause: error });
            }
            throw error;
          }
        });
      },
    });
  }

  /** Older self-hosted deployments issue no sandbox access token, and the SDK then refuses an expiry. */
  private async signedDownloadUrl({ sandbox, path }: { sandbox: E2BSandbox; path: string }): Promise<string> {
    try {
      return await sandbox.downloadUrl(path, { user: E2B_USER, useSignatureExpiration: DOWNLOAD_URL_TTL_SECONDS });
    } catch (error) {
      if (error instanceof InvalidArgumentError) {
        return await sandbox.downloadUrl(path, { user: E2B_USER });
      }
      throw error;
    }
  }

  /**
   * Reads through the signed file URL rather than the SDK's `files.read`: the SDK's envd client
   * follows redirects, and sandbox code can make envd answer with one that points at an internal
   * address. Refusing redirects here keeps that response from being fetched and returned.
   */
  private async openDownloadStream({
    sandbox,
    path,
  }: {
    sandbox: E2BSandbox;
    path: string;
  }): Promise<ReadableStream<Uint8Array>> {
    const url = await this.signedDownloadUrl({ sandbox, path });
    const { trafficAccessToken } = sandbox;
    let response: Response;
    try {
      response = await fetch(url, {
        redirect: 'error',
        signal: AbortSignal.timeout(this.timeoutMs),
        ...(trafficAccessToken === undefined ? {} : { headers: { [TRAFFIC_ACCESS_TOKEN_HEADER]: trafficAccessToken } }),
      });
    } catch (error) {
      throw new Error('Sandbox file download failed or was redirected', { cause: error });
    }
    if (response.status === 404) {
      await response.body?.cancel().catch(() => undefined);
      throw new SandboxFileNotFoundError(path);
    }
    if (!response.ok || response.body === null) {
      await response.body?.cancel().catch(() => undefined);
      throw new Error(`Sandbox file download failed with status ${String(response.status)}`);
    }
    return response.body;
  }

  async uploadFile(params: { sandboxId: string; remotePath: string; content: Buffer }): Promise<void> {
    return observeE2bSandboxOperation({
      operation: 'upload',
      run: async () => {
        return context.with(suppressTracing(context.active()), async () => {
          try {
            const sandbox = await this.getOrCreateSandbox(params.sandboxId);
            await sandbox.setTimeout(this.sandboxTimeoutMs);
            await sandbox.files.makeDir(dirname(params.remotePath), { user: E2B_USER });
            // A pooled Node Buffer shares one ArrayBuffer with unrelated bytes; copying the view into
            // its own Uint8Array yields an ArrayBuffer holding exactly this file's bytes.
            await sandbox.files.write(params.remotePath, new Uint8Array(params.content).buffer, { user: E2B_USER });
          } catch (error) {
            this.evictOnConnectionFault({ sandboxId: params.sandboxId, error });
            if (error instanceof SandboxNotFoundError) {
              throw new SandboxNotAvailableError(params.sandboxId, { cause: error });
            }
            throw error;
          }
        });
      },
    });
  }

  createCodeModeTransport(): CodeModeTransport {
    return new CodeModeNatsTransport({
      resolveHostConnection: async sandboxId => {
        const sandbox = await this.getOrCreateSandbox(sandboxId);
        return resolveE2BCodeModeHost({ sandbox, port: this.natsBridgePort });
      },
      sandboxClientNatsUrl: `ws://localhost:${String(this.natsBridgePort)}`,
      logger: this.logger,
      mcpClientInstall: {
        remotePath: join('/opt', 'tf', 'mcp-client', 'mcp_client.py'),
        pathBinSymlink: join('/usr', 'local', 'bin', 'mcp-client'),
      },
    });
  }

  getAdditionalInstructions(): string | undefined {
    return undefined;
  }

  // Same image-absolute layout as Daytona: the release image is the shared source of these paths.
  getToolResultDumpDir(): string {
    return join('/opt', 'tf', 'tool-results');
  }

  getGitCredentialsPath(): string {
    return join('/opt', 'tf', '.git-credentials');
  }

  getFileUploadsDir(): string {
    return join('/opt', 'tf', 'uploads');
  }

  getSkillsDir(): string {
    return join('/opt', 'tf', 'skills');
  }

  getSkillDownloaderPath(): string {
    return join('/opt', 'tf', 'skill_downloader.py');
  }

  getArtifactTransferPath(): string {
    return join('/opt', 'tf', 'artifact_transfer_v1.py');
  }

  getArtifactsDir(): string {
    return join('/opt', 'tf', 'artifacts');
  }
}

export function isE2BAuthError(error: unknown): boolean {
  return error instanceof AuthenticationError;
}
