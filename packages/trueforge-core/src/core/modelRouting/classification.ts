import type { Decision, DecisionInputMessage, DecisionModelCreateParams } from '../decision/IDecisionModel';
import type { DecisionModelChoice } from '../llm/openaiSchemas';
import { estimateCharactersForTokens, estimateTokensForString } from '../llm/usage';
import type { RoutingQuestion } from './question';

const TRUNCATION_MARKER = '\n\n[…]\n\n';
/** Context window assumed when the catalog does not list the decision model's. */
const DEFAULT_CONTEXT_TOKENS = 64_000;
/** Leaves headroom for dense tokenization (code/JSON/logs) and the decision API's own prompt framing. */
const CONTEXT_BUDGET_RATIO = 0.6;

/** Keeps the start and the end of a long text, where its setup and its actual request usually are. */
function truncateMiddle(text: string, maxChars: number): string {
  if (maxChars <= 0) {
    return '';
  }
  if (text.length <= maxChars) {
    return text;
  }
  const half = Math.floor((maxChars - TRUNCATION_MARKER.length) / 2);
  if (half <= 0) {
    return text.slice(0, maxChars);
  }
  return `${text.slice(0, half)}${TRUNCATION_MARKER}${text.slice(-half)}`;
}

function truncateTask(task: string, maxChars: number): string {
  return task.length > maxChars ? truncateMiddle(task, maxChars) : task;
}

/** The newest messages that fit in `maxChars`. The latest is always kept, and cut from the middle if it alone is too long. */
function truncateMessages(messages: DecisionInputMessage[], maxChars: number): DecisionInputMessage[] {
  const kept: DecisionInputMessage[] = [];
  let used = 0;
  let truncated = false;
  for (let index = messages.length - 1; index >= 0; index--) {
    let message = messages[index];
    if (message === undefined) {
      continue;
    }
    const size = JSON.stringify(message).length;
    if (kept.length > 0 && used + size > maxChars) {
      truncated = true;
      break;
    }
    if (kept.length === 0 && size > maxChars && typeof message.content === 'string') {
      const wrapperSize = JSON.stringify({ ...message, content: '' }).length;
      message = { ...message, content: truncateMiddle(message.content, Math.max(0, maxChars - wrapperSize)) };
      truncated = true;
    }
    kept.unshift(message);
    used += truncated && kept.length === 1 ? JSON.stringify(message).length : size;
  }
  return truncated ? kept : messages;
}

/**
 * The decision request for routing. Input is trimmed to the classifier's context window: a task keeps its start and
 * its end, and a conversation keeps its newest messages. `isTruncated` when anything was cut.
 */
export function classificationRequest({
  input,
  prompt,
  contextLength,
}: {
  input: string | DecisionInputMessage[];
  prompt: RoutingQuestion[keyof RoutingQuestion];
  contextLength: number | undefined;
}): { body: DecisionModelCreateParams; isTruncated: boolean } {
  const questions: DecisionModelCreateParams['questions'] = [
    {
      type: 'choice',
      name: 'category',
      instructions: prompt.instructions,
      choices: Object.entries(prompt.categories).map(([value, description]) => ({ value, description })),
    },
  ];
  const budgetTokens = Math.floor((contextLength ?? DEFAULT_CONTEXT_TOKENS) * CONTEXT_BUDGET_RATIO);
  const maxChars = Math.max(
    0,
    estimateCharactersForTokens(budgetTokens - estimateTokensForString(JSON.stringify(questions))),
  );
  const fitted = typeof input === 'string' ? truncateTask(input, maxChars) : truncateMessages(input, maxChars);
  return { body: { input: fitted, questions }, isTruncated: fitted !== input };
}

/**
 * The routing question's picked option and its probabilities; undefined when the decision model gave no
 * string choice. The endpoint may be user-configured, so only offered labels with scores in [0, 1] are kept:
 * the result is persisted in session events.
 */
export function readClassification({
  decision,
  categories,
}: {
  decision: Decision;
  categories: readonly string[];
}): DecisionModelChoice | undefined {
  const answer = decision.answers.find(candidate => candidate.name === 'category');
  if (answer?.type !== 'choice' || typeof answer.choice !== 'string') {
    return undefined;
  }
  return {
    choice: answer.choice,
    confidence: answer.confidence,
    probabilities: answer.probabilities.filter(
      ({ value, probability }) =>
        typeof value === 'string' &&
        categories.includes(value) &&
        Number.isFinite(probability) &&
        probability >= 0 &&
        probability <= 1,
    ),
  };
}
