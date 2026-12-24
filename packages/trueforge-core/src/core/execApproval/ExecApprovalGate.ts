import type { Logger } from 'winston';
import type { DecisionModel } from '../decision/IDecisionModel';
import type { InternalEnrichedToolCall } from '../llm/LLMTypes';
import { predicateRequest, readPredicate } from '../modelRouting/classification';
import type { ContextMessage } from '../runtime/AgentThread.types';
import { sandboxExecSchema, type SandboxExecInput } from '../sandbox/Sandbox';
import { describeUnknownError } from '../util/errorLogFields';
import { buildExecDecisionInput } from './execDecisionInput';
import { EXEC_DECISION_QUESTION } from './question';
import { splitAndChain } from './splitAndChain';

/** How likely the decision model thinks the pending command is safe. */
export interface ExecSafetyScore {
  probability: number;
}

/** What the gate decided about one pending `exec` call. */
export type ExecVerdict =
  | { outcome: 'run'; decision: ExecSafetyScore }
  | { outcome: 'review'; reason: string; decision: ExecSafetyScore | null };

export interface ExecApprovalGateDeps {
  classifier: () => Promise<DecisionModel>;
  minConfidence: number;
  logger: Logger;
}

/**
 * Classifies each shell command the model wants to run. A command that is not clearly safe is marked as needing
 * approval, which hands it to the approval machinery the thread already has. Every failure direction -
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
    threadId: string;
  }): Promise<Map<string, ExecVerdict>> {
    if (input.toolCalls.length === 0) {
      return new Map();
    }
    const verdicts = await Promise.all(
      input.toolCalls.map(async call => {
        const verdict = await this.classifyCall({
          call,
          context: input.context,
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
    threadId: string;
  }): Promise<ExecVerdict> {
    const startedMs = Date.now();
    const execInput = readExecInput(input.call.function.arguments);
    if (execInput === undefined) {
      return { outcome: 'review', reason: 'command arguments could not be read', decision: null };
    }
    const segments = splitAndChain(execInput.command) ?? [execInput.command];
    let isTruncated: boolean | undefined;
    let verdict: ExecVerdict;
    let failure: unknown;
    try {
      const classifier = await this.deps.classifier();
      const scores = await Promise.all(
        segments.map(async segment => {
          const scored = await this.scoreCommand({
            call: callWithCommand({ call: input.call, execInput, command: segment }),
            context: input.context,
            threadId: input.threadId,
            classifier,
          });
          if (scored.isTruncated) {
            isTruncated = true;
          }
          return scored.probability;
        }),
      );
      isTruncated ??= false;
      verdict = this.toVerdict(lowestScore(scores));
    } catch (error) {
      failure = error;
      verdict = { outcome: 'review', reason: 'classification failed', decision: null };
    }
    this.logger.info('exec approval', {
      thread_id: input.threadId,
      tool_call_id: input.call.id,
      latency_ms: Date.now() - startedMs,
      input_truncated: isTruncated,
      segments: segments.length,
      outcome: verdict.outcome,
      ...(verdict.outcome === 'review' ? { reason: verdict.reason } : {}),
      ...(verdict.decision ?? {}),
      ...(failure === undefined ? {} : { err: describeUnknownError(failure) }),
    });
    return verdict;
  }

  private async scoreCommand(input: {
    call: InternalEnrichedToolCall;
    context: readonly ContextMessage[];
    threadId: string;
    classifier: DecisionModel;
  }): Promise<{ probability: number | undefined; isTruncated: boolean }> {
    const { prefix, history, pinned } = buildExecDecisionInput({
      context: input.context,
      pendingCall: input.call,
    });
    const request = predicateRequest({
      input: history,
      prefix,
      pinned,
      name: EXEC_DECISION_QUESTION.name,
      instructions: EXEC_DECISION_QUESTION.instructions,
      contextLength: input.classifier.properties.contextLength,
    });
    const decision = await input.classifier.client.create(request.body, {
      metadata: {
        'tfg.thread_id': input.threadId,
        'tfg.usage_reason': 'exec_approval',
        'tfg.model_type': 'fixed',
      },
    });
    return {
      probability: readPredicate({ decision, name: EXEC_DECISION_QUESTION.name }),
      isTruncated: request.isTruncated,
    };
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

function callWithCommand({
  call,
  execInput,
  command,
}: {
  call: InternalEnrichedToolCall;
  execInput: SandboxExecInput;
  command: string;
}): InternalEnrichedToolCall {
  return {
    ...call,
    function: {
      ...call.function,
      arguments: JSON.stringify({ ...execInput, command }),
    },
  };
}

/** The chain is only as safe as its least safe step. */
function lowestScore(scores: readonly (number | undefined)[]): number | undefined {
  let lowest: number | undefined;
  for (const score of scores) {
    if (score === undefined) {
      return undefined;
    }
    if (lowest === undefined || score < lowest) {
      lowest = score;
    }
  }
  return lowest;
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
