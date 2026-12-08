import { EventType, newEventId, type CompactionTrigger } from '../../events/schema';
import type { ILLM, LLMCreateParams } from '../../llm/ILLM';
import { getOperationMetrics } from '../../observability/operationMetrics';
import type { AgentModel } from '../../runtime/AgentModel';
import type { ContextMessage, ModelResolution } from '../../runtime/AgentThread.types';
import { internalSystemMessage, isInternalSystemMessage, isLLMContextMessage } from '../../runtime/contextUtils';
import type { AgentCapability } from '../AgentCapability';
import type {
  AgentContextProcessorOutput,
  AgentThreadExecutionContext,
  PreLLMAgentContextProcessor,
  PreModelSwitchContextProcessor,
} from '../AgentContextProcessor';

export const DEFAULT_CONTEXT_COMPACTION_THRESHOLD_TOKENS = 50 * 1000;
export const DEFAULT_CONTEXT_COMPACTION_RATIO = 0.8;

export function resolveCompactionThresholdTokens(input: {
  compactionThresholdTokens: number | undefined;
  modelContextLength: number | undefined;
  modelParams: AgentModel['params'];
}): number {
  if (input.compactionThresholdTokens !== undefined) {
    return input.compactionThresholdTokens;
  }
  if (input.modelContextLength !== undefined) {
    const ratioThreshold = Math.floor(input.modelContextLength * DEFAULT_CONTEXT_COMPACTION_RATIO);
    const configuredMaxOutputTokens = input.modelParams?.['max_completion_tokens'] ?? input.modelParams?.max_tokens;
    if (
      typeof configuredMaxOutputTokens === 'number' &&
      Number.isFinite(configuredMaxOutputTokens) &&
      configuredMaxOutputTokens >= 0
    ) {
      const inputBudget = Math.floor(input.modelContextLength - configuredMaxOutputTokens);
      if (inputBudget > 0) {
        return Math.min(ratioThreshold, inputBudget);
      }
    }
    // An unusable output reservation must not turn compaction into an always-on loop.
    return ratioThreshold;
  }
  return DEFAULT_CONTEXT_COMPACTION_THRESHOLD_TOKENS;
}

// https://platform.openai.com/tokenizer
const PROMPT_TOKENS = 778;
const PROMPT = `
Your task is to create a detailed summary of the conversation so far, paying close attention to the user's explicit requests and your previous actions.
This summary should be thorough in capturing technical details, code patterns, and architectural decisions that would be essential for continuing development work without losing context.

Your summary should include the following sections:

1. Primary Request and Intent: Capture all of the user's explicit requests and intents in detail
2. Key Technical Concepts: List all important technical concepts, technologies, and frameworks discussed.
3. Relevant Files: List the files and directories that another agent would need to open to continue this work. Include at most 15, most important first. Do not list every file that was read or changed. For each entry, give the path and a brief reason it matters. Do not include full code snippets.
4. Errors and fixes: List all errors that you ran into, and how you fixed them. Pay special attention to specific user feedback that you received, especially if the user told you to do something differently.
5. Problem Solving: Document problems solved and any ongoing troubleshooting efforts.
6. All user messages: List ALL user messages that are not tool results. These are critical for understanding the users' feedback and changing intent.
7. Pending Tasks: Outline any pending tasks that you have explicitly been asked to work on.
8. Current Work: Describe in detail precisely what was being worked on immediately before this summary request, paying special attention to the most recent messages from both user and assistant.
9. Optional Next Step: List the next step that you will take that is related to the most recent work you were doing. IMPORTANT: ensure that this step is DIRECTLY in line with the user's most recent explicit requests, and the task you were working on immediately before this summary request. If your last task was concluded, then only list next steps if they are explicitly in line with the users request. Do not start on tangential requests or really old requests that were already completed without confirming with the user first.
                       If there is a next step, include direct quotes from the most recent conversation showing exactly what task you were working on and where you left off. This should be verbatim to ensure there's no drift in task interpretation.

Here's an example of how your output should be structured:

<example>
<summary>
1. Primary Request and Intent:
   [Detailed description]

2. Key Technical Concepts:
   - [Concept 1]
   - [Concept 2]
   - [...]

3. Relevant Files:
   - \`[file or directory path]\`: [brief reason it matters]
   - [...]

4. Errors and fixes:
    - [Detailed description of error 1]:
      - [How you fixed the error]
      - [User feedback on the error if any]
    - [...]

5. Problem Solving:
   [Description of solved problems and ongoing troubleshooting]

6. All user messages: 
    - [Detailed non tool use user message]
    - [...]

7. Pending Tasks:
   - [Task 1]
   - [Task 2]
   - [...]

8. Current Work:
   [Precise description of current work]

9. Optional Next Step:
   [Optional Next step to take]

</summary>
</example>

Please provide your summary based on the conversation so far, following this structure and ensuring precision and thoroughness in your response. 

There may be additional summarization instructions provided in the included context. If so, remember to follow these instructions when creating the above summary. Examples of instructions include:
<example>
## Compact Instructions
When summarizing the conversation focus on typescript code changes and also remember the mistakes you made and how you fixed them.
</example>

<example>
# Summary instructions
When you are using compact - please focus on test output and code changes. Include file reads verbatim.
</example>
`;

