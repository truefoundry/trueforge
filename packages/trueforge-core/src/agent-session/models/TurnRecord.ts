import type { ApprovalDecisionDeny, MCPServerInitInfo } from '../../core/events/schema';
import type { AgentThreadSnapshot } from '../../core/runtime/AgentThread.types';
import type { SandboxInfo } from '../../core/sandbox/Sandbox';
import type { LegacyTurnInputItem, TurnMetricsCheckpoint, TurnState } from '../schemas/turn';

/** Root thread id for every session. */
export const MAIN_THREAD_ID = 'main';

/** What a turn does where it would otherwise pause for the user. An absent or null field pauses. {@link TurnSnapshot} lists each field. */
export interface UserInputPolicy {
  /** Denies an approval request without asking anyone. */
  approval_auto_response?: ApprovalDecisionDeny | null;
  /** Denies a call to an MCP server that needs OAuth, without asking anyone to sign in. */
  mcp_auth_auto_response?: ApprovalDecisionDeny | null;
  /** Whether the agent gets the `ask_user_question` tool, when its spec enables it. */
  ask_user_questions?: boolean | null;
}

/**
 * Public wire / store shape — JSON-friendly `Record`, not `Map`, so every
 * backend can persist it directly. In-process runtime may still use Map;
 * adapt at the store/Session boundary.
 * Metrics, active duration, and `running_since` are sibling keys. Readers fill them when legacy jsonb omits them.
 */
export interface TurnSnapshot extends TurnMetricsCheckpoint {
  threads: Record<string, AgentThreadSnapshot>;
  mcp_servers: Record<string, MCPServerInitInfo> | null;
  sandbox_info: SandboxInfo | null;
  // NOTE: Ensure we do not carry them forward. Create a seperate section in code for all fields
  // That are kept here to resume from pod failure later.
  approval_auto_response: ApprovalDecisionDeny | null;
  mcp_auth_auto_response: ApprovalDecisionDeny | null;
  ask_user_questions: boolean | null;
}

export interface TurnRecord<TCustom extends object = Record<string, never>> {
  turn_id: string;
  session_id: string;
  first_turn_id: string;
  /**
   * Newest-last list of recent ancestor turn ids. Writers may truncate to a
   * recent window; this need not reach the session root. Store readers that
   * need the full chain spill through older turns' own `ancestor_ids`.
   */
  ancestor_ids: string[];
  previous_turn_id: string | null;
  active_executor_id: string;
  state: TurnState;
  input: LegacyTurnInputItem[];
  snapshot: TurnSnapshot;
  /** Instant the turn was created (store domain). Wire/API serialize as ISO-8601. */
  created_at: Date;
  /** Instant the turn was last updated (store domain). Wire/API serialize as ISO-8601. */
  updated_at: Date;
  custom: TCustom | null;
}
