import type { PartState } from '@assistant-ui/core/react';
import type { AssistantState } from '@assistant-ui/react';
import { CANCELLATION_REASON_CUSTOM_KEY, TURN_CANCELLATION_REASON } from '@truefoundry/trueforge-assistant-ui-runtime';

import { computeAgentStepsSplit, countAgentSteps } from './computeAgentStepsSplit.js';
import {
  codeModeGroupKeyForPart,
  parallelGroupKeyForPart,
  readCodeModeParents,
  readParallelToolGroups,
} from './parallelToolGroups.js';
import { ASK_USER_TOOL_NAME } from './toolCallParsing.js';

export type ThreadRowMessage = AssistantState['thread']['messages'][number];

export type StepGroupChild =
  | { readonly type: 'part'; readonly partIndex: number; readonly key: string }
  | {
      readonly type: 'codemode';
      readonly groupType: `group-codemode-${string}`;
      readonly indices: readonly number[];
      readonly key: string;
    };

type BaseRow = {
  readonly key: string;
  readonly messageId: string;
  readonly messageIndex: number;
  readonly isFirstRowOfMessage: boolean;
};

export type TrueForgeThreadRow =
  | (BaseRow & {
      readonly type: 'message';
    })
  | (BaseRow & {
      readonly type: 'agent-steps-header';
      readonly stepsKey: string;
      readonly partIndices: readonly number[];
      readonly toolCallIds: readonly string[];
      readonly toolCount: number;
      readonly thinkingCount: number;
      readonly hasFinal: boolean;
      readonly expanded: boolean;
    })
  | (BaseRow & {
      readonly type: 'step-reasoning';
      readonly stepsKey: string;
      readonly indices: readonly number[];
      readonly isFirstInSteps: boolean;
      readonly isLastInSteps: boolean;
    })
  | (BaseRow & {
      readonly type: 'step-parallel';
      readonly stepsKey: string;
      readonly groupType: `group-parallel-${string}`;
      readonly indices: readonly number[];
      readonly toolCallIds: readonly string[];
      readonly children: readonly StepGroupChild[];
      readonly isFirstInSteps: boolean;
      readonly isLastInSteps: boolean;
    })
  | (BaseRow & {
      readonly type: 'step-codemode';
      readonly stepsKey: string;
      readonly groupType: `group-codemode-${string}`;
      readonly indices: readonly number[];
      readonly toolCallIds: readonly string[];
      readonly isFirstInSteps: boolean;
      readonly isLastInSteps: boolean;
    })
  | (BaseRow & {
      readonly type: 'step-part';
      readonly stepsKey: string;
      readonly partIndex: number;
      readonly toolCallId?: string;
      readonly isIntermediateText: boolean;
      readonly isFirstInSteps: boolean;
      readonly isLastInSteps: boolean;
    })
  | (BaseRow & {
      readonly type: 'body-part';
      readonly partIndex: number;
      readonly toolCallId?: string;
    })
  | (BaseRow & {
      readonly type: 'assistant-footer';
    });

export type ApprovalRowTarget = {
  readonly rowIndex: number;
  readonly stepsKeyToExpand?: string;
};

function isAskUserTool(part: PartState): boolean {
  return part.type === 'tool-call' && part.toolName === ASK_USER_TOOL_NAME;
}

function stablePartKey(part: PartState, index: number): string {
  if (part.type === 'tool-call' && part.toolCallId.length > 0) {
    return `tc:${part.toolCallId}`;
  }
  return `idx:${index}`;
}

function readToolCallId(part: PartState | undefined): string | undefined {
  return part?.type === 'tool-call' && part.toolCallId.length > 0 ? part.toolCallId : undefined;
}

type PendingStepRow =
  | {
      type: 'step-reasoning';
      key: string;
      indices: number[];
    }
  | {
      type: 'step-parallel';
      key: string;
      groupType: `group-parallel-${string}`;
      indices: number[];
      toolCallIds: string[];
      children: StepGroupChild[];
    }
  | {
      type: 'step-codemode';
      key: string;
      groupType: `group-codemode-${string}`;
      indices: number[];
      toolCallIds: string[];
    }
  | {
      type: 'step-part';
      key: string;
      partIndex: number;
      toolCallId?: string;
      isIntermediateText: boolean;
    };

