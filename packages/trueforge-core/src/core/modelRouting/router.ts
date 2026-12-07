import type { Logger } from 'winston';
import type { DecisionInputMessage, DecisionModel } from '../decision/IDecisionModel';
import type { ModelSnapshot } from '../events/schema';
import type { DecisionModelChoice } from '../llm/openaiSchemas';
import { type ReasoningEffort, SUPPORTED_REASONING_EFFORTS } from '../llm/VercelAILLM';
import { describeUnknownError } from '../util/errorLogFields';
import { classificationRequest, readClassification } from './classification';
import { ROUTING_CLUSTERS } from './clusters';
import { ROOT_ROUTING_CATEGORIES, type RoutingCategory, type RoutingQuestion } from './question';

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

/** The category whose cluster lists this model at this effort; every pair is in at most one. */
function categoryOf(model: ModelSnapshot, models: readonly RoutableModel[]): RoutingCategory | undefined {
  const canonicalModel = models.find(candidate => candidate.name === model.name)?.canonical_model;
  const effort = SUPPORTED_REASONING_EFFORTS.find(candidate => candidate === model.effort);
  if (canonicalModel == null || effort === undefined) {
    return undefined;
  }
  return Object.keys(ROUTING_CLUSTERS)
    .filter(isRoutingCategory)
    .find(category => ROUTING_CLUSTERS[category][effort]?.includes(canonicalModel));
}

export interface ModelRouterDeps {
  /** The decision model that categorises the task, e.g. Jev; called on every route. */
  classifier: () => Promise<DecisionModel>;
  question: RoutingQuestion;
  /** How sure the classifier must be to route below the category of the model the thread ran on. */
  moveDownConfidence: number;
  /** The models the user has access to; called at most once per router. */
  listModels: () => Promise<RoutableModel[]>;
  /** The tenant's allowed models (`provider/model`). A fixed-model agent's subagents route among these. */
  candidateModels: readonly string[];
}

export interface RouteInput {
  threadId: string;
  /** What to classify: text, or an ordered list of messages. */
  input: string | DecisionInputMessage[];
  /** Which of the question's prompts the decision model is asked. */
  kind: keyof RoutingQuestion;
  /** The model the thread ran on before. */
  current?: ModelSnapshot | undefined;
  /** The models (`provider/model`) it may be routed to. None routes nowhere. */
  candidateModels: readonly string[];
}

interface Outcome {
  reason: 'picked' | 'decision_error' | 'model_unavailable';
  result: RoutingResult | undefined;
  fields: Record<string, unknown>;
}

/** `decisionCallError` is set only when the decision-model call itself threw, not for an unusable answer. */
export type RouteResult =
  { type: 'routed'; routed: RoutingResult } | { type: 'none'; decisionCallError: Error | undefined };

/**
 * Routes threads to a model: classify the task, then pick the cheapest pair in that cluster, keeping the category the
 * thread ran on when the answer is lower but not confident enough. Never throws; resolves to `none` when it can't pick
 * one, and the caller keeps its own model.
 */
export function createModelRouter(deps: ModelRouterDeps, logger: Logger): (route: RouteInput) => Promise<RouteResult> {
  let models: Promise<RoutableModel[]> | undefined;

  return async route => {
    const startedMs = Date.now();
    let isTruncated: boolean | undefined;
    let decisionCallError: Error | undefined;

    const recordDecisionCallError = (error: unknown): never => {
      decisionCallError = error instanceof Error ? error : new Error(describeUnknownError(error), { cause: error });
      throw error;
    };

    const decide = async (): Promise<Outcome> => {
      models ??= deps.listModels().catch((error: unknown) => {
        models = undefined;
        throw error;
      });
      // Awaited together so a model-list failure is handled while the classifier is still starting.
      const [allModels, classifier] = await Promise.all([models, deps.classifier().catch(recordDecisionCallError)]);
      const userModels = allModels.filter(model => route.candidateModels.includes(model.name));
      const prompt = deps.question[route.kind];
      const request = classificationRequest({
        input: route.input,
        prompt,
        contextLength: classifier.properties.contextLength,
      });
      isTruncated = request.isTruncated;
      const decision = await classifier.client
        .create(request.body, {
          metadata: { 'tfg.thread_id': route.threadId, 'tfg.model_type': 'fixed' },
        })
        .catch(recordDecisionCallError);
      const classification = readClassification(decision);
      if (classification === undefined) {
        return { reason: 'decision_error', result: undefined, fields: { answers: decision.answers } };
      }
      const choice = classification.choice;
      if (typeof choice !== 'string' || !isRoutingCategory(choice) || !Object.hasOwn(prompt.categories, choice)) {
        return { reason: 'decision_error', result: undefined, fields: classification };
      }
      const currentCategory = route.current === undefined ? undefined : categoryOf(route.current, userModels);
      const held =
        currentCategory !== undefined &&
        ROOT_ROUTING_CATEGORIES.indexOf(choice) < ROOT_ROUTING_CATEGORIES.indexOf(currentCategory) &&
        classification.confidence < deps.moveDownConfidence;
      const category = held ? currentCategory : choice;
      const routing = { ...classification, current_category: currentCategory, category, held };
      const selection = selectModel({ category, models: userModels });
      if (selection === undefined) {
        return { reason: 'model_unavailable', result: undefined, fields: routing };
      }
      return {
        reason: 'picked',
        result: { model: selection.model, effort: selection.effort, decision: classification },
        fields: {
          ...routing,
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
    return outcome.result === undefined
      ? { type: 'none', decisionCallError }
      : { type: 'routed', routed: outcome.result };
  };
}
