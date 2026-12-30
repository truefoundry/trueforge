'use client';

import { type ThreadMessageLike } from '@assistant-ui/react';
import { CANCELLATION_REASON_CUSTOM_KEY, isMcpServerAuthInfoList } from '@truefoundry/trueforge-assistant-ui-runtime';
import { Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import { useTrackAnalytics } from '../analytics/AnalyticsProvider.js';
import { AnalyticsEvents } from '../analytics/events.js';
import { withSessionProps } from '../analytics/sessionProps.js';
import type { VirtualListHandle } from '../atoms/primitives/VirtualList.js';
import { StandaloneFilePreviewProvider } from '../filePreview/FilePreviewContext.js';
import { useSessionLiveStream, type SessionLiveStream } from '../hooks/useSessionLiveStream.js';
import { useStickyBottomScroll } from '../hooks/useStickyBottomScroll.js';
import { useServer } from '../server/ServerContext.js';
import type { SessionEventItem } from '../server/types.js';
import { useSlot } from '../theme/SlotsProvider.js';
import { buildSessionMetrics } from '../utils/buildSessionMetrics.js';
import { buildSessionTimelineSegments, sessionHasOpenPause } from '../utils/buildSessionTimelineSegments.js';
import { getTurnInputSummary } from '../utils/sessionTimelineEvents.js';
import { aggregateSessionTurnBand, buildSessionTurnViews, type SessionTurnView } from '../utils/sessionTurnViews.js';
import { FilePreviewHost } from './FilePreviewHost.js';
import { isSessionTurnListItemVisible, SessionTurnList } from './SessionTurnList.js';

/** Replay mounts a runtime per turn; window turns once the session exceeds this many total messages. */
const VIRTUALIZE_TURN_MESSAGE_THRESHOLD = 20;

/** Side preview for session detail; Thread's host is unmounted while this page is open. */
function SessionDetailPreviewLayout({ children }: { children: ReactNode }) {
  return (
    <div className="relative flex min-h-0 flex-1" data-slot="aui_file-preview-row">
      {/* Relative so the scroll-to-top arrow stays pinned to this pane, including when a file preview is open. */}
      <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">{children}</div>
      <FilePreviewHost />
    </div>
  );
}

type TurnCreatedEvent = Extract<SessionEventItem['event'], { type: 'turn.created' }>;
type UserMessageInput = Extract<NonNullable<TurnCreatedEvent['input']>[number], { type: 'user.message' }>;

function turnIdFromMessage(message: ThreadMessageLike): string {
  const messageId = message.id ?? '';
  // The stable message id identifies the opening backend turn. Metadata can
  // point at the latest continuation turn for artifact ownership.
  return message.role === 'user' ? messageId.replace(/-user$/, '') : messageId.replace(/-assistant$/, '');
}

function buildProjectionEvents(items: SessionEventItem[], turns: SessionTurnView[]): SessionEventItem[] {
  // The chat projection folds continuation inputs into the previous response.
  // Add a display-only user boundary so Agent Details keeps each backend turn separate.
  const continuationSummaries = new Map(
    turns.flatMap(turn => {
      const input = turn.created.input ?? [];
      return input.some(item => item.type === 'user.message') ? [] : [[turn.turnId, getTurnInputSummary(turn)]];
    }),
  );

  return items.map(item => {
    if (item.event.type !== 'turn.created') return item;
    const summary = continuationSummaries.get(item.turnId);
    if (summary === undefined) return item;
    const displayInput: UserMessageInput = { type: 'user.message', content: summary };
    return {
      ...item,
      event: {
        ...item.event,
        input: [...(item.event.input ?? []), displayInput],
      },
    };
  });
}

function applyTerminalState(messages: ThreadMessageLike[], turn: SessionTurnView): ThreadMessageLike[] {
  const state = turn.done?.state;
  if (state?.status !== 'error' && state?.status !== 'cancelled') return messages;

  // failures need an assistant row so the terminal state is visible.
  const assistantIndex = messages.findIndex(message => message.role === 'assistant');
  const assistant = assistantIndex < 0 ? undefined : messages[assistantIndex];
  const createdAt = new Date(state.completedAt ?? turn.done?.createdAt ?? turn.created.createdAt);
  const base: ThreadMessageLike = assistant ?? {
    id: `${turn.turnId}-assistant`,
    role: 'assistant',
    content: [],
    createdAt,
    metadata: { custom: { turnId: turn.turnId } },
  };
  const terminal: ThreadMessageLike =
    state.status === 'error'
      ? { ...base, status: { type: 'incomplete', reason: 'error', error: state.message } }
      : {
          ...base,
          status: { type: 'incomplete', reason: 'cancelled' },
          metadata: {
            ...base.metadata,
            custom: { ...base.metadata?.custom, [CANCELLATION_REASON_CUSTOM_KEY]: state.reason },
          },
        };

  if (assistantIndex < 0) return [...messages, terminal];
  return messages.map((message, index) => (index === assistantIndex ? terminal : message));
}

/**
 * Returns MCP servers that still need login for this turn.
 * If the turn finished, only show Connect when required_actions(now connected) still asks for auth.
 * Do not show Connect just because an older mcp.auth_required event is in history.
 */
function findUnresolvedTurnMcpServers(turn: SessionTurnView) {
  const done = turn.done;
  if (done?.state.status === 'done') {
    const actions = done.state.requiredActions;
    if (!Array.isArray(actions)) return undefined;
    for (const action of actions) {
      if (action.type === 'mcp.auth_required' && isMcpServerAuthInfoList(action.mcpServers)) {
        return action.mcpServers;
      }
    }
    return undefined;
  }
  if (done != null) return undefined;

  for (const event of turn.events) {
    if (event.type === 'mcp.auth_required' && isMcpServerAuthInfoList(event.mcpServers)) {
      return event.mcpServers;
    }
  }
  return undefined;
}

/** Adds the Connect card in session detail only when auth is still open. */
function applyMcpAuthState(messages: ThreadMessageLike[], turn: SessionTurnView): ThreadMessageLike[] {
  const mcpServers = findUnresolvedTurnMcpServers(turn);
  if (mcpServers == null || mcpServers.length === 0) return messages;

  const assistantIndex = messages.findIndex(message => message.role === 'assistant');
  const assistant = assistantIndex < 0 ? undefined : messages[assistantIndex];
  const createdAt = new Date(turn.done?.createdAt ?? turn.created.createdAt);
  const updatedAssistant: ThreadMessageLike = {
    ...(assistant ?? {
      id: `${turn.turnId}-assistant`,
      role: 'assistant',
      content: [],
      createdAt,
    }),
    ...(turn.done?.state.status === 'done' ? { status: { type: 'complete', reason: 'stop' } } : {}),
    metadata: {
      ...assistant?.metadata,
      custom: {
        ...assistant?.metadata?.custom,
        turnId: turn.turnId,
        pendingMcpAuth: true,
        mcpServers,
      },
    },
  };

  if (assistantIndex < 0) return [...messages, updatedAssistant];
  return messages.map((message, index) => (index === assistantIndex ? updatedAssistant : message));
}

function messageBelongsToTurn(message: ThreadMessageLike, turnId: string): boolean {
  if (turnIdFromMessage(message) === turnId) return true;
  // Folded continuations keep `${openingTurnId}-assistant` but stamp the cancelling
  // turn id on metadata.custom.turnId so the banner lands on the right section.
  const customTurnId = message.metadata?.custom?.['turnId'];
  return typeof customTurnId === 'string' && customTurnId === turnId;
}

function messagesForTurn({
  messages,
  turn,
  liveTurnId,
}: {
  messages: ThreadMessageLike[];
  turn: SessionTurnView;
  liveTurnId: string | undefined;
}): ThreadMessageLike[] {
  // A live turn's message already carries its own status and auth prompt from the stream.
  if (liveTurnId !== undefined) {
    return messages.filter(
      message => messageBelongsToTurn(message, turn.turnId) || messageBelongsToTurn(message, liveTurnId),
    );
  }
  const matched = messages.filter(message => messageBelongsToTurn(message, turn.turnId));
  const withMcpAuth = applyMcpAuthState(matched, turn);
  const withTerminal = applyTerminalState(withMcpAuth, turn);
  // Session detail is a static snapshot — coerce running assistant status so
  // markdown does not typewrite as if the live stream were still open.
  if (turn.done != null) return withTerminal;
  return withTerminal.map(message => {
    if (message.role !== 'assistant' || message.status?.type !== 'running') return message;
    return { ...message, status: { type: 'complete', reason: 'stop' } };
  });
}

export type AgentSessionTimelineContainerProps = {
  sessionId: string;
  events: SessionEventItem[];
  liveStream?: SessionLiveStream;
  contentMaxWidth?: string;
  sessionMetrics?: {
    totalTurns?: number;
    totalCostInUsd?: number;
    totalDurationMs: number;
  };
};

export function AgentSessionTimelineContainer({
  sessionId,
  events,
  liveStream,
  contentMaxWidth,
  sessionMetrics: sessionMetricsHint,
}: AgentSessionTimelineContainerProps) {
  const server = useServer();
  const AgentSessionEventTimeline = useSlot('AgentSessionEventTimeline');
  const AgentSessionMetricsStrip = useSlot('AgentSessionMetricsStrip');
  const AgentSessionScrollToTopButton = useSlot('AgentSessionScrollToTopButton');
  const MessageListSkeleton = useSlot('MessageListSkeleton');
  const ThreadViewportShell = useSlot('ThreadViewportShell');
  const ScrollToBottomButton = useSlot('ScrollToBottomButton');
  const track = useTrackAnalytics();

  const sectionRefs = useRef(new Map<number, HTMLElement>());
  const turnListRef = useRef<VirtualListHandle>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [showScrollToTop, setShowScrollToTop] = useState(false);

  const allTurnViews = useMemo(() => buildSessionTurnViews(events), [events]);
  const renderableTurnViews = useMemo(() => allTurnViews.filter(turn => turn.renderable), [allTurnViews]);
  const projectionEvents = useMemo(
    () => buildProjectionEvents(events, renderableTurnViews),
    [events, renderableTurnViews],
  );
  const { messages, loadFailed, liveTurn } = useSessionLiveStream({
    server,
    sessionId,
    events: projectionEvents,
    liveStream,
  });
  const liveBand =
    liveTurn == null ? undefined : allTurnViews.find(turn => turn.turnId === liveTurn.turnId)?.turnNumber;
  const {
    scrollRef: stickyScrollRef,
    onScroll: handleStickyScroll,
    showScrollToBottom,
    scrollToBottom,
    unpin,
  } = useStickyBottomScroll({
    enabled: liveTurn != null || allTurnViews.at(-1)?.done == null,
    follow: liveTurn?.streaming === true,
    content: messages,
  });
  // While a turn stays paused with no new events, refresh nowMs so pause wall time grows.
  const hasOpenPause = useMemo(() => sessionHasOpenPause(allTurnViews), [allTurnViews]);
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    if (!hasOpenPause) return undefined;
    setNowMs(Date.now());
    const timer = window.setInterval(() => setNowMs(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [hasOpenPause, allTurnViews]);
  const timelineSegments = useMemo(() => buildSessionTimelineSegments(allTurnViews, { nowMs }), [allTurnViews, nowMs]);
  const sessionMetrics = useMemo(
    () => buildSessionMetrics({ turns: allTurnViews, segments: timelineSegments, sessionMetrics: sessionMetricsHint }),
    [sessionMetricsHint, timelineSegments, allTurnViews],
  );

  const turnListItems = useMemo(() => {
    if (messages === undefined) return [];
    return renderableTurnViews
      .map(turn => {
        const live = liveBand === turn.turnNumber ? liveTurn : undefined;
        return {
          turn: aggregateSessionTurnBand(allTurnViews, turn.turnNumber) ?? turn,
          messages: messagesForTurn({ messages, turn, liveTurnId: live?.turnId }),
          live,
        };
      })
      .filter(isSessionTurnListItemVisible);
  }, [allTurnViews, liveBand, liveTurn, messages, renderableTurnViews]);
  // Long replays mount every turn's runtime and markdown at once, so window them past the chat threshold.
  const virtualizeTurns =
    turnListItems.length > 1 &&
    turnListItems.reduce((total, item) => total + item.messages.length, 0) >= VIRTUALIZE_TURN_MESSAGE_THRESHOLD;

  const handleSectionMount = useCallback((turnNumber: number, node: HTMLElement | null) => {
    if (node == null) sectionRefs.current.delete(turnNumber - 1);
    else sectionRefs.current.set(turnNumber - 1, node);
  }, []);

  // Keep handleSelectTurn stable so message updates do not re-trigger the chart timeline component.
  const turnSelectionRef = useRef({ turnListItems, virtualizeTurns, unpin });
  turnSelectionRef.current = { turnListItems, virtualizeTurns, unpin };

  const handleSelectTurn = useCallback((index: number) => {
    const { turnListItems: items, virtualizeTurns: isVirtualized, unpin: unpinScroll } = turnSelectionRef.current;
    unpinScroll();
    if (isVirtualized) {
      // The target section may be unmounted, so scroll by list position rather than by element.
      const itemIndex = items.findIndex(item => item.turn.turnNumber - 1 === index);
      if (itemIndex >= 0) turnListRef.current?.scrollToIndex(itemIndex, { align: 'start', behavior: 'smooth' });
      return;
    }
    sectionRefs.current.get(index)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, []);

  const updateScrollToTopVisibility = useCallback(() => {
    const scrollEl = scrollRef.current;
    // Hide at the top so the arrow is only there after the reader has left the timeline.
    setShowScrollToTop(scrollEl != null && scrollEl.scrollTop > 0);
  }, []);

  const handleScrollToTop = useCallback(() => {
    track(AnalyticsEvents.AgentDetails.SESSION_SCROLL_TO_TOP, withSessionProps(undefined, { sessionId }));
    unpin();
    scrollRef.current?.scrollTo?.({ top: 0, behavior: 'smooth' });
  }, [sessionId, track, unpin]);

  // When the pane remounts after a failed or empty reload, we resync here so a stale arrow is not left at the top.
  const handleScrollPaneMount = useCallback(
    (node: HTMLDivElement | null) => {
      scrollRef.current = node;
      stickyScrollRef(node);
      updateScrollToTopVisibility();
    },
    [stickyScrollRef, updateScrollToTopVisibility],
  );

  const handleScroll = useCallback(() => {
    handleStickyScroll();
    updateScrollToTopVisibility();
  }, [handleStickyScroll, updateScrollToTopVisibility]);

  if (loadFailed) {
    return (
      <div className="flex flex-1 items-center justify-center px-6 text-sm text-text-secondary">
        Session messages could not be loaded.
      </div>
    );
  }

  if (messages === undefined) {
    return (
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden p-4">
        <MessageListSkeleton />
      </div>
    );
  }

  // No renderable turn.created inputs — nothing to section under.
  if (renderableTurnViews.length === 0) {
    return (
      <div className="flex flex-1 items-center justify-center px-6 text-sm text-text-secondary">
        This session has no messages yet.
      </div>
    );
  }

  return (
    <StandaloneFilePreviewProvider scopeKey={sessionId}>
      <SessionDetailPreviewLayout>
        <div
          ref={handleScrollPaneMount}
          onScroll={handleScroll}
          className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain"
          data-slot="agent-session-scroll"
        >
          <div className="sticky top-0 z-20 bg-card-bg" data-slot="agent-session-metrics-sticky">
            <AgentSessionMetricsStrip metrics={sessionMetrics} />
          </div>
          <div className="border-b border-border">
            <Suspense fallback={null}>
              <AgentSessionEventTimeline
                turns={allTurnViews}
                segments={timelineSegments}
                onSelectTurn={handleSelectTurn}
              />
            </Suspense>
          </div>
          <ThreadViewportShell
            scrollable={false}
            className="pb-4"
            {...(contentMaxWidth == null ? {} : { contentMaxWidth })}
          >
            <SessionTurnList
              items={turnListItems}
              virtualized={virtualizeTurns}
              handleRef={turnListRef}
              onSectionMount={handleSectionMount}
            />
          </ThreadViewportShell>
        </div>
        {showScrollToBottom ? (
          <div className="relative flex h-0 shrink-0 flex-col">
            <ScrollToBottomButton onClick={scrollToBottom} />
          </div>
        ) : null}
        {showScrollToTop ? <AgentSessionScrollToTopButton onClick={handleScrollToTop} /> : null}
      </SessionDetailPreviewLayout>
    </StandaloneFilePreviewProvider>
  );
}

declare module '../theme/SlotsProvider.js' {
  interface AtomSlots {
    AgentSessionTimelineContainer: typeof AgentSessionTimelineContainer;
  }
}
