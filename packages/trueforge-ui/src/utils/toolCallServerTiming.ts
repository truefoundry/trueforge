import {
  MESSAGE_CUSTOM_KEY,
  type ToolCallServerTiming,
  type ToolCallServerTimings,
} from '@truefoundry/trueforge-assistant-ui-runtime';

function isUnknownRecord(value: unknown): value is Record<string, unknown> {
  return value != null && typeof value === 'object' && !Array.isArray(value);
}

function isToolCallServerTiming(value: unknown): value is ToolCallServerTiming {
  if (!isUnknownRecord(value)) {
    return false;
  }
  const startedAt = Reflect.get(value, 'startedAt');
  const completedAt = Reflect.get(value, 'completedAt');
  const execDurationMs = Reflect.get(value, 'execDurationMs');
  if (typeof startedAt !== 'string' || startedAt.length === 0) {
    return false;
  }
  if (typeof completedAt !== 'string' || completedAt.length === 0) {
    return false;
  }
  if (execDurationMs != null && (typeof execDurationMs !== 'number' || !Number.isFinite(execDurationMs))) {
    return false;
  }
  return true;
}

function isToolCallServerTimings(value: unknown): value is ToolCallServerTimings {
  if (!isUnknownRecord(value)) {
    return false;
  }
  for (const key of Object.keys(value)) {
    if (!isToolCallServerTiming(Reflect.get(value, key))) {
      return false;
    }
  }
  return true;
}

/** This runs in a useAuiState selector, so it returns the store object when valid rather than copying it. */
export function readToolCallServerTimings(custom: unknown): ToolCallServerTimings | undefined {
  if (!isUnknownRecord(custom)) {
    return undefined;
  }
  const value = Reflect.get(custom, MESSAGE_CUSTOM_KEY.TOOL_CALL_SERVER_TIMING);
  return isToolCallServerTimings(value) ? value : undefined;
}

export function totalCallDurationMs(timing: ToolCallServerTiming): number | undefined {
  const startedAt = Date.parse(timing.startedAt);
  const completedAt = Date.parse(timing.completedAt);
  if (!Number.isFinite(startedAt) || !Number.isFinite(completedAt) || completedAt < startedAt) {
    return undefined;
  }
  return completedAt - startedAt;
}