function buildStepChildren({
  message,
  runIndices,
}: {
  message: ThreadRowMessage;
  runIndices: readonly number[];
}): PendingStepRow[] {
  const parts = message.parts;
  const parallelToolGroups = readParallelToolGroups(message.metadata.custom);
  const codeModeParents = readCodeModeParents(message.metadata.custom);
  const result: PendingStepRow[] = [];

  let cursor = 0;
  while (cursor < runIndices.length) {
    const partIndex = runIndices[cursor];
    const part = partIndex === undefined ? undefined : parts[partIndex];
    if (partIndex === undefined || part === undefined) {
      cursor += 1;
      continue;
    }

    if (part.type === 'reasoning') {
      const indices: number[] = [partIndex];
      while (cursor + 1 < runIndices.length) {
        const nextIdx = runIndices[cursor + 1];
        if (nextIdx === undefined || parts[nextIdx]?.type !== 'reasoning') break;
        cursor += 1;
        indices.push(nextIdx);
      }
      result.push({
        type: 'step-reasoning',
        key: `step-reasoning:${message.id}:${partIndex}`,
        indices,
      });
      cursor += 1;
      continue;
    }

    const parallelKey = parallelGroupKeyForPart({ part, parts, parallelToolGroups, codeModeParents });
    if (parallelKey != null) {
      const indices: number[] = [];
      const toolCallIds: string[] = [];
      const children: StepGroupChild[] = [];

      while (cursor < runIndices.length) {
        const idx = runIndices[cursor];
        const candidate = idx === undefined ? undefined : parts[idx];
        if (idx === undefined || candidate === undefined) break;
        const candidateParallel = parallelGroupKeyForPart({
          part: candidate,
          parts,
          parallelToolGroups,
          codeModeParents,
        });
        if (candidateParallel !== parallelKey) break;

        const codeModeKey = codeModeGroupKeyForPart({ part: candidate, codeModeParents });
        if (codeModeKey != null) {
          const codeIndices: number[] = [];
          while (cursor < runIndices.length) {
            const innerIdx = runIndices[cursor];
            const innerPart = innerIdx === undefined ? undefined : parts[innerIdx];
            if (innerIdx === undefined || innerPart === undefined) break;
            const innerParallel = parallelGroupKeyForPart({
              part: innerPart,
              parts,
              parallelToolGroups,
              codeModeParents,
            });
            const innerCodeMode = codeModeGroupKeyForPart({ part: innerPart, codeModeParents });
            if (innerParallel !== parallelKey || innerCodeMode !== codeModeKey) break;
            codeIndices.push(innerIdx);
            indices.push(innerIdx);
            const tcId = readToolCallId(innerPart);
            if (tcId !== undefined) toolCallIds.push(tcId);
            cursor += 1;
          }
          children.push({
            type: 'codemode',
            groupType: codeModeKey,
            indices: codeIndices,
            key: `cm:${message.id}:${codeModeKey}`,
          });
          continue;
        }

        indices.push(idx);
        const tcId = readToolCallId(candidate);
        if (tcId !== undefined) toolCallIds.push(tcId);
        children.push({ type: 'part', partIndex: idx, key: `p:${message.id}:${stablePartKey(candidate, idx)}` });
        cursor += 1;
      }

      result.push({
        type: 'step-parallel',
        key: `step-parallel:${message.id}:${parallelKey}`,
        groupType: parallelKey,
        indices,
        toolCallIds,
        children,
      });
      continue;
    }

    const codeModeKey = codeModeGroupKeyForPart({ part, codeModeParents });
    if (codeModeKey != null) {
      const indices: number[] = [];
      const toolCallIds: string[] = [];
      while (cursor < runIndices.length) {
        const idx = runIndices[cursor];
        const candidate = idx === undefined ? undefined : parts[idx];
        if (idx === undefined || candidate === undefined) break;
        if (codeModeGroupKeyForPart({ part: candidate, codeModeParents }) !== codeModeKey) break;
        indices.push(idx);
        const tcId = readToolCallId(candidate);
        if (tcId !== undefined) toolCallIds.push(tcId);
        cursor += 1;
      }
      result.push({
        type: 'step-codemode',
        key: `step-codemode:${message.id}:${codeModeKey}`,
        groupType: codeModeKey,
        indices,
        toolCallIds,
      });
      continue;
    }

    const toolCallId = readToolCallId(part);
    result.push({
      type: 'step-part',
      key: `step-part:${message.id}:${stablePartKey(part, partIndex)}`,
      partIndex,
      ...(toolCallId !== undefined ? { toolCallId } : {}),
      isIntermediateText: part.type === 'text',
    });
    cursor += 1;
  }

  return result;
}

