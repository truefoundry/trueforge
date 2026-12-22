import type { Logger } from 'winston';
import type { DecisionModel } from '../decision/IDecisionModel';
import type { InternalEnrichedToolCall } from '../llm/LLMTypes';
import { predicateRequest, readPredicate } from '../modelRouting/classification';
import type { ContextMessage } from '../runtime/AgentThread.types';
import { sandboxExecSchema, type ExecDecisionSandbox, type SandboxExecInput } from '../sandbox/Sandbox';
import { describeUnknownError } from '../util/errorLogFields';
import { buildExecDecisionInput, type ExecDecisionLimits } from './execDecisionInput';
import { EXEC_DECISION_QUESTION } from './question';

/** How likely the decision model thinks the pending command is safe. */
export interface ExecSafetyScore {
  probability: number;
}

/** What the gate decided about one pending `exec` call. */
export type ExecVerdict =
  | { outcome: 'run'; decision: ExecSafetyScore }
  | { outcome: 'review'; reason: string; decision: ExecSafetyScore | null };

export interface ExecApprovalGateDeps {
  /** The decision model for this turn. One call per pending `exec`. */
  classifier: () => Promise<DecisionModel>;
  /** How sure the classifier must be for a command to run without asking. */
  minConfidence: number;
  limits: ExecDecisionLimits;
  logger: Logger;
}

/**
 * Classifies each shell command the model wants to run. A command that is not clearly safe is marked as needing
 * approval, which hands it to the approval machinery the thread already has. Every failure direction - no sandbox,
 * unreadable arguments, a decision call that throws, an unusable or unsure answer - ends in review.
 */
export class ExecApprovalGate {
  private readonly logger: Logger;

  constructor(private readonly deps: ExecApprovalGateDeps) {
    this.logger = deps.logger.child({ module: 'ExecApprovalGate' });
  }

  /** A verdict per call, keyed by tool call id. Calls are classified in parallel. */
  async classify(input: {
    toolCalls: readonly InternalEnrichedToolCall[];
    context: readonly ContextMessage[];
    sandbox: ExecDecisionSandbox | undefined;
    threadId: string;
  }): Promise<Map<string, ExecVerdict>> {
    const { sandbox } = input;
    if (input.toolCalls.length === 0) {
      return new Map();
    }
    if (sandbox === undefined) {
      const unavailable: ExecVerdict = { outcome: 'review', reason: 'sandbox unavailable', decision: null };
      return new Map(input.toolCalls.map(call => [call.id, unavailable]));
    }
    const verdicts = await Promise.all(
      input.toolCalls.map(async call => {
        const verdict = await this.classifyCall({
          call,
          context: input.context,
          sandbox,
          threadId: input.threadId,
        });
        return [call.id, verdict] as const;
      }),
    );
    return new Map(verdicts);
  }

  private async classifyCall(input: {
    call: InternalEnrichedToolCall;
    context: readonly ContextMessage[];
    sandbox: ExecDecisionSandbox;
    threadId: string;
  }): Promise<ExecVerdict> {
    const startedMs = Date.now();
    const execInput = readExecInput(input.call.function.arguments);
    if (execInput === undefined) {
      return { outcome: 'review', reason: 'command arguments could not be read', decision: null };
    }
    let isTruncated: boolean | undefined;
    let verdict: ExecVerdict;
    let failure: unknown;
    try {
      const { prefix, history, pinned, files } = await buildExecDecisionInput({
        context: input.context,
        pendingCall: input.call,
        command: execInput.command,
        cwd: execInput.cwd,
        sandbox: input.sandbox,
        limits: this.deps.limits,
      });
      // A missing path is evidence for the classifier, not a reason to skip it: writes name files
      // that do not exist yet, and URL tokens are not files. A path that exists but could not be
      // read still fails closed so an unread script body cannot slip through.
      if (files.some(file => file.status === 'unreadable')) {
        verdict = { outcome: 'review', reason: 'referenced file could not be read', decision: null };
      } else {
        const classifier = await this.deps.classifier();
        const request = predicateRequest({
          input: history,
          prefix,
          pinned,
          name: EXEC_DECISION_QUESTION.name,
          instructions: EXEC_DECISION_QUESTION.instructions,
          contextLength: classifier.properties.contextLength,
        });
        isTruncated = request.isTruncated;
        const decision = await classifier.client.create(request.body, {
          metadata: {
            'tfg.thread_id': input.threadId,
            'tfg.usage_reason': 'exec_approval',
            'tfg.model_type': 'fixed',
          },
        });
        verdict = this.toVerdict(readPredicate({ decision, name: EXEC_DECISION_QUESTION.name }));
      }
    } catch (error) {
      failure = error;
      verdict = { outcome: 'review', reason: 'classification failed', decision: null };
    }
    this.logger.info('exec approval', {
      thread_id: input.threadId,
      tool_call_id: input.call.id,
      latency_ms: Date.now() - startedMs,
      input_truncated: isTruncated,
      outcome: verdict.outcome,
      ...(verdict.outcome === 'review' ? { reason: verdict.reason } : {}),
      ...(verdict.decision ?? {}),
      ...(failure === undefined ? {} : { err: describeUnknownError(failure) }),
    });
    return verdict;
  }

  private toVerdict(probability: number | undefined): ExecVerdict {
    if (probability === undefined) {
      return { outcome: 'review', reason: 'classifier gave no usable answer', decision: null };
    }
    const decision = { probability };
    if (probability < this.deps.minConfidence) {
      return { outcome: 'review', reason: 'command is not clearly safe', decision };
    }
    return { outcome: 'run', decision };
  }
}

/** The pending exec, or undefined when the model's arguments are not readable as one. */
function readExecInput(args: string): SandboxExecInput | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(args);
  } catch {
    return undefined;
  }
  const result = sandboxExecSchema.safeParse(parsed);
  return result.success ? result.data : undefined;
}
