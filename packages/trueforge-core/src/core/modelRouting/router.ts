import type { Logger } from 'winston';
import type { DecisionInputMessage, DecisionModel } from '../decision/IDecisionModel';
import type { DecisionModelChoice } from '../llm/openaiSchemas';
import { type ReasoningEffort, SUPPORTED_REASONING_EFFORTS } from '../llm/VercelAILLM';
import { describeUnknownError } from '../util/errorLogFields';
import { classificationRequest, readClassification } from './classification';
import { ROUTING_CLUSTERS } from './clusters';
import type { RoutingCategory, RoutingKind, RoutingQuestion } from './question';

/** One of the models the user has access to. */
export interface RoutableModel {
  /** `provider/model`, as the harness resolves it. */
  name: string;
  /** Provider-neutral model id (e.g. `anthropic/claude-haiku-5-5`); matched against the clusters. */
  canonical_model: string | null;
  /** Blended USD per million tokens: 0.75 × input + 0.25 × output. */
  cost: number | undefined;
}

/** What the router picked, and the decision that led to it. */
export interface RoutingResult {
  model: string;
  effort: ReasoningEffort;
  decision: DecisionModelChoice;
}

/**
 * The cheapest pair in the cluster that the user has, across all their accounts. Unpriced models go last; ties go to
 * the lower effort, then to the cluster's order.
 */
export function selectModel(input: { category: RoutingCategory; models: readonly RoutableModel[] }) {
  const cluster = ROUTING_CLUSTERS[input.category];
  const candidates = SUPPORTED_REASONING_EFFORTS.flatMap((effort, effortRank) =>
    (cluster[effort] ?? []).flatMap(canonicalModel =>
      input.models
        .filter(model => model.canonical_model === canonicalModel)
        .map(model => ({ model, canonicalModel, effort, effortRank })),
    ),
  );
  const [cheapest] = candidates.sort(
    (a, b) => (a.model.cost ?? Number.MAX_VALUE) - (b.model.cost ?? Number.MAX_VALUE) || a.effortRank - b.effortRank,
  );
  if (cheapest === undefined) {
    return undefined;
  }
  return {
    model: cheapest.model.name,
    effort: cheapest.effort,
    canonicalModel: cheapest.canonicalModel,
    cost: cheapest.model.cost,
    /** How many model, effort and account combinations in the cluster the user has. */
    available: candidates.length,
  };
}

function isRoutingCategory(category: string): category is RoutingCategory {
  return Object.hasOwn(ROUTING_CLUSTERS, category);
}

export interface ModelRouterDeps {
  /** The decision model that categorises the task, e.g. Jev; called on every route. */
  classifier: () => Promise<DecisionModel>;
  question: RoutingQuestion;
  /** The models the user has access to; called at most once per router. */
  listModels: () => Promise<RoutableModel[]>;
  /** The tenant's allowed models (`provider/model`). A fixed-model agent's subagents route among these. */
  candidateModels: readonly string[];
}

export interface RouteInput {
  threadId: string;
  /** What to classify: text, or an ordered list of messages. */
  input: string | DecisionInputMessage[];
  /** Picks which of the question's instructions the decision model is asked. */
  kind: RoutingKind;
  /** The categories the classifier may choose from; an answer outside them picks nothing. */
  categories: readonly RoutingCategory[];
  /** The models (`provider/model`) it may be routed to. None routes nowhere. */
  candidateModels: readonly string[];
}

interface Outcome {
  reason: 'picked' | 'decision_error' | 'model_unavailable';
  result: RoutingResult | undefined;
  fields: Record<string, unknown>;
}

/**
 * Routes threads to a model: classify the task, then pick the cheapest pair in that cluster. Never throws; resolves to
 * undefined when it can't pick one, and the caller keeps its own model.
 */
export function createModelRouter(
  deps: ModelRouterDeps,
  logger: Logger,
): (route: RouteInput) => Promise<RoutingResult | undefined> {
  let models: Promise<RoutableModel[]> | undefined;

  return async route => {
    const startedMs = Date.now();
    let isTruncated: boolean | undefined;

    const decide = async (): Promise<Outcome> => {
      models ??= deps.listModels().catch((error: unknown) => {
        models = undefined;
        throw error;
      });
      // Awaited together so a model-list failure is handled while the classifier is still starting.
      const [allModels, classifier] = await Promise.all([models, deps.classifier()]);
      const userModels = allModels.filter(model => route.candidateModels.includes(model.name));
      const request = classificationRequest({
        input: route.input,
        question: deps.question,
        instructions: deps.question.instructions[route.kind],
        categories: route.categories,
        contextLength: classifier.properties.contextLength,
      });
      isTruncated = request.isTruncated;
      const decision = await classifier.client.create(request.body, {
        metadata: { 'tfg.thread_id': route.threadId },
      });
      const classification = readClassification(decision);
      if (classification === undefined) {
        return { reason: 'decision_error', result: undefined, fields: { answers: decision.answers } };
      }
      const category = classification.choice;
      if (typeof category !== 'string' || !isRoutingCategory(category) || !route.categories.includes(category)) {
        return { reason: 'decision_error', result: undefined, fields: classification };
      }
      const selection = selectModel({ category, models: userModels });
      if (selection === undefined) {
        return { reason: 'model_unavailable', result: undefined, fields: classification };
      }
      return {
        reason: 'picked',
        result: { model: selection.model, effort: selection.effort, decision: classification },
        fields: {
          ...classification,
          canonical_model: selection.canonicalModel,
          available_in_cluster: selection.available,
          model: selection.model,
          effort: selection.effort,
          cost: selection.cost,
        },
      };
    };

    let outcome: Outcome;
    try {
      outcome = await decide();
    } catch (error) {
      outcome = { reason: 'decision_error', result: undefined, fields: { err: describeUnknownError(error) } };
    }
    logger.info('model routing', {
      thread_id: route.threadId,
      latency_ms: Date.now() - startedMs,
      input_truncated: isTruncated,
      reason: outcome.reason,
      ...outcome.fields,
    });
    return outcome.result;
  };
}