function buildRowsForAssistantMessage({
  message,
  messageIndex,
  expandedOverrides,
  isSessionReplay,
}: {
  message: ThreadRowMessage;
  messageIndex: number;
  expandedOverrides: ReadonlyMap<string, boolean>;
  isSessionReplay: boolean;
}): TrueForgeThreadRow[] {
  const parts = message.parts;
  const messageStatus = message.status;
  const isMessageRunning = messageStatus?.type === 'running';
  const isCancelled = messageStatus?.type === 'incomplete' && messageStatus.reason === 'cancelled';
  const rawCancelReason = message.metadata?.custom?.[CANCELLATION_REASON_CUSTOM_KEY];
  const cancellationReason = typeof rawCancelReason === 'string' ? rawCancelReason : undefined;
  const hideCancelled =
    isCancelled && !isSessionReplay && cancellationReason === TURN_CANCELLATION_REASON.CANCELLED_FOR_NEXT_TURN;
  const hasError = messageStatus?.type === 'incomplete' && messageStatus.reason === 'error';

  if (hideCancelled && parts.length === 0 && !hasError) {
    return [];
  }

  const stepParts = parts.map(p => ({
    type: p.type,
    text: p.type === 'text' ? p.text : undefined,
    name: p.type === 'data' ? p.name : undefined,
    hidden: isAskUserTool(p),
  }));
  const { cutIndex, hasFinal } = computeAgentStepsSplit(stepParts, isMessageRunning);

  const rows: TrueForgeThreadRow[] = [];
  const nextIsFirst = () => rows.length === 0;

  let index = 0;
  while (index < parts.length) {
    const part = parts[index];
    if (part === undefined) {
      index += 1;
      continue;
    }

    if (index < cutIndex && !isAskUserTool(part)) {
      const runIndices: number[] = [];
      const runToolCallIds: string[] = [];
      while (index < cutIndex) {
        const candidate = parts[index];
        if (candidate === undefined || isAskUserTool(candidate)) break;
        runIndices.push(index);
        const tcId = readToolCallId(candidate);
        if (tcId !== undefined) runToolCallIds.push(tcId);
        index += 1;
      }

      const firstIdx = runIndices[0];
      const firstPart = firstIdx === undefined ? undefined : parts[firstIdx];
      if (firstIdx === undefined || firstPart === undefined) continue;

      const stepsKey = `${message.id}:steps:${stablePartKey(firstPart, firstIdx)}`;
      const expanded = expandedOverrides.get(stepsKey) ?? !hasFinal;
      const { toolCount, thinkingCount } = countAgentSteps(runIndices.flatMap(i => stepParts[i] ?? []));

      rows.push({
        type: 'agent-steps-header',
        key: `steps-header:${stepsKey}`,
        messageId: message.id,
        messageIndex,
        isFirstRowOfMessage: nextIsFirst(),
        stepsKey,
        partIndices: runIndices,
        toolCallIds: runToolCallIds,
        toolCount,
        thinkingCount,
        hasFinal,
        expanded,
      });

      if (expanded) {
        const stepChildren = buildStepChildren({ message, runIndices });
        for (let stepIdx = 0; stepIdx < stepChildren.length; stepIdx += 1) {
          const child = stepChildren[stepIdx];
          if (child === undefined) continue;
          const shared = {
            key: child.key,
            messageId: message.id,
            messageIndex,
            isFirstRowOfMessage: false,
            stepsKey,
            isFirstInSteps: stepIdx === 0,
            isLastInSteps: stepIdx === stepChildren.length - 1,
          };

          if (child.type === 'step-part') {
            rows.push({
              ...shared,
              type: 'step-part',
              partIndex: child.partIndex,
              ...(child.toolCallId !== undefined ? { toolCallId: child.toolCallId } : {}),
              isIntermediateText: child.isIntermediateText,
            });
          } else if (child.type === 'step-reasoning') {
            rows.push({
              ...shared,
              type: 'step-reasoning',
              indices: child.indices,
            });
          } else if (child.type === 'step-parallel') {
            rows.push({
              ...shared,
              type: 'step-parallel',
              groupType: child.groupType,
              indices: child.indices,
              toolCallIds: child.toolCallIds,
              children: child.children,
            });
          } else {
            rows.push({
              ...shared,
              type: 'step-codemode',
              groupType: child.groupType,
              indices: child.indices,
              toolCallIds: child.toolCallIds,
            });
          }
        }
      }
      continue;
    }

    const toolCallId = readToolCallId(part);
    rows.push({
      type: 'body-part',
      key: `body-part:${message.id}:${stablePartKey(part, index)}`,
      messageId: message.id,
      messageIndex,
      isFirstRowOfMessage: nextIsFirst(),
      partIndex: index,
      ...(toolCallId !== undefined ? { toolCallId } : {}),
    });
    index += 1;
  }

  rows.push({
    type: 'assistant-footer',
    key: `footer:${message.id}`,
    messageId: message.id,
    messageIndex,
    isFirstRowOfMessage: nextIsFirst(),
  });

  return rows;
}

