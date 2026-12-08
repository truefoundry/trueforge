import dedent from 'dedent';
import { randomUUID } from 'node:crypto';
import { normalize } from 'node:path/posix';
import { ulid } from 'ulid';
import type { Logger } from 'winston';
import { z } from 'zod';
import type { ArtifactFilesMetadata } from '../../artifacts/artifactFilesMetadata';
import { ArtifactNameSchema } from '../../artifacts/artifactName';
import type { IArtifactsProvider } from '../../artifacts/ArtifactsProvider';
import { checkArtifactPush } from '../../artifacts/pushChecks';
import { MAX_ATTACHED_ARTIFACTS } from '../../events/schema';
import type { InstructionBuilder } from '../../InstructionBuilder';
import type { InternalEnrichedToolCall } from '../../llm/LLMTypes';
import { type CallToolResponse, toolResultResponse } from '../../mcp/IMCPServer';
import { defineTool, LocalToolMCP, type ToolDefinition } from '../../mcp/LocalToolMCP';
import { type ContextMessage, InternalEventType } from '../../runtime/AgentThread.types';
import { isInternalSystemMessage, isLLMContextMessage } from '../../runtime/contextUtils';
import type { ArtifactTransferFileResult } from '../../sandbox/artifacts/artifactTransfer';
import { ArtifactTransferError, type HarnessSandbox, type SandboxInfo } from '../../sandbox/Sandbox';
import type { AgentTracing } from '../../tracing/AgentTracing';
import { extractErrorLogFields } from '../../util/errorLogFields';
import type { AgentCapability, JsonValue } from '../AgentCapability';
import type {
  AgentContextProcessorOutput,
  AgentThreadExecutionContext,
  PreLLMAgentContextProcessor,
} from '../AgentContextProcessor';

export const ARTIFACTS_SERVER_ID = 'artifacts';
export const PUSH_ARTIFACT_TOOL_NAME = 'push_artifact';
export const PULL_ARTIFACT_TOOL_NAME = 'pull_artifact';
export const LIST_ARTIFACTS_TOOL_NAME = 'list_artifacts';
const ARTIFACTS_INSTRUCTION_TAG = 'artifacts';
const LIST_ARTIFACTS_PAGE_LIMIT = 25;
const PULL_COUNT_STATE_KEY = 'tfy.artifacts.turn_pull_count';

const pushArtifactInputSchema = z
  .object({
    artifact_id: z.string().min(1).optional().describe('Existing artifact to update. Omit to create a new artifact.'),
    name: ArtifactNameSchema.optional().describe('Name of the new artifact. Required when artifact_id is omitted.'),
    dir: z.string().min(1).describe('Absolute sandbox directory to push. Every file under it is uploaded.'),
    entry_point: z
      .string()
      .min(1)
      .transform(p => normalize(p))
      .describe('Main file, relative to dir (e.g. index.html).'),
  })
  .strict();

type PushArtifactInput = z.infer<typeof pushArtifactInputSchema>;

const pullArtifactInputSchema = z
  .object({
    artifact_id: z.string().min(1).describe('Artifact to pull.'),
  })
  .strict();

type PullArtifactInput = z.infer<typeof pullArtifactInputSchema>;

const listArtifactsInputSchema = z
  .object({
    limit: z
      .number()
      .int()
      .min(1)
      .optional()
      .describe(
        `Page size. Omitted or above ${String(LIST_ARTIFACTS_PAGE_LIMIT)} uses ${String(LIST_ARTIFACTS_PAGE_LIMIT)}.`,
      ),
    page_token: z
      .string()
      .min(1)
      .optional()
      .describe(
        'The opaque next_page_token string returned by a previous list_artifacts call, passed unchanged. Omit for the first page.',
      ),
  })
  .strict();

type ListArtifactsInput = z.infer<typeof listArtifactsInputSchema>;

function buildArtifactsInstruction(builder: InstructionBuilder): void {
  builder.addSection(
    ARTIFACTS_INSTRUCTION_TAG,
    dedent`
      The Agent has system tools, ${PUSH_ARTIFACT_TOOL_NAME}, ${PULL_ARTIFACT_TOOL_NAME} and ${LIST_ARTIFACTS_TOOL_NAME}, for artifacts: named sets of files (e.g. a report, web page or dashboard) the user can open later. ${PUSH_ARTIFACT_TOOL_NAME} saves files built in the sandbox as an artifact; ${PULL_ARTIFACT_TOOL_NAME} downloads the latest files of an artifact into the sandbox; ${LIST_ARTIFACTS_TOOL_NAME} lists existing artifacts the Agent can pull.

      When to use ${PUSH_ARTIFACT_TOOL_NAME}:
      - The user asks to save, publish or share files built in the sandbox.
      - The user asks to change an artifact pushed earlier: the Agent should push the updated files to its artifact_id instead of creating a new artifact.

      When to use ${PULL_ARTIFACT_TOOL_NAME}:
      - The Agent needs to read or edit an existing artifact's files.

      When to use ${LIST_ARTIFACTS_TOOL_NAME}:
      - The Agent needs the artifact_id of an existing artifact it does not have, e.g. the user refers to an earlier artifact by name.
    `,
  );
}