const CONTINUATION_MESSAGE = internalSystemMessage(
  'The above is the summarised context of the work so far. The Agent must not repeat or re-run any work that was already completed. If results were already obtained, the Agent should present them directly.',
);
Object.freeze(CONTINUATION_MESSAGE);
// https://platform.openai.com/tokenizer
const CONTINUATION_MESSAGE_TOKENS = 42;

function formatAssistantContent(
  content: string | ({ type: 'text'; text: string } | { type: 'refusal'; refusal: string })[] | null | undefined,
): string {
  if (typeof content === 'string') {
    return content;
  }
  if (!content) {
    return '';
  }
  return content.map(part => (part.type === 'text' ? part.text : part.refusal)).join('\n');
}

function createSummarizationCandidate(context: ContextMessage[]) {
  let candidate = '';
  let index = -1;
  for (const m of context) {
    index += 1;
    if (isInternalSystemMessage(m)) {
      continue;
    }
    if (!isLLMContextMessage(m)) {
      continue;
    }
    switch (m.role) {
      case 'user':
        if (typeof m.content === 'string') {
          candidate += `<${String(index)}><user>:` + m.content;
        } else {
          const parts: string[] = [];
          for (const p of m.content) {
            if (p.type === 'text') {
              parts.push(p.text);
            } else {
              parts.push(`[user attached a ${p.type} here, no longer available after summarization]`);
            }
          }
          candidate += `<${String(index)}><user>:` + parts.join('\n');
        }
        break;
      case 'tool':
        candidate += `<${String(index)}><tool-response id=${m.tool_call_id}>:` + m.content;
        break;
      case 'assistant':
        for (const block of m.thinking_blocks ?? []) {
          if (block.type === 'thinking') {
            candidate += `<${String(index)}><assistant-thinking>:` + block.thinking;
          }
        }
        candidate += `<${String(index)}><assistant>:` + formatAssistantContent(m.content);
        for (const t of m.tool_calls ?? []) {
          candidate += `<tool-call id=${t.id} name=${t.function.name}>:` + t.function.arguments;
        }
    }
  }
  return candidate;
}

export class ContextCompaction implements PreLLMAgentContextProcessor, PreModelSwitchContextProcessor {
  private compactionThresholdTokens: number | undefined;

  constructor(input: { compactionThresholdTokens: number | undefined }) {
    this.compactionThresholdTokens = input.compactionThresholdTokens;
  }

  processPreLLM(
    execution: Readonly<AgentThreadExecutionContext>,
  ): AsyncGenerator<AgentContextProcessorOutput, void, unknown> {
    return this.compact({ execution, resolveSummarizer: () => Promise.resolve(execution) });
  }

