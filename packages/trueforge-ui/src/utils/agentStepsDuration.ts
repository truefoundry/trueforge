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

/** A group is live only while this message is running and the group still has work in progress. */
export function agentStepsGroupIsLive({
  parts,
  indices,
  running,
}: {
  parts: readonly DurationPart[];
  indices: readonly number[];
  running: boolean;
}): boolean {
  if (!running) {
    return false;
  }
  const indexSet = new Set(indices);
  for (const index of indices) {
    const part = parts[index];
    if (part == null) {
      continue;
    }
    const timing = readToolTiming(part);
    if (timing != null && timing.completedAt == null) {
      return true;
    }
  }
  // The latest part is still inside this group, so later steps can still land here.
  return indexSet.has(parts.length - 1);
}

/** Wall time of the steps in one Agent steps group, from the first start to the last finish. */
export function agentStepsDurationMs({
  parts,
  indices,
  reasoningStartedAtMs,
  running,
  nowMs,
  fallbackEndedAtMs,
}: {
  parts: readonly DurationPart[];
  indices: readonly number[];
  reasoningStartedAtMs: readonly number[];
  running: boolean;
  nowMs: number;
  fallbackEndedAtMs?: number;
}): number | undefined {
  let startedAt: number | undefined;
  let completedAt: number | undefined;
  let openStartedAt: number | undefined;
  let hasOpenCall = false;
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
    } else {
      hasOpenCall = true;
      openStartedAt = openStartedAt == null ? timing.startedAt : Math.min(openStartedAt, timing.startedAt);
    }
  }

  if (startedAt == null) {
    return undefined;
  }
  // A cancelled or failed turn can leave a call open. Its finish is the message end, not the last completed sibling.
  // A waiting approval is still open, but the message time is the turn start, which is before the call began.
  const interruptedAt =
    !running &&
    hasOpenCall &&
    fallbackEndedAtMs != null &&
    Number.isFinite(fallbackEndedAtMs) &&
    openStartedAt != null &&
    fallbackEndedAtMs >= openStartedAt
      ? fallbackEndedAtMs
      : undefined;
  const endedAt = running
    ? nowMs
    : interruptedAt == null
      ? completedAt
      : Math.max(completedAt ?? interruptedAt, interruptedAt);
  if (endedAt == null) {
    return undefined;
  }
  return Math.max(0, endedAt - startedAt);
}