/** What the tool does and its limits — param details live on the Zod schema `.describe`s. */
function pushArtifactToolDescription(limits: IArtifactsProvider['limits']): string {
  return [
    'Push a sandbox directory as a new artifact, or to update an existing artifact. Returns the artifact id, name and URL.',
    '',
    'Rules:',
    '- To create an artifact, the Agent must omit artifact_id and set name; to update one, the Agent must set its artifact_id.',
    `- The Agent must push at most ${String(limits.max_files)} files and ${String(limits.max_total_bytes)} bytes in total; empty files are rejected.`,
    '- Symlinks and special files are skipped.',
    '- The Agent must set entry_point to the main file the user sees first when opening the artifact (e.g. index.html for a web page or report.md for a report), given as a path relative to dir.',
  ].join('\n');
}

const PULL_ARTIFACT_TOOL_DESCRIPTION = [
  "Pull an artifact's files into its sandbox directory. Returns the downloaded_dir the files were written to and the entry_point, the main file of the artifact given as a path relative to downloaded_dir.",
  'Pulling again replaces the previously pulled copy, discarding any local edits in downloaded_dir.',
  `The Agent can pull at most ${String(MAX_ATTACHED_ARTIFACTS)} times per turn.`,
].join('\n');

/** What the tool does — param details live on the Zod schema `.describe`s. */
const LIST_ARTIFACTS_TOOL_DESCRIPTION = [
  `List artifacts the Agent can pull, most recently updated first, one page of at most limit (default and maximum ${String(LIST_ARTIFACTS_PAGE_LIMIT)}) artifacts per call.`,
  'Returns artifacts, each with its artifact_id, name, creator, files_metadata (entry_point, is_dir and total_bytes), created_at and updated_at, and next_page_token: an opaque token for the next page, or null on the last page.',
  'To read the next page, the Agent passes next_page_token unchanged as page_token; the Agent must not construct or edit a page_token. Omitting page_token returns the first page.',
].join('\n');

type SandboxMetadata = { sandboxInfo: SandboxInfo; sandboxCreated: boolean } | undefined;

function failure(error_message: string, sandbox: SandboxMetadata): CallToolResponse {
  return toolResultResponse({ text: JSON.stringify({ error_message }), isError: true, overrides: sandbox });
}

function failedTransfers(files: ArtifactTransferFileResult[]): string {
  return files
    .filter(f => f.error !== null || f.status === null || f.status >= 300)
    .map(f => `${f.path}: ${f.error ?? `HTTP ${String(f.status)}`}`)
    .join('; ');
}

function sandboxOnError(error: unknown, metadata: SandboxMetadata): SandboxMetadata {
  return (
    metadata ??
    (error instanceof ArtifactTransferError
      ? { sandboxInfo: error.sandboxInfo, sandboxCreated: error.sandboxCreated }
      : undefined)
  );
}

function isPullArtifactCall(toolCall: InternalEnrichedToolCall): boolean {
  const info = toolCall.tool_info;
  return (
    info.type === 'truefoundry-system' &&
    info.mcp_server_name === ARTIFACTS_SERVER_ID &&
    info.original_tool_name === PULL_ARTIFACT_TOOL_NAME
  );
}

/** pull_artifact calls since the last user message, i.e. in the current turn. */
function countTurnPulls(context: readonly ContextMessage[]): number {
  let count = 0;
  for (const message of [...context].reverse()) {
    if (!isLLMContextMessage(message) || isInternalSystemMessage(message)) {
      continue;
    }
    if (message.role === 'user') {
      break;
    }
    if (message.role === 'assistant') {
      count += message.tool_calls?.filter(isPullArtifactCall).length ?? 0;
    }
  }
  return count;
}

interface ArtifactsOptions {
  provider: IArtifactsProvider;
  sandbox: Pick<HarnessSandbox, 'gatherArtifactDirMetadata' | 'uploadArtifactFiles' | 'downloadArtifactFiles'>;
  tracing: AgentTracing;
  logger: Logger;
}

class ArtifactTools extends LocalToolMCP implements PreLLMAgentContextProcessor {
  readonly name = ARTIFACTS_SERVER_ID;
  readonly displayName = 'Artifacts';
  readonly #options: ArtifactsOptions;
  readonly #tools: ToolDefinition[];
  #pullCount = 0;
  #persistedPullCount = 0;

