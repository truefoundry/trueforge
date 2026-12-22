import type { Decision, DecisionInputItem, DecisionModelCreateParams } from '../decision/IDecisionModel';
import type { DecisionModelChoice } from '../llm/openaiSchemas';
import { estimateCharactersForTokens, estimateTokensForString } from '../llm/usage';

const TRUNCATION_MARKER = '\n\n[…]\n\n';
/** Context window assumed when the catalog does not list the decision model's. */
const DEFAULT_CONTEXT_TOKENS = 64_000;
/** Leaves headroom for dense tokenization (code/JSON/logs) and the decision API's own prompt framing. */
const CONTEXT_BUDGET_RATIO = 0.6;

/** A single choice question: what the decision model is asked, and what each label it may pick means. */
export interface ClassificationPrompt {
  instructions: string;
  categories: Record<string, string>;
}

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

/** Shortens an item in place when it is the only one that fits; items without plain text content cannot be shortened. */
function shortenItem(item: DecisionInputItem, maxChars: number): DecisionInputItem | undefined {
  if (!('content' in item) || typeof item.content !== 'string') {
    return undefined;
  }
  const wrapperSize = JSON.stringify({ ...item, content: '' }).length;
  return { ...item, content: truncateMiddle(item.content, Math.max(0, maxChars - wrapperSize)) };
}

/** The newest items that fit in `maxChars`. The latest is always kept, and cut from the middle if it alone is too long. */
function truncateItems(items: DecisionInputItem[], maxChars: number): DecisionInputItem[] {
  const kept: DecisionInputItem[] = [];
  let used = 0;
  let truncated = false;
  for (let index = items.length - 1; index >= 0; index--) {
    let item = items[index];
    if (item === undefined) {
      continue;
    }
    const size = JSON.stringify(item).length;
    if (kept.length > 0 && used + size > maxChars) {
      truncated = true;
      break;
    }
    if (kept.length === 0 && size > maxChars) {
      const shortened = shortenItem(item, maxChars);
      if (shortened !== undefined) {
        item = shortened;
        truncated = true;
      }
    }
    kept.unshift(item);
    used += truncated && kept.length === 1 ? JSON.stringify(item).length : size;
  }
  return truncated ? kept : items;
}

function sizeOf(items: readonly DecisionInputItem[]): number {
  return items.reduce((total, item) => total + JSON.stringify(item).length, 0);
}

/**
 * The decision request for a classification. Input is trimmed to the classifier's context window: a task keeps its
 * start and its end, and an ordered input keeps its newest items. `prefix` and `pinned` are budgeted first and kept
 * whole, so the framing and what the question is actually about are never what gets cut. `isTruncated` when
 * anything was.
 */
export function classificationRequest({
  input,
  prefix = [],
  pinned = [],
  prompt,
  contextLength,
}: {
  input: string | DecisionInputItem[];
  /** Stable framing placed before `input`. */
  prefix?: readonly DecisionInputItem[] | undefined;
  /** What the question is about, placed after `input`. */
  pinned?: readonly DecisionInputItem[] | undefined;
  prompt: ClassificationPrompt;
  contextLength: number | undefined;
}): { body: DecisionModelCreateParams; isTruncated: boolean } {
  return fitDecisionRequest({
    input,
    prefix,
    pinned,
    questions: [
      {
        type: 'choice',
        name: 'category',
        instructions: prompt.instructions,
        choices: Object.entries(prompt.categories).map(([value, description]) => ({ value, description })),
      },
    ],
    contextLength,
  });
}

/**
 * The decision request for a yes/no statement. Input is trimmed the same way as a classification: `prefix` and
 * `pinned` stay whole, and only the middle input is cut.
 */
export function predicateRequest({
  input,
  prefix = [],
  pinned = [],
  name,
  instructions,
  contextLength,
}: {
  input: string | DecisionInputItem[];
  /** Stable framing placed before `input`. */
  prefix?: readonly DecisionInputItem[] | undefined;
  /** What the question is about, placed after `input`. */
  pinned?: readonly DecisionInputItem[] | undefined;
  name: string;
  instructions: string;
  contextLength: number | undefined;
}): { body: DecisionModelCreateParams; isTruncated: boolean } {
  return fitDecisionRequest({
    input,
    prefix,
    pinned,
    questions: [{ type: 'predicate', name, instructions }],
    contextLength,
  });
}

function fitDecisionRequest({
  input,
  prefix,
  pinned,
  questions,
  contextLength,
}: {
  input: string | DecisionInputItem[];
  prefix: readonly DecisionInputItem[];
  pinned: readonly DecisionInputItem[];
  questions: DecisionModelCreateParams['questions'];
  contextLength: number | undefined;
}): { body: DecisionModelCreateParams; isTruncated: boolean } {
  const budgetTokens = Math.floor((contextLength ?? DEFAULT_CONTEXT_TOKENS) * CONTEXT_BUDGET_RATIO);
  const maxChars = Math.max(
    0,
    estimateCharactersForTokens(budgetTokens - estimateTokensForString(JSON.stringify(questions))) -
      sizeOf(prefix) -
      sizeOf(pinned),
  );
  const fitted = typeof input === 'string' ? truncateTask(input, maxChars) : truncateItems(input, maxChars);
  const isTruncated = fitted !== input;
  if (prefix.length === 0 && pinned.length === 0) {
    return { body: { input: fitted, questions }, isTruncated };
  }
  const middle: DecisionInputItem[] = typeof fitted === 'string' ? [{ role: 'user', content: fitted }] : fitted;
  return { body: { input: [...prefix, ...middle, ...pinned], questions }, isTruncated };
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

/**
 * The named predicate's probability that the statement is true; undefined when the decision model gave no usable
 * score in [0, 1].
 */
export function readPredicate({ decision, name }: { decision: Decision; name: string }): number | undefined {
  const answer = decision.answers.find(candidate => candidate.name === name);
  if (answer?.type !== 'predicate') {
    return undefined;
  }
  if (!Number.isFinite(answer.probability) || answer.probability < 0 || answer.probability > 1) {
    return undefined;
  }
  return answer.probability;
}
