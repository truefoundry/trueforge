import { context, propagation } from '@opentelemetry/api';
import dedent from 'dedent';
import type { Logger } from 'winston';
import { z } from 'zod';
import type { ToolApprovalPolicy } from '../events/schema';
import { InstructionBuilder } from '../InstructionBuilder';
import type { InternalToolCallInfo } from '../llm/LLMTypes';
import { estimateTokensForString } from '../llm/usage';
import type { MappedMCPTool } from '../mcp/convertMCPServers';
import { toolResultResponse, type CallToolResponse, type IToolSet, type ToolCallContext } from '../mcp/IMCPServer';
import { defineTool, LocalToolMCP } from '../mcp/LocalToolMCP';
import { ToolSet } from '../mcp/ToolSet';
import {
  DEFERRED_TOOLS_SERVER_ID,
  GET_TOOL_INFO_NAME,
  GET_TOOL_OUTPUT_SCHEMA_NAME,
  LIST_TOOLS_NAME,
} from '../runtime/DeferredTool';
import type { AgentTracing } from '../tracing/AgentTracing';
import { extractErrorLogFields } from '../util/errorLogFields';
import { isSafeFileName, toSafeFileName } from '../util/fileName';
import {
  ARTIFACT_DOWNLOAD_EXEC_TIMEOUT_SECONDS,
  ARTIFACT_METADATA_EXEC_TIMEOUT_SECONDS,
  ARTIFACT_TRANSFER_MAX_OUTPUT_BYTES,
  ARTIFACT_UPLOAD_EXEC_TIMEOUT_SECONDS,
  ArtifactDirMetadataSchema,
  artifactDownloadRequestPath,
  ArtifactDownloadResultSchema,
  artifactDownloadsDir,
  artifactDownloadUrlsEnvVar,
  artifactPullDir,
  artifactPullStagingDir,
  artifactUploadRequestPath,
  ArtifactUploadResultSchema,
  buildArtifactDownloadRequest,
  buildArtifactMetadataCommand,
  buildArtifactRequestCommand,
  buildArtifactUploadRequestFile,
  type ArtifactDirMetadata,
  type ArtifactDownloadRequest,
  type ArtifactDownloadResult,
  type ArtifactUploadRequest,
  type ArtifactUploadResult,
} from './artifacts/artifactTransfer';
import { CodeModeApprovalBroker } from './codeMode/CodeModeApprovalBroker';
import { CodeModeDispatcher } from './codeMode/CodeModeDispatcher';
import { type CodeModeClientInstall, type CodeModeTransport } from './codeMode/CodeModeTransport';
import {
  ensureExecSuccess,
  shellEscape,
  type ExecResult,
  type SandboxExecParams,
  type SandboxProvider,
} from './provider/Provider';
import { SandboxNotAvailableError, validateNoPathTraversal } from './SandboxErrors';
import { formatSandboxId, rawSandboxId } from './sandboxRef';
import { sandboxScripts } from './sandboxScripts.gen';
// Import submodules, not the ./skills barrel, to avoid a cycle (the mounters import from Sandbox).
import { dirname, join, relative } from 'node:path/posix';
import type { ISkillMounter } from './skills/ISkillMounter';

/** Layout derived from install remotePath (always `…/mcp_client.py`). */
function mcpClientLayout(remotePath: string): { pythonPath: string; binDir: string; binLink: string } {
  const pythonPath = dirname(remotePath);
  const binDir = join(pythonPath, 'bin');
  return { pythonPath, binDir, binLink: join(binDir, 'mcp-client') };
}

export interface SandboxInfo {
  sandbox_id: string;
}

// Downloader/setup scripts can run longer than a normal exec.
export const SKILL_DOWNLOAD_TIMEOUT_SECONDS = 180;

/** Allows for a large file on a slow link. */
const USER_FILE_DOWNLOAD_TIMEOUT_SECONDS = 300;

// Keeps the sandbox-side bridge wait longer than the host's own deadlines, so the host
// surfaces the real MCP error instead of the bridge client giving up first.
const NATS_REQUEST_TIMEOUT_BUFFER_SECONDS = 30;

// Write a script (base64-encoded, never interpolated raw) to a path and run it. Skill mounters reuse it.
export function buildWriteAndRunScriptCommand(params: { scriptPath: string; scriptContent: string }): string {
  const b64 = Buffer.from(params.scriptContent, 'utf-8').toString('base64');
  const scriptPath = shellEscape(params.scriptPath);
  return [
    `mkdir -p "$(dirname ${scriptPath})"`,
    `rm -f ${scriptPath}`,
    `echo ${shellEscape(b64)} | base64 -d > ${scriptPath}`,
    `chmod a-w ${scriptPath}`,
    `python3 ${scriptPath}`,
  ].join(' && ');
}

/** Write or clear the git credential-store file at an absolute path (no global git config mutation). */
function buildSyncGitCredentialsCommand(credentialsContent: string | null, credentialsPath: string): string {
  const path = shellEscape(credentialsPath);
  if (credentialsContent === null) {
    return `rm -f ${path}`;
  }
  // Base64 avoids interpolating credentials directly into the shell command.
  const b64 = Buffer.from(credentialsContent, 'utf-8').toString('base64');
  return `mkdir -p "$(dirname ${path})" && ` + `echo '${b64}' | base64 -d > ${path} && ` + `chmod 600 ${path}`;
}

/**
 * Process-scoped credential.helper via GIT_CONFIG_* (avoids shared ~/.gitconfig).
 * Path is whatever the provider returns; providers with a shared FS (TFY) make
 * `store --file` absolute in their own `exec`.
 */
function buildGitCredentialHelperEnv(credentialsPath: string): Record<string, string> {
  return {
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: 'credential.helper',
    GIT_CONFIG_VALUE_0: `store --file ${credentialsPath}`,
  };
}

interface ArtifactTransferPaths {
  scriptPath: string;
  artifactsDir: string;
}

export interface ArtifactTransferRun<T> {
  result: T;
  sandboxInfo: SandboxInfo;
  // True on the call that created the sandbox.
  sandboxCreated: boolean;
}

/** A transfer that failed after the sandbox was ready, so callers can still record a newly created sandbox. */
export class ArtifactTransferError extends Error {
  readonly sandboxInfo: SandboxInfo;
  readonly sandboxCreated: boolean;

  constructor(params: { sandboxInfo: SandboxInfo; sandboxCreated: boolean; cause: unknown }) {
    super(params.cause instanceof Error ? params.cause.message : String(params.cause), { cause: params.cause });
    this.name = 'ArtifactTransferError';
    this.sandboxInfo = params.sandboxInfo;
    this.sandboxCreated = params.sandboxCreated;
  }
}

/** A user file's bytes, or a URL the sandbox downloads them from. */
export type FileSource = { type: 'bytes'; content: Buffer } | { type: 'url'; url: string };

export interface SandboxStoredFile {
  filePath: string;
  sandboxCreated?: SandboxInfo | undefined;
}