function sameNumbers(a: readonly number[], b: readonly number[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function sameStrings(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function sameStepChildren(a: readonly StepGroupChild[], b: readonly StepGroupChild[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const left = a[i];
    const right = b[i];
    if (left === undefined || right === undefined) return false;
    if (left.type !== right.type || left.key !== right.key) return false;
    if (left.type === 'part' && right.type === 'part') {
      if (left.partIndex !== right.partIndex) return false;
    } else if (left.type === 'codemode' && right.type === 'codemode') {
      if (left.groupType !== right.groupType || !sameNumbers(left.indices, right.indices)) return false;
    }
  }
  return true;
}

function isSameThreadRow(a: TrueForgeThreadRow, b: TrueForgeThreadRow): boolean {
  if (
    a.type !== b.type ||
    a.key !== b.key ||
    a.messageId !== b.messageId ||
    a.messageIndex !== b.messageIndex ||
    a.isFirstRowOfMessage !== b.isFirstRowOfMessage
  ) {
    return false;
  }
  switch (a.type) {
    case 'message':
    case 'assistant-footer':
      return true;
    case 'agent-steps-header':
      return (
        b.type === 'agent-steps-header' &&
        a.stepsKey === b.stepsKey &&
        a.toolCount === b.toolCount &&
        a.thinkingCount === b.thinkingCount &&
        a.hasFinal === b.hasFinal &&
        a.expanded === b.expanded &&
        sameNumbers(a.partIndices, b.partIndices) &&
        sameStrings(a.toolCallIds, b.toolCallIds)
      );
    case 'step-reasoning':
      return (
        b.type === 'step-reasoning' &&
        a.stepsKey === b.stepsKey &&
        a.isFirstInSteps === b.isFirstInSteps &&
        a.isLastInSteps === b.isLastInSteps &&
        sameNumbers(a.indices, b.indices)
      );
    case 'step-parallel':
      return (
        b.type === 'step-parallel' &&
        a.stepsKey === b.stepsKey &&
        a.groupType === b.groupType &&
        a.isFirstInSteps === b.isFirstInSteps &&
        a.isLastInSteps === b.isLastInSteps &&
        sameNumbers(a.indices, b.indices) &&
        sameStrings(a.toolCallIds, b.toolCallIds) &&
        sameStepChildren(a.children, b.children)
      );
    case 'step-codemode':
      return (
        b.type === 'step-codemode' &&
        a.stepsKey === b.stepsKey &&
        a.groupType === b.groupType &&
        a.isFirstInSteps === b.isFirstInSteps &&
        a.isLastInSteps === b.isLastInSteps &&
        sameNumbers(a.indices, b.indices) &&
        sameStrings(a.toolCallIds, b.toolCallIds)
      );
    case 'step-part':
      return (
        b.type === 'step-part' &&
        a.stepsKey === b.stepsKey &&
        a.partIndex === b.partIndex &&
        a.toolCallId === b.toolCallId &&
        a.isIntermediateText === b.isIntermediateText &&
        a.isFirstInSteps === b.isFirstInSteps &&
        a.isLastInSteps === b.isLastInSteps
      );
    case 'body-part':
      return b.type === 'body-part' && a.partIndex === b.partIndex && a.toolCallId === b.toolCallId;
  }
}

/**
 * Flattens thread messages into stable, virtualizable rows: one row per user/system
 * message, one row per Agent steps header, one row per top-level step when expanded,
 * one row per assistant body part, and one assistant footer row.
 */
export function buildThreadRows({
  messages,
  expandedOverrides,
  isSessionReplay = false,
}: {
  messages: readonly ThreadRowMessage[];
  expandedOverrides: ReadonlyMap<string, boolean>;
  isSessionReplay?: boolean;
}): TrueForgeThreadRow[] {
  const rows: TrueForgeThreadRow[] = [];

  for (let messageIndex = 0; messageIndex < messages.length; messageIndex += 1) {
    const message = messages[messageIndex];
    if (message === undefined) continue;

    if (message.role !== 'assistant' || message.composer.isEditing) {
      rows.push({
        type: 'message',
        key: `message:${message.id}`,
        messageId: message.id,
        messageIndex,
        isFirstRowOfMessage: true,
      });
      continue;
    }

    rows.push(
      ...buildRowsForAssistantMessage({
        message,
        messageIndex,
        expandedOverrides,
        isSessionReplay,
      }),
    );
  }

  return rows;
}

/**
 * Memoizes `buildThreadRows` so streaming tokens into an existing part return the
 * same array and row references when the row structure has not changed.
 */
export function createThreadRowsStabilizer() {
  let previousRows: readonly TrueForgeThreadRow[] = [];

  return (nextRows: TrueForgeThreadRow[]): readonly TrueForgeThreadRow[] => {
    const prevByKey = new Map<string, TrueForgeThreadRow>();
    for (const row of previousRows) {
      prevByKey.set(row.key, row);
    }

    let changed = nextRows.length !== previousRows.length;
    const stabilized = nextRows.map((row, index) => {
      const existing = prevByKey.get(row.key);
      const reused = existing != null && isSameThreadRow(existing, row) ? existing : row;
      if (!changed && previousRows[index] !== reused) {
        changed = true;
      }
      return reused;
    });

    if (!changed) {
      return previousRows;
    }
    previousRows = stabilized;
    return stabilized;
  };
}

type CachedMessageRows = {
  readonly messageIndex: number;
  readonly expandedOverrides: ReadonlyMap<string, boolean>;
  readonly isSessionReplay: boolean;
  readonly rows: readonly TrueForgeThreadRow[];
};

/**
 * Per-message memoized row builder for live threads. Unchanged messages hit the WeakMap
 * in O(1) so streaming tokens only recompute rows for the active assistant message.
 */
export function createThreadRowsBuilder() {
  const byMessage = new WeakMap<ThreadRowMessage, CachedMessageRows>();
  const stabilize = createThreadRowsStabilizer();

  return ({
    messages,
    expandedOverrides,
    isSessionReplay = false,
  }: {
    messages: readonly ThreadRowMessage[];
    expandedOverrides: ReadonlyMap<string, boolean>;
    isSessionReplay?: boolean;
  }): readonly TrueForgeThreadRow[] => {
    const nextRows: TrueForgeThreadRow[] = [];

    for (let messageIndex = 0; messageIndex < messages.length; messageIndex += 1) {
      const message = messages[messageIndex];
      if (message === undefined) continue;

      const cached = byMessage.get(message);
      if (
        cached != null &&
        cached.messageIndex === messageIndex &&
        cached.expandedOverrides === expandedOverrides &&
        cached.isSessionReplay === isSessionReplay
      ) {
        nextRows.push(...cached.rows);
        continue;
      }

      const rows: TrueForgeThreadRow[] =
        message.role !== 'assistant' || message.composer.isEditing
          ? [
              {
                type: 'message',
                key: `message:${message.id}`,
                messageId: message.id,
                messageIndex,
                isFirstRowOfMessage: true,
              },
            ]
          : buildRowsForAssistantMessage({
              message,
              messageIndex,
              expandedOverrides,
              isSessionReplay,
            });

      byMessage.set(message, { messageIndex, expandedOverrides, isSessionReplay, rows });
      nextRows.push(...rows);
    }

    return stabilize(nextRows);
  };
}

/**
 * Finds the virtual row holding an approval's owning tool call (or the collapsed
 * Agent steps header that hides it, so the caller can expand and scroll to it).
 */
export function findRowTargetForApproval({
  rows,
  messageIndex,
  messageId,
  toolCallId,
}: {
  rows: readonly TrueForgeThreadRow[];
  messageIndex: number;
  messageId?: string;
  toolCallId?: string;
}): ApprovalRowTarget | undefined {
  const matchesMessage = (row: TrueForgeThreadRow) =>
    messageId !== undefined ? row.messageId === messageId : row.messageIndex === messageIndex;

  if (toolCallId !== undefined) {
    for (let i = 0; i < rows.length; i += 1) {
      const row = rows[i];
      if (row === undefined || !matchesMessage(row)) continue;
      if ((row.type === 'step-part' || row.type === 'body-part') && row.toolCallId === toolCallId) {
        return { rowIndex: i };
      }
      if ((row.type === 'step-parallel' || row.type === 'step-codemode') && row.toolCallIds.includes(toolCallId)) {
        return { rowIndex: i };
      }
    }

    for (let i = 0; i < rows.length; i += 1) {
      const row = rows[i];
      if (row === undefined || !matchesMessage(row)) continue;
      if (row.type === 'agent-steps-header' && !row.expanded && row.toolCallIds.includes(toolCallId)) {
        return { rowIndex: i, stepsKeyToExpand: row.stepsKey };
      }
    }
  }

  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    if (row !== undefined && matchesMessage(row)) {
      return { rowIndex: i };
    }
  }
  return undefined;
}
