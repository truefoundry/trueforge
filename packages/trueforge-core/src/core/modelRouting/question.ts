export interface RoutingQuestion {
  categories: { basic: string; standard: string; advanced: string; frontier: string };
  /** What the decision model is asked: about the root thread's conversation, or about a subagent's delegated task. */
  instructions: { conversation: string; task: string };
}

export type RoutingCategory = keyof RoutingQuestion['categories'];

/** What a route classifies: the root thread's conversation, or a subagent's delegated task. */
export type RoutingKind = keyof RoutingQuestion['instructions'];

/** What a subagent's delegated task can be classified as: never `frontier`. */
export const SUBAGENT_ROUTING_CATEGORIES = [
  'basic',
  'standard',
  'advanced',
] as const satisfies readonly RoutingCategory[];

/** What the root thread's conversation can be classified as. */
export const ROOT_ROUTING_CATEGORIES = [
  ...SUBAGENT_ROUTING_CATEGORIES,
  'frontier',
] as const satisfies readonly RoutingCategory[];

/** Asks which model should continue the conversation, so simple questions after hard work keep its category. */
export const CONVERSATION_ROUTING_INSTRUCTIONS =
  'Choose the category of model that should continue this conversation. Consider the work the conversation has needed over its last few exchanges, not only the latest user message: a user who asks simple questions about the subject of earlier hard work still needs the model that did that work. Move to a lower category only when the user has clearly moved on from that work, in one of two ways: several messages in a row are small talk or requests unrelated to it, or the user starts a new topic, which is then judged on its own.';

export const TASK_ROUTING_INSTRUCTIONS = 'Which category best describes what this task needs to be completed?';

export const DEFAULT_ROUTING_QUESTION: RoutingQuestion = {
  categories: {
    basic:
      "The conversation's work is routine: everything it asks for follows from general knowledge, no tool is needed, and nothing has to be worked out carefully.",
    standard:
      'Needs tools, but the task spells out every action: one call or several, carried out as stated, where no step depends on the result of a previous one. Tool results are only passed along or reported, never used to decide what to do next.',
    advanced:
      "The work depends on intermediate results or on careful reasoning. This includes: tool calls where a later step depends on an earlier output (even if the steps are stated), investigating, debugging, retrying or reconciling conflicting results, planning an approach the task doesn't spell out, and no-tool tasks that need real analysis, such as finding subtle faults, weighing trade-offs, or non-trivial math and logic.",
    frontier:
      'Reserve for tasks that are both (a) genuinely hard, meaning multi-stage, open-ended or novel problems where the approach itself must be designed and weaker models are likely to fail, and (b) where subtle errors would be hard to detect or costly. Long output, many tool calls, routine coding, or high stakes alone do not qualify.',
  },
  instructions: { conversation: CONVERSATION_ROUTING_INSTRUCTIONS, task: TASK_ROUTING_INSTRUCTIONS },
};
