import dedent from 'dedent';
import { randomUUID } from 'node:crypto';
import { normalize } from 'node:path/posix';
import { ulid } from 'ulid';
import type { Logger } from 'winston';
import { z } from 'zod';
import type { ArtifactFilesMetadata } from '../../artifacts/artifactFilesMetadata';
import { ArtifactNameSchema } from '../../artifacts/artifactName';
import { artifactFilesPrefix } from '../../artifacts/artifactPath';
import type { IArtifactsProvider } from '../../artifacts/ArtifactsProvider';
import { checkArtifactPush } from '../../artifacts/pushChecks';
import { MAX_ATTACHED_ARTIFACTS } from '../../events/schema';
import type { InstructionBuilder } from '../../InstructionBuilder';
import { type CallToolResponse, toolResultResponse } from '../../mcp/IMCPServer';
import { defineTool, LocalToolMCP, type ToolDefinition } from '../../mcp/LocalToolMCP';
import type { ArtifactTransferFileResult } from '../../sandbox/artifacts/artifactTransfer';
import { ArtifactTransferError, type HarnessSandbox, type SandboxInfo } from '../../sandbox/Sandbox';
import type { AgentTracing } from '../../tracing/AgentTracing';
import { extractErrorLogFields } from '../../util/errorLogFields';
import type { AgentCapability } from '../AgentCapability';

export const ARTIFACTS_SERVER_ID = 'artifacts';
export const PUSH_ARTIFACT_TOOL_NAME = 'push_artifact';
export const PULL_ARTIFACT_TOOL_NAME = 'pull_artifact';
export const LIST_ARTIFACTS_TOOL_NAME = 'list_artifacts';
export const UPDATE_ARTIFACT_TOOL_NAME = 'update_artifact';
const ARTIFACTS_INSTRUCTION_TAG = 'artifacts';
const LIST_ARTIFACTS_PAGE_LIMIT = 25;

