import type { Decision, DecisionCreateParams, DecisionInputMessage } from 'openai/resources/decisions';
import type { LLMRequestOptions } from '../llm/requestOptions';

export type { Decision, DecisionInputMessage };

/** Everything a decision call may be asked about: text, or an ordered list of messages and tool calls. */
export type DecisionInput = DecisionCreateParams['input'];

/** One entry of the ordered form of {@link DecisionInput}. */
export type DecisionInputItem = Exclude<DecisionInput, string>[number];

/** `model` comes from the bound client's provider config. */
export type DecisionModelCreateParams = Omit<DecisionCreateParams, 'model'>;

/** A model that answers typed questions about an input (yes/no, choice, score) with probabilities instead of generated text. */
export interface IDecisionModel {
  create(body: DecisionModelCreateParams, options?: LLMRequestOptions): Promise<Decision>;
}

export interface DecisionModel {
  client: IDecisionModel;
  properties: { contextLength: number | undefined };
}
