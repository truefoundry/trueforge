'use client';

import { ThreadPrimitive, type ThreadMessageLike } from '@assistant-ui/react';
import { Fragment, useCallback, type Ref } from 'react';

import { VirtualList, type VirtualListHandle } from '../atoms/primitives/VirtualList.js';
import { useSlot } from '../theme/SlotsProvider.js';
import type { SessionTurnView } from '../utils/sessionTurnViews.js';
import { AssistantMessageContainer } from './AssistantMessageContainer.js';
import { ReadOnlySessionTurnRuntime } from './ReadOnlySessionTurnRuntime.js';
import { READ_ONLY_SLOT_OVERRIDES } from './readOnlySlotOverrides.js';
import { UserMessageContainer } from './UserMessageContainer.js';

function SessionTurnSection({
  turn,
  messages,
  live,
  onMount,
}: SessionTurnListItem & { onMount: (node: HTMLElement | null) => void }) {
  const AgentSessionTurnHeader = useSlot('AgentSessionTurnHeader');
  const isRunning = turn.done == null;

  return (
    <section ref={onMount} id={`session-turn-${turn.turnNumber}`} className="flex flex-col gap-2">
      {turn.showHeader ? (
        <AgentSessionTurnHeader
          turnNumber={turn.turnNumber}
          totalTokens={turn.totalTokens}
          inputTokens={turn.inputTokens}
          outputTokens={turn.outputTokens}
          cachedTokens={turn.cachedTokens}
          cacheReadTokens={turn.cacheReadTokens}
          cacheWriteTokens={turn.cacheWriteTokens}
          inputTokensBreakdown={turn.inputTokensBreakdown}
          durationMs={turn.durationMs}
          totalCostInUsd={turn.totalCostInUsd}
          modelName={turn.modelName}
        />
      ) : null}
      {messages.length > 0 ? (
        <ReadOnlySessionTurnRuntime
          slotOverrides={READ_ONLY_SLOT_OVERRIDES}
          messages={messages}
          isRunning={live?.streaming === true}
        >
          <ThreadPrimitive.Root asChild>
            <div className="aui-root aui-thread-root flex w-full flex-col">
              <ThreadPrimitive.Messages>
                {({ message }) => (message.role === 'user' ? <UserMessageContainer /> : <AssistantMessageContainer />)}
              </ThreadPrimitive.Messages>
            </div>
          </ThreadPrimitive.Root>
        </ReadOnlySessionTurnRuntime>
      ) : null}
      {isRunning && live == null ? (
        <div
          role="status"
          className="border-warning-bg bg-warning-bg/10 text-warning-bg inline-flex w-fit max-w-full items-center gap-3 rounded-xl border px-3 py-1.5 text-sm font-medium leading-[1.4]"
        >
          Turn is still in running, all events might not be visible
        </div>
      ) : null}
    </section>
  );
}

export type SessionTurnListItem = {
  turn: SessionTurnView;
  messages: ThreadMessageLike[];
  live?: { streaming: boolean } | undefined;
};

/** Turns with no header, no messages and no live run would render an empty section. */
export function isSessionTurnListItemVisible({ turn, messages, live }: SessionTurnListItem): boolean {
  return turn.showHeader || messages.length > 0 || turn.done == null || live != null;
}

const SESSION_SCROLL_SELECTOR = '[data-slot="agent-session-scroll"]';
const ESTIMATED_TURN_HEIGHT_REM = 20;
const TURN_GAP_REM = 1;
const TURN_OVERSCAN = 2;

function getTurnKey({ turn }: SessionTurnListItem): string {
  return turn.turnId;
}

export type SessionTurnListProps = {
  items: readonly SessionTurnListItem[];
  /** Window the turns when the session is long enough that mounting every turn slows the page. */
  virtualized: boolean;
  handleRef?: Ref<VirtualListHandle>;
  onSectionMount: (turnNumber: number, node: HTMLElement | null) => void;
};

export function SessionTurnList({ items, virtualized, handleRef, onSectionMount }: SessionTurnListProps) {
  const renderSection = useCallback(
    (item: SessionTurnListItem) => (
      <SessionTurnSection
        {...item}
        onMount={node => {
          onSectionMount(item.turn.turnNumber, node);
        }}
      />
    ),
    [onSectionMount],
  );

  if (virtualized) {
    return (
      <VirtualList
        handleRef={handleRef}
        items={items}
        getKey={getTurnKey}
        renderItem={renderSection}
        scrollSelector={SESSION_SCROLL_SELECTOR}
        estimateSizeRem={ESTIMATED_TURN_HEIGHT_REM}
        gapRem={TURN_GAP_REM}
        overscan={TURN_OVERSCAN}
      />
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {items.map(item => (
        <Fragment key={getTurnKey(item)}>{renderSection(item)}</Fragment>
      ))}
    </div>
  );
}