const pushArtifactInputSchema = z
  .object({
    artifact_id: z.string().min(1).optional().describe('Existing artifact to update. Omit to create a new artifact.'),
    name: ArtifactNameSchema.optional().describe('Name of the new artifact. Required when artifact_id is omitted.'),
    path: z
      .string()
      .min(1)
      .describe(
        'Absolute sandbox path of the file or directory to push. For a directory, every file under it is uploaded.',
      ),
    entry_point: z
      .string()
      .min(1)
      .transform(p => normalize(p))
      .optional()
      .describe(
        'Main file, relative to the pushed directory (e.g. index.html for a web page, report.md for a report). Optional when pushing a single file.',
      ),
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

const updateArtifactInputSchema = z
  .object({
    artifact_id: z.string().min(1).describe('Artifact to update.'),
    name: ArtifactNameSchema.describe('New name of the artifact.'),
  })
  .strict();

type UpdateArtifactInput = z.infer<typeof updateArtifactInputSchema>;

function buildArtifactsInstruction(builder: InstructionBuilder): void {
  builder.addSection(
    ARTIFACTS_INSTRUCTION_TAG,
    dedent`
      The Agent has system tools, ${PUSH_ARTIFACT_TOOL_NAME}, ${PULL_ARTIFACT_TOOL_NAME}, ${LIST_ARTIFACTS_TOOL_NAME} and ${UPDATE_ARTIFACT_TOOL_NAME}, for artifacts: named files or sets of files (e.g. a report, document, web page, dashboard or dataset) that outlive the sandbox, so the user can open, share and come back to them later. ${PUSH_ARTIFACT_TOOL_NAME} saves a sandbox file or directory as an artifact; ${PULL_ARTIFACT_TOOL_NAME} downloads the latest files of an artifact into the sandbox; ${LIST_ARTIFACTS_TOOL_NAME} lists existing artifacts the Agent can pull; ${UPDATE_ARTIFACT_TOOL_NAME} renames an artifact.

      When to use ${PUSH_ARTIFACT_TOOL_NAME}:
      - The user asks to save, keep, share, publish or export files built in the sandbox, in any words (e.g. "save this report", "share it with my team", "keep a copy"); the user does not need to say "artifact".
      - The user asks to change an existing artifact: push the updated files to its artifact_id instead of creating a new artifact.
      - Not unasked: when the Agent creates files the user may want to keep (e.g. a report or dashboard), it leaves them in the sandbox and offers to save them as an artifact.
      - Not for scratch, intermediate or temporary files.
      - A pushed artifact is private to the user until they share it from the artifact's Share menu; the Agent must not say that others can already open it.

      When to use ${PULL_ARTIFACT_TOOL_NAME}:
      - Before reading or editing files the user refers to from earlier work or attaches (e.g. "update the report", "add a chart to the dashboard"); edit the pulled copy, then push it back.

      When to use ${LIST_ARTIFACTS_TOOL_NAME}:
      - The Agent needs the artifact_id of an existing artifact it does not have, e.g. the user refers to earlier work by name or description.

      When to use ${UPDATE_ARTIFACT_TOOL_NAME}:
      - The user asks to rename an artifact, or the report, project, doc or file it holds, in any words.
      - It only renames the artifact, not the files in it. On a rename request the Agent does both: it renames the artifact with ${UPDATE_ARTIFACT_TOOL_NAME}, and renames the file the name refers to (e.g. the file of a single-file artifact, or the entry point). To rename the file, the Agent must pull the artifact if its files are not in the sandbox, rename the file in the sandbox, then push the renamed file, or the directory with its updated entry_point, to the same artifact_id.
    `,
  );
}

/** What the tool does and its limits — param details live on the Zod schema `.describe`s. */
function pushArtifactToolDescription(limits: IArtifactsProvider['limits']): string {
  return [
    'Save a sandbox file or directory as an artifact the user can open and share: a new artifact, or an update to an existing one. Returns the artifact id and name.',
    'Call it only when the user asks, in any words, to save, keep, share, publish or export files, or to change or rename an existing artifact; the user does not need to say "artifact". Never push new files unasked.',
    '',
    'Rules:',
    '- The Agent must call this tool only after creating or updating the files in the sandbox has finished; never call it in parallel with sandbox commands that create or modify those files.',
    '- To create an artifact, the Agent must omit artifact_id and set name; to update one, the Agent must set its artifact_id.',
    `- The Agent must push at most ${String(limits.max_files)} files and ${String(limits.max_total_bytes)} bytes in total; empty files are rejected.`,
    '- Symlinks and special files are skipped; a path containing a symlink is rejected.',
    '- When pushing a directory, the Agent must set entry_point to the main file the user sees first when opening the artifact (e.g. index.html for a web page, report.md for a report or data.csv for a dataset), given as a path relative to the directory.',
    "- A new artifact is private to the user until they share it from the artifact's Share menu. The Agent must not tell the user that others can already open it.",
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

const UPDATE_ARTIFACT_TOOL_DESCRIPTION =
  'Rename an artifact; files in it keep their names. When the user asks for a rename, the Agent also renames the file the name refers to (e.g. the entry point) and pushes all files of the artifact to the same artifact_id: the renamed file, or the whole directory with its updated entry_point. Returns data: the updated artifact with its id, name, created_by_subject, files_metadata (is_dir, size_bytes and entry_point), created_at and updated_at.';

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

interface ArtifactsOptions {
  provider: IArtifactsProvider;
  sandbox: Pick<HarnessSandbox, 'gatherArtifactDirMetadata' | 'uploadArtifactFiles' | 'downloadArtifactFiles'>;
  tracing: AgentTracing;
  logger: Logger;
}

class ArtifactTools extends LocalToolMCP {
  readonly name = ARTIFACTS_SERVER_ID;
  readonly displayName = 'Artifacts';
  readonly #options: ArtifactsOptions;
  readonly #tools: ToolDefinition[];
  // Capabilities are built per turn, so this counts the turn's pulls.
  #pullCount = 0;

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
      defineTool({
        name: UPDATE_ARTIFACT_TOOL_NAME,
        description: UPDATE_ARTIFACT_TOOL_DESCRIPTION,
        schema: updateArtifactInputSchema,
        handler: input => this.update(input),
      }),
    ];
  }

  protected getTools(): ToolDefinition[] {
    return this.#tools;
  }

  private async push(input: PushArtifactInput): Promise<CallToolResponse> {
    const { provider, sandbox, logger } = this.#options;
    let artifactId: string;
    let name: string;
    if (input.artifact_id !== undefined) {
      const artifact = await provider.getArtifactWithAccess({ artifact_id: input.artifact_id });
      if (artifact?.access === undefined) {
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
      const gathered = await sandbox.gatherArtifactDirMetadata(input.path);
      metadata = { sandboxInfo: gathered.sandboxInfo, sandboxCreated: gathered.sandboxCreated };
      const check = checkArtifactPush({
        path: input.path,
        metadata: gathered.result,
        entry_point: input.entry_point ?? null,
        limits: provider.limits,
      });
      if (!check.ok) {
        return failure(`Validation failed: ${check.errors.join('; ')}`, metadata);
      }

      const pushId = randomUUID();
      const rootPath = `${artifactFilesPrefix({ tenant_id: provider.tenantId, artifact_id: artifactId })}${pushId}`;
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
        request: { base_path: check.base_path, files },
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
        entry_point: check.entry_point,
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
        text: JSON.stringify({ artifact_id: artifactId, name }),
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
    if (artifact?.access === undefined) {
      return failure(`Artifact not found: ${input.artifact_id}`, undefined);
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

  private async update(input: UpdateArtifactInput): Promise<CallToolResponse> {
    const { provider, logger } = this.#options;
    try {
      const artifact = await provider.getArtifactWithAccess({ artifact_id: input.artifact_id });
      if (artifact?.access === undefined) {
        return failure(`Artifact not found: ${input.artifact_id}`, undefined);
      }
      if (artifact.access !== 'write') {
        return failure('User does not have access to update this artifact.', undefined);
      }
      const updated = await provider.updateArtifact({ artifact_id: input.artifact_id, name: input.name });
      if (updated === undefined) {
        return failure(`Artifact not found: ${input.artifact_id}`, undefined);
      }
      return toolResultResponse({ text: JSON.stringify({ data: updated }) });
    } catch (error) {
      logger.error('update_artifact failed', { ...extractErrorLogFields(error), reportable_error: { error } });
      return failure(`Update failed: ${error instanceof Error ? error.message : String(error)}`, undefined);
    }
  }
}

/** Root-thread artifact tools; mounted only when the turn has a sandbox and the host an artifacts provider. */
export function artifacts(options: ArtifactsOptions): AgentCapability {
  return { systemToolSets: [new ArtifactTools(options)], instructionBuilders: [buildArtifactsInstruction] };
}
