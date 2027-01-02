'use client';

import { useAuiState } from '@assistant-ui/react';
import { useEffect, useRef, useState, type PropsWithChildren, type ReactNode } from 'react';

import { useSlot } from '../theme/SlotsProvider.js';
import {
  agentStepsDurationMs,
  agentStepsGroupIsLive,
  readAgentStepReasoningTimes,
} from '../utils/agentStepsDuration.js';
import { formatDuration } from '../utils/toolCallParsing.js';

export interface AgentStepsContainerProps {
  toolCount: number;
  thinkingCount: number;
  hasFinal: boolean;
  durationText?: string;
}

/**
 * Container for "Agent steps" section — groups reasoning, intermediate text, and tools
 * in a collapsible accordion that auto-collapses once final answer is confirmed.
 */
export function AgentStepsContainer({
  children,
  toolCount,
  thinkingCount,
  hasFinal,
  durationText,
}: PropsWithChildren<AgentStepsContainerProps>) {
  const AgentStepsCard = useSlot('AgentStepsCard');

  const [expanded, setExpanded] = useState(true);
  const collapsedByFinal = useRef(false);

  // Auto-collapse once when hasFinal becomes true (matches AgentTimeline behavior)
  useEffect(() => {
    if (hasFinal && !collapsedByFinal.current) {
      collapsedByFinal.current = true;
      setExpanded(false);
    }
  }, [hasFinal]);

  return (
    <AgentStepsCard
      toolCount={toolCount}
      thinkingCount={thinkingCount}
      durationText={durationText}
      expanded={expanded}
      onToggle={() => setExpanded(prev => !prev)}
    >
      {children as ReactNode}
    </AgentStepsCard>
  );
}

/** Tracks formatted wall time for a group of Agent steps in the current message scope. */
export function useAgentStepsDurationText(partIndices: readonly number[]): string | undefined {
  const parts = useAuiState(s => s.message.parts);
  const custom = useAuiState(s => s.message.metadata.custom);
  const messageStatus = useAuiState(s => s.message.status);
  const messageRunning = messageStatus?.type === 'running';
  const interrupted =
    messageStatus?.type === 'incomplete' && (messageStatus.reason === 'cancelled' || messageStatus.reason === 'error');
  const createdAt = useAuiState(s => s.message.createdAt);
  const live = agentStepsGroupIsLive({ parts, indices: partIndices, running: messageRunning });
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!live) {
      return undefined;
    }
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [live]);

  const createdAtMs = createdAt instanceof Date ? createdAt.getTime() : Date.parse(String(createdAt));
  const durationMs = agentStepsDurationMs({
    parts,
    indices: partIndices,
    reasoningStartedAtMs: readAgentStepReasoningTimes(custom),
    running: live,
    nowMs,
    ...(interrupted && Number.isFinite(createdAtMs) ? { fallbackEndedAtMs: createdAtMs } : {}),
  });

  return durationMs === undefined ? undefined : formatDuration(durationMs);
}

/** Reads this message's step timestamps and shows the group's wall time on the Agent steps header. */
export function AgentStepsGroup({
  children,
  toolCount,
  thinkingCount,
  hasFinal,
  partIndices,
}: PropsWithChildren<AgentStepsContainerProps & { partIndices: readonly number[] }>) {
  const durationText = useAgentStepsDurationText(partIndices);

  return (
    <AgentStepsContainer
      toolCount={toolCount}
      thinkingCount={thinkingCount}
      hasFinal={hasFinal}
      durationText={durationText}
    >
      {children}
    </AgentStepsContainer>
  );
}