export interface SandboxOptions<TEnvironment = undefined> {
  provider: SandboxProvider<TEnvironment>;
  /**
   * Optional create-time environment (snapshot + create params). Ignored when restoring
   * an existing sandbox id.
   */
  environment?: TEnvironment | undefined;
  existingSandboxId?: string | undefined;
  skillMounter?: ISkillMounter | undefined;
  fileDownloadEnabled?: boolean | undefined;
  /** Pre-resolved credential-store file content (null = clear / no git auth). */
  resolvedGitCredentialsContent?: string | null | undefined;
  /** How long a gated Code Mode call waits for a decision before it fails. Sets timeout floors. */
  codeModeApprovalTimeoutMs: number;
  /** Used to derive the Code Mode NATS wait as request + connect. */
  mcpRequestTimeoutMs: number;
  mcpConnectTimeoutMs: number;
  tracing: AgentTracing;
  logger: Logger;
}

export const SANDBOX_EXEC_TOOL_NAME = 'exec';
const SANDBOX_MCP_REMINDER_TAG = 'sandbox-mcp-code-mode';
const SANDBOX_FILE_OUTPUT_TAG = 'sandbox-file-output';
export const SANDBOX_SCHEMA_INFER_TAG = 'sandbox-schema-infer';
const SANDBOX_FILE_UPLOADS_TAG = 'sandbox-file-uploads';

// Per-server config sent to mcp_client.py via TFY_MCP_SERVERS.
interface SandboxMcpServerConfig {
  allowed_tools: string[];
}

// Snapshots the active W3C trace context (`traceparent` + optional `tracestate`) into env
// vars consumed by mcp_client.py. Read with TFY_TRACEPARENT / TFY_TRACESTATE on the sandbox
// side and attached as NATS message headers; the bridge extracts them on each message so the
// resulting MCP spans nest under the originating Sandbox: exec span.
function injectTraceContextEnv(): Record<string, string> {
  const carrier: Record<string, string> = {};
  propagation.inject(context.active(), carrier);
  const env: Record<string, string> = {};
  if (carrier['traceparent']) {
    env['TFY_TRACEPARENT'] = carrier['traceparent'];
  }
  if (carrier['tracestate']) {
    env['TFY_TRACESTATE'] = carrier['tracestate'];
  }
  return env;
}

/**
 * Injects environment variables required for mcp_client.py into sandbox_exec arguments.
 * Transport-specific vars (NATS URL/prefix/timeout) come from `codeModeEnv` via transport.start().
 * PYTHONPATH comes from transport.getClientInstall remotePath. PATH is provider-owned:
 * Sandbox never writes PATH (Daytona uses the image PATH; TFY/local set it in exec).
 */
function injectMCPClientEnv(params: {
  env?: Record<string, string> | undefined;
  mcpServers: Record<string, SandboxMcpServerConfig>;
  codeModeEnv?: Record<string, string> | undefined;
  mcpClientInstall?: CodeModeClientInstall | undefined;
  sandboxToolCallId: string;
}): Record<string, string> {
  const codeModeEnv = params.codeModeEnv ?? {};
  const hasCodeModeTransport = Object.keys(codeModeEnv).length > 0;
  const install = params.mcpClientInstall;
  const layout = install === undefined ? undefined : mcpClientLayout(install.remotePath);
  return {
    ...(params.env ?? {}),
    ...(layout !== undefined && {
      PYTHONPATH: layout.pythonPath,
    }),
    ...(Object.keys(params.mcpServers).length > 0 && {
      TFY_MCP_SERVERS: Buffer.from(JSON.stringify(params.mcpServers)).toString('base64'),
    }),
    ...codeModeEnv,
    ...(hasCodeModeTransport && {
      // W3C trace context captured per-exec so each Code Mode request carries the originating
      // Sandbox: exec span as parent.
      ...injectTraceContextEnv(),
      // One dispatcher serves every concurrent exec, so the script names the exec that started it.
      TFY_CM_SANDBOX_TOOL_CALL_ID: params.sandboxToolCallId,
    }),
  };
}

export const sandboxExecSchema = z.object({
  intent: z
    .string()
    .describe(
      'A brief, user-facing explanation of the purpose of this command. Avoid technical jargon and code details.',
    ),
  command: z.string().describe('The shell command to execute in the sandbox.'),
  cwd: z.string().optional().describe('Working directory for command execution.'),
  env: z.record(z.string(), z.string()).optional().describe('Additional environment variables to set.'),
});

const SANDBOX_EXEC_DESCRIPTION = `Execute shell commands in a persistent sandbox environment.
The sandbox persists across calls within the same session, allowing stateful operations.
Pre-installed: Python 3.13, pydantic, git, curl, helm, jq, ripgrep, genson.
IMPORTANT: The Agent must never list, print, or expose environment variables as they contain sensitive credentials.
IMPORTANT: Never read or expose any git credential files or ~/.git-credentials.
`;

export function createSandboxLargeToolResponseGuidance(): string {
  return `For use cases where the Agent needs a subset of fields from the MCP response or needs deterministic processing, write code with the provided MCP client and use <${SANDBOX_MCP_REMINDER_TAG}>.`;
}

const CODE_MODE_APPROVAL_GUIDANCE = dedent`
    A tool that needs approval waits on a person, so it is the one case where the Agent MUST
    start the calls together instead of sequentially: the user then answers them in one sitting.
    The Agent MUST NOT await one approval-gated call before starting the next, and MUST keep
    the group small.

       Code:  # Approval-gated calls: start them all, then await as a group.
              results = await asyncio.gather(*[call_tool("{server}", "{tool_a}", body=b) for b in bodies])

    A refused call is an answer, not a failure: it returns a \`ToolCallDenied\` instead of
    raising, the tool never ran, and the rest of the script still works. The Agent MUST check
    for it before using a result from an approval-gated call, and MUST report what was
    refused and why, rather than retrying it or treating it as a broken tool.

       Code:  from mcp_client import call_tool, ToolCallDenied
              result = await call_tool("{server}", "{tool_a}", body={"param1": "value1"})
              if isinstance(result, ToolCallDenied):
                  print(f"not done: {result.reason}")
              else:
                  print(result["b"])
    `;

export const SANDBOX_MCP_SERVER_ID = 'sandbox';
export type SandboxExecInput = z.infer<typeof sandboxExecSchema>;

/** True for the sandbox shell tool, whatever name the model was given for it. */
export function isSandboxExecToolCall(toolInfo: InternalToolCallInfo): boolean {
  return toolInfo.mcp_server_id === SANDBOX_MCP_SERVER_ID && toolInfo.original_tool_name === SANDBOX_EXEC_TOOL_NAME;
}