  constructor(options: ArtifactsOptions) {
    super({ tracing: options.tracing });
    this.#options = options;
    this.#tools = [
      defineTool({
        name: PUSH_ARTIFACT_TOOL_NAME,
        description: pushArtifactToolDescription(options.provider.limits),
        schema: pushArtifactInputSchema,
        handler: input => this.push(input),
      }),
      defineTool({
        name: PULL_ARTIFACT_TOOL_NAME,
        description: PULL_ARTIFACT_TOOL_DESCRIPTION,
        schema: pullArtifactInputSchema,
        handler: input => this.pull(input),
      }),
      defineTool({
        name: LIST_ARTIFACTS_TOOL_NAME,
        description: LIST_ARTIFACTS_TOOL_DESCRIPTION,
        schema: listArtifactsInputSchema,
        handler: input => this.list(input),
      }),
    ];
  }

  protected getTools(): ToolDefinition[] {
    return this.#tools;
  }

  /**
   * Before every model call the turn's earlier pulls are all in context. The count is persisted because a
   * resumed turn runs the pending tool calls before its next model call.
   */
  // eslint-disable-next-line @typescript-eslint/require-await -- async *: AsyncIterable contract; body is sync
  async *processPreLLM(
    execution: Readonly<AgentThreadExecutionContext>,
  ): AsyncGenerator<AgentContextProcessorOutput, void, unknown> {
    this.#pullCount = countTurnPulls(execution.context);
    if (this.#pullCount !== this.#persistedPullCount) {
      this.#persistedPullCount = this.#pullCount;
      yield { type: InternalEventType.CAPABILITY_STATE, key: PULL_COUNT_STATE_KEY, state: this.#pullCount };
    }
  }

  loadPullCount(state: JsonValue): void {
    if (typeof state === 'number') {
      this.#pullCount = state;
      this.#persistedPullCount = state;
    }
  }

  private async push(input: PushArtifactInput): Promise<CallToolResponse> {
    const { provider, sandbox, logger } = this.#options;
    let artifactId: string;
    let name: string;
    if (input.artifact_id !== undefined) {
      const artifact = await provider.getArtifactWithAccess({ artifact_id: input.artifact_id });
      if (artifact === undefined) {
        return failure(`Artifact not found: ${input.artifact_id}`, undefined);
      }
      if (artifact.access !== 'write') {
        return failure('User does not have access to push to this artifact.', undefined);
      }
      artifactId = input.artifact_id;
      name = artifact.name;
    } else {
      if (input.name === undefined) {
        return failure('name is required when artifact_id is omitted.', undefined);
      }
      // Only a freshly minted id may create an artifact, so an unknown caller-supplied id never does.
      artifactId = ulid().toLowerCase();
      name = input.name;
    }

    let metadata: SandboxMetadata;
    try {
      const gathered = await sandbox.gatherArtifactDirMetadata(input.dir);
      metadata = { sandboxInfo: gathered.sandboxInfo, sandboxCreated: gathered.sandboxCreated };
      const check = checkArtifactPush({
        metadata: gathered.result,
        entry_point: input.entry_point,
        limits: provider.limits,
      });
      if (!check.ok) {
        return failure(`Validation failed: ${check.errors.join('; ')}`, metadata);
      }

      const pushId = randomUUID();
      const rootPath = `artifacts/${provider.tenantId}/${artifactId}/${pushId}`;
      const keyOf = (relativePath: string) => `${rootPath}/${relativePath}`;

      const files = await Promise.all(
        check.files.map(async file => {
          const { url, headers } = await provider.objectStore.presignPut({
            relative_path: keyOf(file.relative_path),
            size_bytes: file.size_bytes,
            sha256_b64: file.sha256_b64,
          });
          return { relative_path: file.relative_path, url, headers };
        }),
      );
      const uploaded = await sandbox.uploadArtifactFiles({
        requestId: pushId,
        request: { base_path: input.dir, files },
      });
      if (!uploaded.result.success) {
        return failure(`Upload failed: ${failedTransfers(uploaded.result.files)}`, metadata);
      }

      // The presigned PUTs are the only writers under this fresh prefix and S3 rejects a body that does not
      // match the signed size and sha256, so the expected keys at the expected sizes mean the approved bytes.
      const stored = new Map(
        (await provider.objectStore.listObjects({ prefix: `${rootPath}/`, single_level: false })).map(o => [
          o.relative_path,
          o.size_bytes,
        ]),
      );
      const mismatched = [
        ...check.files.filter(f => stored.get(keyOf(f.relative_path)) !== f.size_bytes).map(f => f.relative_path),
        ...(stored.size > check.files.length ? ['unexpected objects'] : []),
      ];
      if (mismatched.length > 0) {
        return failure(`Upload verification failed: ${mismatched.join(', ')}`, metadata);
      }

      // Directory when the push stored several files or a single file nested under a subfolder.
      const is_dir = stored.size > 1 || [...stored.keys()].some(key => key.slice(rootPath.length + 1).includes('/'));
      const files_metadata: ArtifactFilesMetadata = {
        entry_point: input.entry_point,
        total_bytes: check.total_bytes,
        root_path: rootPath,
        is_dir: is_dir,
      };
      const version = await provider.createVersion({
        artifact_id: artifactId,
        name: input.artifact_id === undefined ? name : null,
        files_metadata,
      });
      if (version === undefined) {
        return failure(`Artifact not found: ${artifactId}`, metadata);
      }
      return toolResultResponse({
        text: JSON.stringify({
          artifact_id: artifactId,
          name,
          // TODO: placeholder; no UI or server route serves this path yet.
          url: `/artifacts/${artifactId}`,
        }),
        overrides: metadata,
      });
    } catch (error) {
      logger.error('push_artifact failed', { ...extractErrorLogFields(error), reportable_error: { error } });
      return failure(
        `Push failed: ${error instanceof Error ? error.message : String(error)}`,
        sandboxOnError(error, metadata),
      );
    }
  }

  private async pull(input: PullArtifactInput): Promise<CallToolResponse> {
    const { provider, sandbox, logger } = this.#options;
    this.#pullCount += 1;
    if (this.#pullCount > MAX_ATTACHED_ARTIFACTS) {
      return failure(`Pull limit reached: at most ${String(MAX_ATTACHED_ARTIFACTS)} pulls per turn.`, undefined);
    }
    const artifact = await provider.getArtifactWithAccess({ artifact_id: input.artifact_id });
    if (artifact === undefined) {
      return failure(`Artifact not found: ${input.artifact_id}`, undefined);
    }
    if (artifact.access === undefined) {
      return failure('User does not have access to pull this artifact.', undefined);
    }
    const filesMetadata = artifact.latest_file_metadata;

    let metadata: SandboxMetadata;
    try {
      const prefix = `${filesMetadata.root_path}/`;
      const keys = (await provider.objectStore.listObjects({ prefix, single_level: false })).flatMap(o =>
        o.is_dir ? [] : [o.relative_path],
      );
      if (keys.length === 0) {
        return failure(`No files found for artifact: ${input.artifact_id}`, undefined);
      }
      const files = await Promise.all(
        keys.map(async key => ({
          relative_path: key.slice(prefix.length),
          url: await provider.objectStore.presignGet({ relative_path: key }),
        })),
      );
      const downloaded = await sandbox.downloadArtifactFiles({
        requestId: ulid().toLowerCase(),
        artifactId: input.artifact_id,
        request: { files },
      });
      metadata = { sandboxInfo: downloaded.sandboxInfo, sandboxCreated: downloaded.sandboxCreated };
      if (!downloaded.result.success) {
        return failure(`Download failed: ${failedTransfers(downloaded.result.files)}`, metadata);
      }
      return toolResultResponse({
        text: JSON.stringify({ entry_point: filesMetadata.entry_point, downloaded_dir: downloaded.result.base_path }),
        overrides: metadata,
      });
    } catch (error) {
      logger.error('pull_artifact failed', { ...extractErrorLogFields(error), reportable_error: { error } });
      return failure(
        `Pull failed: ${error instanceof Error ? error.message : String(error)}`,
        sandboxOnError(error, metadata),
      );
    }
  }

  private async list(input: ListArtifactsInput): Promise<CallToolResponse> {
    const { provider, logger } = this.#options;
    try {
      const listed = await provider.listArtifacts({
        limit: Math.min(input.limit ?? LIST_ARTIFACTS_PAGE_LIMIT, LIST_ARTIFACTS_PAGE_LIMIT),
        page_token: input.page_token ?? null,
      });
      if (!listed.ok) {
        return failure(
          'Invalid page_token: pass a next_page_token returned by list_artifacts, or omit it for the first page.',
          undefined,
        );
      }
      return toolResultResponse({ text: JSON.stringify(listed.page) });
    } catch (error) {
      logger.error('list_artifacts failed', { ...extractErrorLogFields(error), reportable_error: { error } });
      return failure(`List failed: ${error instanceof Error ? error.message : String(error)}`, undefined);
    }
  }
}

/** Root-thread artifact tools; mounted only when the turn has a sandbox and the host an artifacts provider. */
export function artifacts(options: ArtifactsOptions): AgentCapability {
  const tools = new ArtifactTools(options);
  return {
    systemToolSets: [tools],
    preLLMProcessors: [tools],
    instructionBuilders: [buildArtifactsInstruction],
    state: {
      key: PULL_COUNT_STATE_KEY,
      load: state => {
        tools.loadPullCount(state);
      },
    },
  };
}
