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
import type { InstructionBuilder } from '../../InstructionBuilder';
import { type CallToolResponse, toolResultResponse } from '../../mcp/IMCPServer';
import { defineTool, LocalToolMCP, type ToolDefinition } from '../../mcp/LocalToolMCP';
import { ArtifactTransferError, type HarnessSandbox, type SandboxInfo } from '../../sandbox/Sandbox';
import type { AgentTracing } from '../../tracing/AgentTracing';
import { extractErrorLogFields } from '../../util/errorLogFields';
import type { AgentCapability } from '../AgentCapability';

export const ARTIFACTS_SERVER_ID = 'artifacts';
export const PUSH_ARTIFACT_TOOL_NAME = 'push_artifact';
const ARTIFACTS_INSTRUCTION_TAG = 'artifacts';
const UPLOAD_CONCURRENCY = 4;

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

function buildArtifactsInstruction(builder: InstructionBuilder): void {
  builder.addSection(
    ARTIFACTS_INSTRUCTION_TAG,
    dedent`
      The Agent has a system tool, ${PUSH_ARTIFACT_TOOL_NAME}, that saves files built in the sandbox as an artifact: a named set of files (e.g. a report, web page or dashboard) the user can open later.

      When to use it:
      - The user asks to save, publish or share files built in the sandbox.
      - The user asks to change an artifact pushed earlier: the Agent should push the updated files to its artifact_id instead of creating a new artifact.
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

type SandboxMetadata = { sandboxInfo: SandboxInfo; sandboxCreated: boolean } | undefined;

function failure(error_message: string, sandbox: SandboxMetadata): CallToolResponse {
  return toolResultResponse({ text: JSON.stringify({ error_message }), isError: true, overrides: sandbox });
}

interface ArtifactsOptions {
  provider: IArtifactsProvider;
  sandbox: Pick<HarnessSandbox, 'gatherArtifactDirMetadata' | 'uploadArtifactFiles'>;
  tracing: AgentTracing;
  logger: Logger;
}

class ArtifactTools extends LocalToolMCP {
  readonly name = ARTIFACTS_SERVER_ID;
  readonly displayName = 'Artifacts';
  readonly #options: ArtifactsOptions;
  readonly #tools: ToolDefinition[];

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
      const artifactAccess = await provider.getArtifactAccess({ artifact_id: input.artifact_id });
      if (artifactAccess === undefined) {
        return failure(`Artifact not found: ${input.artifact_id}`, undefined);
      }
      if (artifactAccess.access !== 'write') {
        return failure('User does not have access to push to this artifact.', undefined);
      }
      artifactId = input.artifact_id;
      name = artifactAccess.name;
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
        request: { concurrency: UPLOAD_CONCURRENCY, base_path: input.dir, files },
      });
      if (!uploaded.result.success) {
        const failed = uploaded.result.files
          .filter(f => f.error !== null || f.status === null || f.status >= 300)
          .map(f => `${f.path}: ${f.error ?? `HTTP ${String(f.status)}`}`);
        return failure(`Upload failed: ${failed.join('; ')}`, metadata);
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
      const sandbox =
        metadata ??
        (error instanceof ArtifactTransferError
          ? { sandboxInfo: error.sandboxInfo, sandboxCreated: error.sandboxCreated }
          : undefined);
      return failure(`Push failed: ${error instanceof Error ? error.message : String(error)}`, sandbox);
    }
  }
}

/** Root-thread `push_artifact`; mounted only when the turn has a sandbox and the host an artifacts provider. */
export function artifacts(options: ArtifactsOptions): AgentCapability {
  return { systemToolSets: [new ArtifactTools(options)], instructionBuilders: [buildArtifactsInstruction] };
}