  /** The threshold is the incoming model's, but the summary runs where the whole context fits: the previous model. */
  processPreModelSwitch(
    execution: Readonly<AgentThreadExecutionContext>,
    resolvePreviousModel: () => Promise<ModelResolution>,
  ): AsyncGenerator<AgentContextProcessorOutput, void, unknown> {
    return this.compact({ execution, resolveSummarizer: resolvePreviousModel });
  }

  /** Compacts when the context no longer fits under `execution.model`'s threshold, summarising on the resolved model. */
  private async *compact({
    execution,
    resolveSummarizer,
  }: {
    execution: Readonly<AgentThreadExecutionContext>;
    resolveSummarizer: () => Promise<ModelResolution>;
  }): AsyncGenerator<AgentContextProcessorOutput, void, unknown> {
    const thresholdTokens = resolveCompactionThresholdTokens({
      compactionThresholdTokens: this.compactionThresholdTokens,
      modelContextLength: execution.model.properties?.contextLength,
      modelParams: execution.model.params,
    });
    const contextTokens = execution.currentContextUsage.prompt_tokens + execution.currentContextUsage.completion_tokens;
    if (contextTokens + PROMPT_TOKENS < thresholdTokens) {
      return;
    }

    const trigger: CompactionTrigger = {
      type: 'context_threshold_exceeded',
      context_tokens: Math.ceil(contextTokens),
      threshold_tokens: thresholdTokens,
    };

    yield {
      type: EventType.THREAD_CONTEXT_COMPACTION_STARTED,
      id: newEventId(),
      created_at: new Date().toISOString(),
      trigger,
    };

    // Model identity is owned by modelClient — omit OpenAI's required `model` field.
    const body: LLMCreateParams = {
      messages: [
        { role: 'user', content: createSummarizationCandidate(execution.context) },
        { role: 'user', content: PROMPT },
      ],
      stream: false,
    };

    const summarizer = await resolveSummarizer();
    const startedAtMs = Date.now();
    let response: Awaited<ReturnType<ILLM['createNonStream']>>;
    try {
      response = await summarizer.model.client.createNonStream(body, {
        metadata: {
          'tfg.thread_id': execution.threadId,
          'tfg.usage_reason': 'compaction',
          ...(summarizer.autoRouted ? { 'tfg.model_type': 'auto' } : {}),
        },
      });
    } catch (error) {
      getOperationMetrics()?.recordHarnessLimit({ limit: 'context_compaction_error' });
      throw error;
    }
    const duration_ms = Math.max(0, Date.now() - startedAtMs);
    getOperationMetrics()?.recordHarnessLimit({ limit: 'context_compaction' });
    const context: ContextMessage[] = [{ role: 'assistant', content: response.output.content }, CONTINUATION_MESSAGE];

    yield {
      type: EventType.THREAD_CONTEXT_COMPACTION_FINISHED,
      id: newEventId(),
      created_at: new Date().toISOString(),
      trigger,
      usage: response.usage,
      duration_ms,
    };

    yield {
      type: EventType.AGENT_CONTEXT_OVERWRITE,
      id: newEventId(),
      created_at: new Date().toISOString(),
      reason: 'compaction',
      context: context,
      current_context_usage: {
        // Approximate post-compaction budget (the summary we wrote, not the history it read); omits tool-definition
        // tokens and refreshes on the next LLM call.
        prompt_tokens: response.usage.output_tokens + CONTINUATION_MESSAGE_TOKENS,
        completion_tokens: 0,
      },
      usage: response.usage,
    };
  }
}

export interface ContextCompactionSettings {
  compactionThresholdTokens?: number | undefined;
}

export function contextCompaction(options: {
  settings?: ContextCompactionSettings | undefined;
  compactionThresholdTokens?: number | undefined;
}): AgentCapability {
  const compaction = new ContextCompaction({
    compactionThresholdTokens: options.compactionThresholdTokens ?? options.settings?.compactionThresholdTokens,
  });
  return { preLLMProcessors: [compaction], preModelSwitchProcessors: [compaction] };
}