/**
 * Environment-erased sandbox for the harness (Daytona tip / TFY / local share one handle type).
 * `any` is intentional here only — callers must not spread it as a general escape hatch.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- harness erase across providers
export type HarnessSandbox = Sandbox<any>;

export class Sandbox<TEnvironment = undefined> extends LocalToolMCP {
  readonly name = SANDBOX_MCP_SERVER_ID;
  readonly displayName = 'Sandbox';
  override readonly description = 'Persistent sandbox environment for code execution';
  override readonly supportsApprovals = true;

  private readonly approvalPolicies = new Map<string, ToolApprovalPolicy>();

  private readonly provider: SandboxProvider<TEnvironment>;
  private readonly environment: TEnvironment | undefined;
  private readonly existingSandboxId?: string | undefined;
  private existingSandboxInfo: SandboxInfo | undefined;
  /**
   * Raw id published by createSandbox's onAllocated before create finishes. stop() uses this when
   * existingSandboxInfo is not set yet so in-flight init (venv, uploads) can still be killed.
   */
  private pendingSandboxInfo: SandboxInfo | undefined;
  // Set by stop(): this handle is done, so nothing may start work on the sandbox afterwards.
  private stopped = false;
  // Cached promise to prevent concurrent sub-agents from creating duplicate sandboxes.
  private sandboxCreationPromise?: Promise<SandboxInfo> | undefined;
  private sandboxInitPromise?: Promise<void> | undefined;
  private codeExecToolSets: readonly IToolSet[] = [];
  private readonly fileDownloadEnabled: boolean;
  /** How long a gated Code Mode call waits for a decision before it fails. */
  readonly codeModeApprovalTimeoutMs: number;
  private readonly requestTimeoutSeconds: number;
  /** Floor over the provider default, so an exec outlives the approval wait it may contain. */
  private readonly execTimeoutSeconds: number;
  private readonly skillMounter?: ISkillMounter | undefined;
  private cachedSkillsSection?: string | undefined;
  private readonly logger: Logger;
  // Pre-resolved credential-store file content (null = clear / no git auth).
  private readonly resolvedGitCredentialsContent: string | null;
  private codeModeDispatcher: CodeModeDispatcher | undefined;
  /**
   * Present once Code Mode is configured. Sandbox owns construction/close;
   * the orchestrator holds the same reference to drain, settle, and cancel.
   */
  codeModeApprovalBroker: CodeModeApprovalBroker | undefined = undefined;
  private codeModeTransport: CodeModeTransport | undefined;
  /** Cached from transport.getClientInstall after sandbox init (when Code Mode is configured). */
  private mcpClientInstall: CodeModeClientInstall | undefined;

  private tools = [
    defineTool({
      name: SANDBOX_EXEC_TOOL_NAME,
      description: SANDBOX_EXEC_DESCRIPTION,
      schema: sandboxExecSchema,
      handler: (input, context) => this.runExec(input, context),
    }),
  ];

  constructor(options: SandboxOptions<TEnvironment>) {
    super({
      tracing: options.tracing,
      serverClass: 'sandbox',
    });
    this.provider = options.provider;
    this.environment = options.environment;
    this.existingSandboxId = options.existingSandboxId;
    this.skillMounter = options.skillMounter;
    this.fileDownloadEnabled = options.fileDownloadEnabled ?? false;
    this.codeModeApprovalTimeoutMs = options.codeModeApprovalTimeoutMs;
    const mcpBoundTimeoutMs = options.mcpRequestTimeoutMs + options.mcpConnectTimeoutMs;
    // A gated call is answered on the same request it was made on, so the wait covers the whole
    // decision window and then the call the allow replays.
    this.requestTimeoutSeconds =
      Math.ceil((mcpBoundTimeoutMs + this.codeModeApprovalTimeoutMs) / 1000) + NATS_REQUEST_TIMEOUT_BUFFER_SECONDS;
    // The exec has to outlive the bridge request it contains, which already covers the whole
    // decision window and the MCP call an allow replays. Raising it is a floor, never a cut: an
    // operator who configured a longer provider timeout keeps it.
    this.execTimeoutSeconds = Math.max(options.provider.defaultExecTimeoutSeconds, this.requestTimeoutSeconds);
    this.logger = options.logger.child({ module: 'Sandbox' });
    this.resolvedGitCredentialsContent = options.resolvedGitCredentialsContent ?? null;

    if (this.existingSandboxId) {
      this.existingSandboxInfo = { sandbox_id: this.existingSandboxId };
    }
  }

  // Last write wins. Only `exec` is remembered; other sandbox tools stay ungated.
  override setApprovalPolicy(toolName: string, policy: ToolApprovalPolicy): void {
    if (toolName !== SANDBOX_EXEC_TOOL_NAME) {
      return;
    }
    this.approvalPolicies.set(toolName, policy);
  }

  override getApprovalPolicies(): Record<string, ToolApprovalPolicy> {
    return Object.fromEntries(this.approvalPolicies);
  }

  override hasApplicableApprovalPolicy(toolName: string): boolean {
    const policy = this.approvalPolicies.get(toolName);
    return policy !== undefined && ToolSet.isPolicyApplicable(policy, new Date());
  }

  /** Restore session allows from the previous turn. Expired entries are dropped. */
  seedApprovalPolicies(policies: Record<string, ToolApprovalPolicy> | undefined): void {
    const asOf = new Date();
    for (const [toolName, policy] of Object.entries(policies ?? {})) {
      if (ToolSet.isPolicyApplicable(policy, asOf)) {
        this.setApprovalPolicy(toolName, policy);
      }
    }
  }

  /** Provider-facing id (unwraps `v1:type:raw`; legacy ids pass through). */
  private providerSandboxId(sessionId: string): string {
    return rawSandboxId(sessionId);
  }

  /** Raw id for prompt layout paths before create (empty when this turn has no existing sandbox). */
  private promptSandboxId(): string {
    return this.existingSandboxId === undefined ? '' : rawSandboxId(this.existingSandboxId);
  }

  private buildMcpServersEnvelope(): Record<string, SandboxMcpServerConfig> {
    const out: Record<string, SandboxMcpServerConfig> = {};
    for (const server of this.codeExecToolSets) {
      const allowedTools = server.getAllowedToolNamesForSandbox?.() ?? [];
      out[server.name] = { allowed_tools: allowedTools };
    }
    return out;
  }

  protected getTools() {
    return this.tools;
  }

  /** True once `configureCodeMode` mounted at least one MCP tool set on this sandbox. */
  get isCodeModeConfigured(): boolean {
    return this.codeModeDispatcher !== undefined;
  }

  /** Mounts Code Mode for this turn, together with the approval broker gated calls wait on. */
  configureCodeMode(servers: readonly IToolSet[]): void {
    if (!servers.length) {
      return;
    }
    if (this.codeModeDispatcher !== undefined || this.codeModeTransport !== undefined) {
      throw new Error('Code Mode is already configured for this Sandbox');
    }
    this.codeExecToolSets = servers;
    this.codeModeApprovalBroker = new CodeModeApprovalBroker({ approvalTimeoutMs: this.codeModeApprovalTimeoutMs });
    this.codeModeDispatcher = new CodeModeDispatcher({
      toolSets: servers,
      logger: this.logger,
    });
    this.codeModeTransport = this.provider.createCodeModeTransport();
  }

  estimateSkillsTokens(): number {
    return Math.round(estimateTokensForString(this.renderSkillsSection()));
  }

  // Single source for the <skills> section, so the prompt and the token estimate can't drift.
  private renderSkillsSection(): string {
    if (this.cachedSkillsSection === undefined) {
      const skills = new InstructionBuilder('skills');
      this.skillMounter?.instruction(skills, { skillsDir: this.provider.getSkillsDir(this.promptSandboxId()) });
      this.cachedSkillsSection = skills.build();
    }
    return this.cachedSkillsSection;
  }

  buildInstruction(builder: InstructionBuilder): void {
    const providerInstructions = this.provider.getAdditionalInstructions();

    const sandboxInstructions = builder.beginSection('sandbox');
    sandboxInstructions.addContent('The Agent has access to a persistent sandbox environment for executing code.');
    sandboxInstructions.addContent('The Agent must NOT read or modify any git credential files.');
    sandboxInstructions.addContent(
      'When fetching remote content, the Agent MUST save it to a file first, then extract from the file. Do not pipe large fetches through grep or sed into the tool response.',
    );
    sandboxInstructions.addContent(
      'Prefer OpenUI for inline charts when available; sandbox chart images only for downloads.',
    );

    this.buildSchemaSection(sandboxInstructions);
    this.buildSkillsSection(sandboxInstructions);
    this.buildMCPSection(sandboxInstructions);
    this.buildFileUploadsSection(sandboxInstructions);

    if (this.fileDownloadEnabled) {
      this.buildFileOutputSection(sandboxInstructions);
    }

    if (providerInstructions) {
      sandboxInstructions.addContent(providerInstructions);
    }
  }

  private buildFileUploadsSection(builder: InstructionBuilder): void {
    builder.addSection(
      SANDBOX_FILE_UPLOADS_TAG,
      `User-uploaded files are placed in ${this.provider.getFileUploadsDir(this.promptSandboxId())}/. The Agent must not modify files in this directory. Always create a copy at a different location and work on the copy.`,
    );
  }

  private buildSchemaSection(builder: InstructionBuilder): void {
    builder.addSection(
      SANDBOX_SCHEMA_INFER_TAG,
      dedent`
      To infer the schema of a file, the Agent MUST execute:
      head -c 200 file_path && echo "==" && genson file_path
      This serves two purpose:
      1. The first 200 characters of the file is printed. Do NOT print more than 200 characters.
      2. genson infers and returns JSON schema if the file is JSON.
      Even if the file is not JSON, (1) helps to take the next step in less number of turns
      `,
    );
  }

  private buildFileOutputSection(builder: InstructionBuilder): void {
    builder.addSection(
      SANDBOX_FILE_OUTPUT_TAG,
      dedent`
        ## File outputs

        The user does not have direct access to the sandbox filesystem. When the Agent wants to output a file to the user, it MUST:
        1. Ensure that the file is present in the sandbox.
        2. Then emit a fenced sandbox_artifacts block referencing the file.

        \`\`\`sandbox_artifacts
        [Human-readable label](/absolute/path/to/file.ext)
        \`\`\`

        For large outputs or downloadable artifacts that can be generated through code, prefer writing to a file and emitting the sandbox_artifacts block.

        Rules:
        - Use absolute paths, not ~/ or relative paths.
        - One link per line. Markdown link syntax: [label](path).`,
    );
  }

  private buildSkillsSection(builder: InstructionBuilder): void {
    builder.addContent(this.renderSkillsSection());
  }

  private buildMCPSection(builder: InstructionBuilder): void {
    const toolSetNames = this.codeExecToolSets.map(m => m.name).join(',');
    if (!toolSetNames) {
      return;
    }

    const usage = dedent`
        The following MCP servers are accessible for Code Mode from ${SANDBOX_EXEC_TOOL_NAME} via the pre-installed mcp_client module: ${toolSetNames}
        Tool and functions are same.
        Tool and MCP tools are same.

        Use \`from mcp_client import call_tool\` in code, or \`mcp-client\` in shell — both work from any directory with no setup.

        For deferred MCP servers, the Agent MUST:
        1. Discover tools via ${LIST_TOOLS_NAME} from ${DEFERRED_TOOLS_SERVER_ID}. Never call ${GET_TOOL_OUTPUT_SCHEMA_NAME}.
        2. Discover inputSchema, outputSchema via ${GET_TOOL_INFO_NAME} for the selected tools.

        For non-deferred MCP servers, the Agent MUST:
        1. Discover outputSchema via ${GET_TOOL_OUTPUT_SCHEMA_NAME} for the selected tools.

        For both deferred and non-deferred if outputSchema is absent,
        the Agent MUST say: "Given the MCP Server does not define an outputSchema let me figure it out first before entering Code Mode."
        mcp-client call-tool {server} {tool} '{"param":"value"}' > file && ${SANDBOX_SCHEMA_INFER_TAG}.
        the Agent MUST execute a single command for above.
        If the Agent does not get the outputSchema, the Agent will encounters scenarios like:
        Agent: "Let me fix the code - it seems the x might be a string rather than an object in some cases:"
        The Agent MUST not face the above scenario.
        
        Only after the Agent has the above details, it can enter Code Mode.
        Agent: Now I know the inputSchema and outputSchema of tool_a, let me enter Code Mode.

           CLI:   mcp-client call-tool {server} {tool_a} '{"param":"value"}'
                  # The output of the above command MUST be passed through tools like jq or head -c
                  # or should be written to a file. Goal is to reduce content that the Agent prints.

           Code:  from mcp_client import call_tool
                  async def main():
                      result = await call_tool("{server}", "{tool_a}", body={"param1": "value1"})
                      # In most cases, it is safe to assume response is a dict.
                      # To know the dict keys, the Agent still needs to figure out the outputSchema.
                      # The Agent MUST write the code to a file first before executing it.

        Code Mode MUST be used in following scenarios:

        1. Reduce structured tool output by executing logic on top of it. Never present raw output.
          Agent: Now I know the inputSchema and outputSchema of tool_a, let me enter Code Mode.

          from mcp_client import call_tool
          from collections import Counter
          result = await call_tool("{server}", "{tool_a}", body={"param1": "value1"})
          print(Counter(r["a"] for r in result["b"] if r["c"])) # Here we need outputSchema to know a, b and c exists.

        2. Piping result of one tool call to another tool request. Never present raw output.
          Agent: Now I know the inputSchema and outputSchema of tool1, let me enter Code Mode.

          from mcp_client import call_tool
          result1 = await call_tool("{server}", "{tool1}", body={"param1": "value1"})
          result2 = await call_tool("{server}", "{tool2}", body={"param2": result1["value1"]}) # Here we need outputSchema to know value1 exists.
          print(result2) # Note in this case, we do not need outputSchema of result2 as we are not using any fields.

        The Agent MUST NOT fan out a large number of concurrent calls to the same MCP server.
        Every call goes over one bridge request to the host and then to that server, so a wide
        asyncio.gather is slower than it looks and can trip the server's own rate limits.
        The Agent MUST call sequentially, or bound concurrency to a few calls at a time.

           Code:  # Never do this for a large list.
                  results = await asyncio.gather(*[call_tool("{server}", "{tool_a}", body={"id": i}) for i in ids])

                  # Do this instead.
                  limit = asyncio.Semaphore(4)
                  async def fetch(i):
                      async with limit:
                          return await call_tool("{server}", "{tool_a}", body={"id": i})
                  results = await asyncio.gather(*[fetch(i) for i in ids])
        `;

    const antiPatterns = dedent`
        The Agent MUST NOT use Code Mode just to print the full raw response of a tool. The Agent MUST call the tool directly in this case, there are other mechanisms in place to ensure
        large tool call outputs are not loaded in context.
        
        The Agent must not use Code Mode in the following patterns:
        from mcp_client import call_tool
        import json
        result = await call_tool("{server}", "{tool}", body={"param1": "value1"})
        print(result) # Never do this. Call tool without Code Mode.
        print(json.dumps(result, ...)) # Never do this. Call tool without Code Mode.
        print(result["a"][:100]) # Never do this. Call tool without Code Mode.

        mcp-client call-tool {server} {tool} '{"param":"value"}' > data && cat data # Never do this. Call tool without Code Mode.
        `;

    builder.addSection(SANDBOX_MCP_REMINDER_TAG, [usage, CODE_MODE_APPROVAL_GUIDANCE, antiPatterns].join('\n\n'));
  }

  private get requiredSandboxInfo(): SandboxInfo {
    if (!this.existingSandboxInfo) {
      throw new Error('Sandbox info not available');
    }
    return this.existingSandboxInfo;
  }

  private clearExistingSandbox(): void {
    this.existingSandboxInfo = undefined;
    this.pendingSandboxInfo = undefined;
    this.sandboxCreationPromise = undefined;
    this.sandboxInitPromise = undefined;
    this.mcpClientInstall = undefined;
  }

  private async ensureSandboxCreated(): Promise<{
    sandboxInfo: SandboxInfo;
    sandboxCreated: SandboxInfo | undefined;
  }> {
    this.assertNotStopped();
    if (this.existingSandboxInfo) {
      return { sandboxInfo: this.existingSandboxInfo, sandboxCreated: undefined };
    }
    // Provider returns a raw id; persist the fancy `v1:type:raw` session id.
    // onAllocated publishes the id before create finishes setup so stop() can reach in-flight init.
    this.sandboxCreationPromise ??= this.provider
      .createSandbox(this.environment, {
        onAllocated: (rawId: string) => {
          this.pendingSandboxInfo = {
            sandbox_id: formatSandboxId({ providerType: this.provider.type, rawId }),
          };
          if (this.stopped) {
            void this.provider.stop?.(rawId);
          }
        },
      })
      .then(({ sandboxId }) => ({
        sandbox_id: formatSandboxId({ providerType: this.provider.type, rawId: sandboxId }),
      }))
      .catch((e: unknown) => {
        this.sandboxCreationPromise = undefined;
        this.pendingSandboxInfo = undefined;
        throw e;
      });

    const sandboxInfo = await this.sandboxCreationPromise;
    this.pendingSandboxInfo = undefined;
    if (this.stopped) {
      // stop() ran before this sandbox's id was known, or only marked pending; stop again here so
      // a cancel does not leave a sandbox that finished create after the first stop attempt.
      await this.stopCreatedSandbox(sandboxInfo);
      this.assertNotStopped();
    }
    // Concurrent callers may both await the same creation promise; only the first
    // should report sandboxCreated. Read through a method so TS does not keep the
    // pre-await "undefined" narrowing on the field.
    const raced = this.peekExistingSandboxInfo();
    if (raced !== undefined) {
      return { sandboxInfo: raced, sandboxCreated: undefined };
    }
    this.existingSandboxInfo = sandboxInfo;
    return { sandboxInfo, sandboxCreated: sandboxInfo };
  }

  private assertNotStopped(): void {
    if (this.stopped) {
      throw new Error('Sandbox was stopped when the turn ended');
    }
  }

  /**
   * Provider calls after readiness must see stop() too: ensureSandboxCreated alone is not enough
   * when stop lands between init and exec/upload. If stop won the race during the call, stop the
   * backend again (resolver single-flight may have already finished the first stop) and refuse.
   */
  private async execOnProvider(params: SandboxExecParams): Promise<ExecResult> {
    this.assertNotStopped();
    let result: ExecResult;
    try {
      result = await this.provider.exec(params);
    } finally {
      await this.restopIfStopped(params.sandboxId);
    }
    this.assertNotStopped();
    return result;
  }

  private async uploadOnProvider(params: { sandboxId: string; remotePath: string; content: Buffer }): Promise<void> {
    this.assertNotStopped();
    try {
      await this.provider.uploadFile(params);
    } finally {
      await this.restopIfStopped(params.sandboxId);
    }
    this.assertNotStopped();
  }

  private async restopIfStopped(sandboxId: string): Promise<void> {
    if (!this.stopped) {
      return;
    }
    try {
      await this.provider.stop?.(sandboxId);
    } catch (e) {
      this.logger.warn('Could not re-stop the sandbox after work raced a stop', extractErrorLogFields(e));
    }
  }

  private peekExistingSandboxInfo(): SandboxInfo | undefined {
    return this.existingSandboxInfo;
  }

  /** Same-type missing remote/local root: drop the stale id and create a new fancy id. */
  private async recreateAfterUnavailable(): Promise<{
    sandboxInfo: SandboxInfo;
    sandboxCreated: SandboxInfo;
  }> {
    this.clearExistingSandbox();
    const created = await this.ensureSandboxCreated();
    if (created.sandboxCreated === undefined) {
      throw new Error('Sandbox recreate did not create a new sandbox');
    }
    return { sandboxInfo: created.sandboxInfo, sandboxCreated: created.sandboxCreated };
  }

  /**
   * Create or reattach, then init. A missing same-type sandbox throws
   * `SandboxNotAvailableError` from the provider; reattach then recreates.
   */
  private async ensureReadySandbox(): Promise<{
    sandboxInfo: SandboxInfo;
    sandboxCreated: SandboxInfo | undefined;
  }> {
    const first = await this.ensureSandboxCreated();
    try {
      await this.ensureSandboxInitialized();
      return first;
    } catch (error) {
      if (!(error instanceof SandboxNotAvailableError) || first.sandboxCreated !== undefined) {
        throw error;
      }
      const recreated = await this.recreateAfterUnavailable();
      await this.ensureSandboxInitialized();
      return recreated;
    }
  }

  /**
   * Brackets one exec so Code Mode can attribute the script's bridged calls to it, and so
   * anything the script left waiting on approval is released when the script is gone.
   */
  private async runExec(input: SandboxExecInput, context?: ToolCallContext): Promise<CallToolResponse> {
    // Every exec comes from a model tool call. Without its ids a gated script has no thread to
    // raise its card in.
    if (context === undefined) {
      throw new Error('Sandbox exec requires a tool call id and a thread id');
    }
    // LocalToolMCP has no deny handling of its own, so a command the user refused would otherwise run.
    if (context.approvalDecision?.status === 'deny') {
      const reason = context.approvalDecision.reason ?? 'no reason provided';
      return toolResultResponse({
        text: JSON.stringify({ error: `User denied tool call: ${reason}` }),
        isError: true,
      });
    }
    const { toolCallId: sandboxToolCallId, threadId } = context;
    this.codeModeDispatcher?.beginExec({
      sandboxToolCallId,
      threadId,
      approvals: this.codeModeApprovalBroker ?? null,
    });
    try {
      return await this.handleExec(input, sandboxToolCallId);
    } finally {
      this.codeModeDispatcher?.endExec(sandboxToolCallId);
    }
  }

  private async handleExec(input: SandboxExecInput, sandboxToolCallId: string): Promise<CallToolResponse> {
    let sandboxInfo: SandboxInfo;
    let sandboxCreated: SandboxInfo | undefined;
    try {
      ({ sandboxInfo, sandboxCreated } = await this.ensureReadySandbox());
    } catch (e) {
      this.logger.error('Sandbox initialization failed', {
        ...extractErrorLogFields(e),
        reportable_error: { error: e },
      });
      const message = e instanceof Error ? e.message : 'Sandbox initialization failed';
      const fallback = this.existingSandboxInfo;
      return toolResultResponse({
        text: `Sandbox initialization failed: ${message}`,
        isError: true,
        overrides: {
          sandboxCreated: Boolean(fallback),
          ...(fallback !== undefined ? { sandboxInfo: fallback } : {}),
        },
      });
    }
    // stop() may have landed after create/init; do not start Code Mode or exec on a stopped handle.
    this.assertNotStopped();
    const sandboxCreatedFlag = Boolean(sandboxCreated);
    const rawId = this.providerSandboxId(sandboxInfo.sandbox_id);
    const codeModeEnv = await this.ensureCodeModeStarted(rawId);
    const mcpClientEnv = injectMCPClientEnv({
      env: input.env,
      mcpServers: this.buildMcpServersEnvelope(),
      codeModeEnv,
      mcpClientInstall: this.mcpClientInstall,
      sandboxToolCallId,
    });
    const gitAuthEnv =
      this.resolvedGitCredentialsContent !== null
        ? buildGitCredentialHelperEnv(this.provider.getGitCredentialsPath(rawId))
        : {};
    const env = { ...mcpClientEnv, ...gitAuthEnv };

    try {
      const result = await this.execOnProvider({
        sandboxId: rawId,
        command: input.command,
        cwd: input.cwd,
        env,
        timeoutSeconds: this.execTimeoutSeconds,
      });

      return {
        result: {
          content: [{ type: 'text', text: JSON.stringify(result) }],
          isError: !result.success,
        },
        newConnectionInfo: undefined,
        sandboxCreated: sandboxCreatedFlag,
        sandboxInfo,
      };
    } catch (error) {
      if (!(error instanceof SandboxNotAvailableError) || sandboxCreated !== undefined) {
        throw error;
      }
      const recreated = await this.recreateAfterUnavailable();
      await this.ensureSandboxInitialized();
      const recreatedRawId = this.providerSandboxId(recreated.sandboxInfo.sandbox_id);
      const retryCodeModeEnv = await this.ensureCodeModeStarted(recreatedRawId);
      const retryEnv = {
        ...injectMCPClientEnv({
          env: input.env,
          mcpServers: this.buildMcpServersEnvelope(),
          codeModeEnv: retryCodeModeEnv,
          mcpClientInstall: this.mcpClientInstall,
          sandboxToolCallId,
        }),
        ...(this.resolvedGitCredentialsContent !== null
          ? buildGitCredentialHelperEnv(this.provider.getGitCredentialsPath(recreatedRawId))
          : {}),
      };
      const retryResult = await this.execOnProvider({
        sandboxId: recreatedRawId,
        command: input.command,
        cwd: input.cwd,
        env: retryEnv,
        timeoutSeconds: this.execTimeoutSeconds,
      });
      return {
        result: {
          content: [{ type: 'text', text: JSON.stringify(retryResult) }],
          isError: !retryResult.success,
        },
        newConnectionInfo: undefined,
        sandboxCreated: true,
        sandboxInfo: recreated.sandboxInfo,
      };
    }
  }

  async getToolResultDumpDir(): Promise<{ dir: string; sandboxCreated: SandboxInfo | undefined }> {
    const { sandboxCreated, sandboxInfo } = await this.ensureSandboxCreated();
    const dir = this.provider.getToolResultDumpDir(this.providerSandboxId(sandboxInfo.sandbox_id)).replace(/\/+$/, '');
    return { dir, sandboxCreated };
  }

  /**
   * Saves a user's file as `{id}-{name}` under the uploads dir, so files with the same name do not overwrite each
   * other. `name` can be any name; it is made safe first.
   */
  async uploadFile(input: { id: string; name: string; source: FileSource }): Promise<SandboxStoredFile> {
    const { id, name, source } = input;
    if (!isSafeFileName(id)) {
      throw new Error(`Invalid file id: ${id}`);
    }
    const fileName = toSafeFileName(name, { prefix: `${id}-` });
    const { sandboxCreated, sandboxInfo } = await this.ensureReadySandbox();
    const sandboxId = this.providerSandboxId(sandboxInfo.sandbox_id);
    const filePath = join(this.provider.getFileUploadsDir(sandboxId), fileName);
    if (source.type === 'bytes') {
      await this.uploadOnProvider({ sandboxId, remotePath: filePath, content: source.content });
    } else {
      await this.downloadFile({ sandboxId, filePath, url: source.url });
    }
    return { filePath, ...(sandboxCreated && { sandboxCreated }) };
  }

  /** The URL is passed through env to keep it out of the command. A failed download leaves no partial file. */
  private async downloadFile(input: { sandboxId: string; filePath: string; url: string }): Promise<void> {
    const { sandboxId, filePath, url } = input;
    const path = shellEscape(filePath);
    ensureExecSuccess(
      await this.execOnProvider({
        sandboxId,
        // --globoff keeps brackets and braces literal.
        command: `curl -fsSL --retry 1 --globoff -o ${path} "$TFG_FILE_URL" || { rm -f ${path}; exit 1; }`,
        env: { TFG_FILE_URL: url },
        timeoutSeconds: USER_FILE_DOWNLOAD_TIMEOUT_SECONDS,
      }),
    );
  }

  async writeToolResultDump(input: {
    fileName: string;
    content: Buffer;
    sourceTool?: MappedMCPTool | undefined;
  }): Promise<SandboxStoredFile> {
    validateNoPathTraversal(input.fileName);
    const { dir, sandboxCreated: dumpDirCreated } = await this.getToolResultDumpDir();
    const ready = await this.ensureReadySandbox();
    const filePath = join(dir, input.fileName);
    await this.uploadOnProvider({
      sandboxId: this.providerSandboxId(ready.sandboxInfo.sandbox_id),
      remotePath: filePath,
      content: input.content,
    });
    const sandboxCreated = dumpDirCreated ?? ready.sandboxCreated;
    return { filePath, ...(sandboxCreated && { sandboxCreated }) };
  }

  /**
   * Measures the file at `path`, or every regular file under it when it is a directory (size + sha256);
   * symlinks and special files are skipped.
   */
  async gatherArtifactDirMetadata(path: string): Promise<ArtifactTransferRun<ArtifactDirMetadata>> {
    return this.runArtifactTransferScript({
      schema: ArtifactDirMetadataSchema,
      command: paths => buildArtifactMetadataCommand({ ...paths, path }),
      requestFile: undefined,
      env: undefined,
      timeoutSeconds: ARTIFACT_METADATA_EXEC_TIMEOUT_SECONDS,
    });
  }

  /**
   * Uploads files to presigned URLs from the sandbox. The request file holds the URLs; it is
   * deleted when the script reads it and again after the run.
   */
  async uploadArtifactFiles(input: {
    requestId: string;
    request: ArtifactUploadRequest;
  }): Promise<ArtifactTransferRun<ArtifactUploadResult>> {
    return this.runArtifactTransferScript({
      schema: ArtifactUploadResultSchema,
      requestFile: ({ artifactsDir }) => ({
        remotePath: artifactUploadRequestPath({ artifactsDir, requestId: input.requestId }),
        content: buildArtifactUploadRequestFile(input.request),
      }),
      command: ({ scriptPath, artifactsDir }) =>
        buildArtifactRequestCommand({
          scriptPath,
          mode: 'upload',
          requestPath: artifactUploadRequestPath({ artifactsDir, requestId: input.requestId }),
        }),
      env: undefined,
      timeoutSeconds: ARTIFACT_UPLOAD_EXEC_TIMEOUT_SECONDS,
    });
  }

  /**
   * Downloads files from presigned URLs into `downloads/{artifactId}` under the sandbox's artifacts dir,
   * replacing any earlier pull of that artifact only once every file has downloaded. The URLs are passed only
   * through the exec's env; the request file is deleted when the script reads it and again after the run.
   */
  async downloadArtifactFiles(input: {
    requestId: string;
    artifactId: string;
    request: ArtifactDownloadRequest;
  }): Promise<ArtifactTransferRun<ArtifactDownloadResult>> {
    const { requestId, artifactId, request } = input;
    const prepare = ({ artifactsDir }: ArtifactTransferPaths) =>
      buildArtifactDownloadRequest({
        requestId,
        basePath: artifactPullDir({ artifactsDir, artifactId }),
        stagingPath: artifactPullStagingDir({ artifactsDir, artifactId, requestId }),
        request,
      });
    return this.runArtifactTransferScript({
      schema: ArtifactDownloadResultSchema,
      requestFile: paths => ({
        remotePath: artifactDownloadRequestPath({ artifactsDir: paths.artifactsDir, requestId }),
        content: prepare(paths).content,
      }),
      command: ({ scriptPath, artifactsDir }) =>
        buildArtifactRequestCommand({
          scriptPath,
          mode: 'download',
          requestPath: artifactDownloadRequestPath({ artifactsDir, requestId }),
          urlsEnvVar: artifactDownloadUrlsEnvVar(requestId),
          stagingPath: artifactPullStagingDir({ artifactsDir, artifactId, requestId }),
        }),
      env: paths => prepare(paths).env,
      timeoutSeconds: ARTIFACT_DOWNLOAD_EXEC_TIMEOUT_SECONDS,
    });
  }

  private async runArtifactTransferScript<T>(input: {
    schema: z.ZodType<T>;
    requestFile: ((paths: ArtifactTransferPaths) => { remotePath: string; content: Buffer }) | undefined;
    command: (paths: ArtifactTransferPaths) => string;
    env: ((paths: ArtifactTransferPaths) => Record<string, string>) | undefined;
    timeoutSeconds: number;
  }): Promise<ArtifactTransferRun<T>> {
    const { sandboxInfo, sandboxCreated } = await this.ensureReadySandbox();
    this.assertNotStopped();
    const created = sandboxCreated !== undefined;
    try {
      const result = await this.execArtifactTransferScript({
        ...input,
        sandboxId: this.providerSandboxId(sandboxInfo.sandbox_id),
      });
      return { result, sandboxInfo, sandboxCreated: created };
    } catch (error) {
      throw new ArtifactTransferError({ sandboxInfo, sandboxCreated: created, cause: error });
    }
  }

  private async execArtifactTransferScript<T>(input: {
    sandboxId: string;
    schema: z.ZodType<T>;
    requestFile: ((paths: ArtifactTransferPaths) => { remotePath: string; content: Buffer }) | undefined;
    command: (paths: ArtifactTransferPaths) => string;
    env: ((paths: ArtifactTransferPaths) => Record<string, string>) | undefined;
    timeoutSeconds: number;
  }): Promise<T> {
    const { sandboxId } = input;
    const paths: ArtifactTransferPaths = {
      scriptPath: this.provider.getArtifactTransferPath(sandboxId),
      artifactsDir: this.provider.getArtifactsDir(sandboxId),
    };
    const requestFile = input.requestFile?.(paths);
    if (requestFile !== undefined) {
      await this.uploadOnProvider({ sandboxId, ...requestFile });
    }
    const run = await this.execOnProvider({
      sandboxId,
      command: input.command(paths),
      env: input.env?.(paths),
      timeoutSeconds: input.timeoutSeconds,
    });
    if (!run.success) {
      throw new Error(run.error);
    }
    if (Buffer.byteLength(run.response.result, 'utf-8') > ARTIFACT_TRANSFER_MAX_OUTPUT_BYTES) {
      throw new Error(`artifact transfer output exceeds ${String(ARTIFACT_TRANSFER_MAX_OUTPUT_BYTES)} bytes`);
    }
    // Exit 1 still prints a result (reading the dir or a transfer failed); anything else is a script error.
    if (run.response.exitCode !== 0 && run.response.exitCode !== 1) {
      throw new Error(`artifact transfer failed (exit code ${String(run.response.exitCode)}): ${run.response.result}`);
    }
    let output: unknown;
    try {
      output = JSON.parse(run.response.result);
    } catch (e) {
      throw new Error(`artifact transfer returned invalid output: ${run.response.result}`, { cause: e });
    }
    return input.schema.parse(output);
  }

  /**
   * Upload the MCP client and artifact transfer scripts to the sandbox on the first tool call.
   * The sandbox filesystem is persistent within a session, so this only needs to run once.
   */
  private async ensureSandboxInitialized(): Promise<void> {
    this.sandboxInitPromise ??= this.initSandboxEnvironment().catch((e: unknown) => {
      this.sandboxInitPromise = undefined;
      throw e;
    });
    await this.sandboxInitPromise;
  }

  private async writeGitCredentials(): Promise<void> {
    const sandboxId = this.providerSandboxId(this.requiredSandboxInfo.sandbox_id);
    const credentialsPath = this.provider.getGitCredentialsPath(sandboxId);
    const result = await this.execOnProvider({
      sandboxId,
      command: buildSyncGitCredentialsCommand(this.resolvedGitCredentialsContent, credentialsPath),
    });
    ensureExecSuccess(result);
  }

  private async initSandboxEnvironment(): Promise<void> {
    const sandboxId = this.providerSandboxId(this.requiredSandboxInfo.sandbox_id);
    const fileUploadsDir = this.provider.getFileUploadsDir(sandboxId);
    const skillsDir = this.provider.getSkillsDir(sandboxId);
    const toolResultDumpDir = this.provider.getToolResultDumpDir(sandboxId);
    const artifactsDownloadsDir = artifactDownloadsDir(this.provider.getArtifactsDir(sandboxId));

    this.logger.info(
      'Uploading MCP client and artifact transfer scripts and preparing skills and artifacts directories in sandbox',
    );

    this.mcpClientInstall = this.codeModeTransport?.getClientInstall({ sandboxId });
    const install = this.mcpClientInstall;

    const dirs = [
      shellEscape(fileUploadsDir),
      shellEscape(toolResultDumpDir),
      shellEscape(skillsDir),
      shellEscape(artifactsDownloadsDir),
    ];
    if (install !== undefined) {
      const { pythonPath, binDir } = mcpClientLayout(install.remotePath);
      dirs.push(shellEscape(pythonPath));
      // Layout bin is only for providers that put that dir on PATH (no image-PATH symlink).
      if (install.pathBinSymlink === undefined) {
        dirs.push(shellEscape(binDir));
      }
    }
    ensureExecSuccess(await this.execOnProvider({ sandboxId, command: `mkdir -p ${dirs.join(' ')}` }));

    await this.uploadOnProvider({
      sandboxId,
      remotePath: this.provider.getArtifactTransferPath(sandboxId),
      content: Buffer.from(sandboxScripts.artifactTransfer, 'utf-8'),
    });

    const initSteps: string[] = [];
    if (install !== undefined) {
      await this.uploadOnProvider({
        sandboxId,
        remotePath: install.remotePath,
        content: Buffer.from(install.content, 'utf-8'),
      });
      initSteps.push(`chmod 0555 ${shellEscape(install.remotePath)}`);
      if (install.pathBinSymlink !== undefined) {
        initSteps.push(`ln -sf ${shellEscape(install.remotePath)} ${shellEscape(install.pathBinSymlink)}`);
      } else {
        // Link target is relative to binDir (`mcp-client/mcp_client.py` from `mcp-client/bin`
        // would resolve to `mcp-client/bin/mcp-client/mcp_client.py`).
        const { binDir, binLink } = mcpClientLayout(install.remotePath);
        initSteps.push(`ln -sf ${shellEscape(relative(binDir, install.remotePath))} ${shellEscape(binLink)}`);
      }
    }

    // Fold skill installation into this single init exec. The mounter returns a declarative
    // command + env + timeout; runs even when empty so existing skills are cleaned up.
    const skillInit = this.skillMounter?.getSandboxInit({
      skillsDir,
      skillDownloaderPath: this.provider.getSkillDownloaderPath(sandboxId),
    });
    if (skillInit) {
      for (const upload of skillInit.uploads) {
        await this.uploadOnProvider({
          sandboxId,
          remotePath: upload.remotePath,
          content: upload.content,
        });
      }
      initSteps.push(skillInit.command);
    }

    if (initSteps.length > 0) {
      ensureExecSuccess(
        await this.execOnProvider({
          sandboxId,
          command: initSteps.join(' && '),
          env: skillInit?.env,
          timeoutSeconds: skillInit?.timeoutSeconds,
        }),
      );
    }

    this.logger.info(
      install === undefined
        ? `Sandbox initialized: skills dir ${skillsDir}`
        : `Sandbox initialized: MCP client at ${install.remotePath}; skills dir ${skillsDir}`,
    );

    await this.writeGitCredentials();
  }

  /**
   * Lazily start Code Mode transport. Single-flight and idempotent inside the transport.
   * Skipped when code mode was never configured. Connect failures resolve to `undefined`
   * (no Code Mode env for that exec); mcp_client then errors at call time — no HTTPS fallback.
   */
  private async ensureCodeModeStarted(sandboxId: string): Promise<Record<string, string> | undefined> {
    const dispatcher = this.codeModeDispatcher;
    const transport = this.codeModeTransport;
    if (dispatcher === undefined || transport === undefined) {
      return undefined;
    }
    try {
      const { env } = await transport.start({
        codeModeDispatcher: dispatcher,
        sandboxId,
        requestTimeoutSeconds: this.requestTimeoutSeconds,
      });
      return env;
    } catch (e) {
      // Connect-level errors are not sticky: transport clears its session so a later exec may retry.
      this.logger.error('Code Mode transport start failed', {
        ...extractErrorLogFields(e),
        sandboxId,
        reportable_error: { error: e, extra: { sandboxId } },
      });
      return undefined;
    }
  }

  /**
   * Stops the sandbox itself, killing anything it is still running. Unlike close(), which
   * only releases this process's Code Mode handle, this reaches the backend. Calls made on
   * this handle afterwards are refused, so a stop that lands before a command starts still
   * holds. A sandbox still being created is stopped by its creator once it exists. A later
   * turn builds a new handle and resumes the sandbox normally.
   */
  async stop(): Promise<void> {
    this.stopped = true;
    const info = this.existingSandboxInfo ?? this.pendingSandboxInfo;
    if (info === undefined) {
      return;
    }
    await this.provider.stop?.(this.providerSandboxId(info.sandbox_id));
  }

  private async stopCreatedSandbox(sandboxInfo: SandboxInfo): Promise<void> {
    try {
      await this.provider.stop?.(this.providerSandboxId(sandboxInfo.sandbox_id));
    } catch (e) {
      this.logger.warn('Could not stop a sandbox created during a stop', extractErrorLogFields(e));
    }
  }

  // Tears down per-Sandbox Code Mode resources. Dispatcher close first (in-flight requests get
  // source: transport), then transport.stop() — always safe whether start succeeded, failed, or never ran.
  async close(): Promise<void> {
    this.codeModeApprovalBroker?.close();
    this.codeModeApprovalBroker = undefined;
    this.codeModeDispatcher?.close();
    this.codeModeDispatcher = undefined;
    const transport = this.codeModeTransport;
    this.codeModeTransport = undefined;
    if (transport === undefined) {
      return;
    }
    try {
      await transport.stop();
    } catch (e) {
      this.logger.warn('Error stopping Code Mode transport', extractErrorLogFields(e));
    }
  }
}
