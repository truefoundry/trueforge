import { MESSAGE_CUSTOM_KEY } from '@truefoundry/trueforge-assistant-ui-runtime';

type DurationPart = {
  type: string;
  timing?: { startedAt: number; completedAt?: number };
};

function readToolTiming(part: DurationPart): { startedAt: number; completedAt: number | undefined } | undefined {
  if (part.type !== 'tool-call') {
    return undefined;
  }
  const timing: unknown = Reflect.get(part, 'timing');
  if (timing == null || typeof timing !== 'object') {
    return undefined;
  }
  const startedAt: unknown = Reflect.get(timing, 'startedAt');
  if (typeof startedAt !== 'number' || !Number.isFinite(startedAt)) {
    return undefined;
  }
  const completedAt: unknown = Reflect.get(timing, 'completedAt');
  return {
    startedAt,
    completedAt: typeof completedAt === 'number' && Number.isFinite(completedAt) ? completedAt : undefined,
  };
}

export function readAgentStepReasoningTimes(custom: unknown): number[] {
  if (custom == null || typeof custom !== 'object' || Array.isArray(custom)) {
    return [];
  }
  const value: unknown = Reflect.get(custom, MESSAGE_CUSTOM_KEY.AGENT_STEP_REASONING_TIMES);
  if (!Array.isArray(value)) {
    return [];
  }
  return value.filter((item): item is number => typeof item === 'number' && Number.isFinite(item));
}

/** Wall time of the steps in one Agent steps group, from the first start to the last finish. */
export function agentStepsDurationMs({
  parts,
  indices,
  reasoningStartedAtMs,
  running,
  nowMs,
}: {
  parts: readonly DurationPart[];
  indices: readonly number[];
  reasoningStartedAtMs: readonly number[];
  running: boolean;
  nowMs: number;
}): number | undefined {
  let startedAt: number | undefined;
  let completedAt: number | undefined;
  let reasoningOrdinal = 0;
  const indexSet = new Set(indices);

  for (let index = 0; index < parts.length; index++) {
    const part = parts[index];
    if (part == null) {
      continue;
    }
    const inGroup = indexSet.has(index);
    if (part.type === 'reasoning') {
      const reasoningStartedAt = reasoningStartedAtMs[reasoningOrdinal];
      reasoningOrdinal += 1;
      if (inGroup && reasoningStartedAt != null) {
        startedAt = startedAt == null ? reasoningStartedAt : Math.min(startedAt, reasoningStartedAt);
        completedAt = completedAt == null ? reasoningStartedAt : Math.max(completedAt, reasoningStartedAt);
      }
      continue;
    }
    if (!inGroup) {
      continue;
    }
    const timing = readToolTiming(part);
    if (timing == null) {
      continue;
    }
    startedAt = startedAt == null ? timing.startedAt : Math.min(startedAt, timing.startedAt);
    if (timing.completedAt != null) {
      completedAt = completedAt == null ? timing.completedAt : Math.max(completedAt, timing.completedAt);
    }
  }

  if (startedAt == null) {
    return undefined;
  }
  const endedAt = running ? nowMs : completedAt;
  if (endedAt == null) {
    return undefined;
  }
  return Math.max(0, endedAt - startedAt);
}
