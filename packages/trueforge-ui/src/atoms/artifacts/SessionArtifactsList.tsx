'use client';

import { useState, type ReactNode } from 'react';

import { Icon } from '../../icons/Icon.js';
import { cn } from '../lib/cn.js';
import { Accordion, AccordionDetails, AccordionSummary } from '../primitives/Accordion.js';
import { artifactType } from './artifactDisplay.js';

export type SessionArtifactListItemProps = {
  name: string;
  isDir?: boolean;
  selected?: boolean;
  onClick?: () => void;
  trailing?: ReactNode;
  chevron?: 'open' | 'closed';
};

/** One list row for Output and Saved artifacts — same padding, icon, and hover. */
export function SessionArtifactListItem({
  name,
  isDir = false,
  selected = false,
  onClick,
  trailing,
  chevron,
}: SessionArtifactListItemProps) {
  const type = artifactType({ name, isDir });
  return (
    <div
      className={cn(
        'group flex min-h-8 w-full items-center gap-1 rounded-md py-1.5 pl-1 pr-2 hover:bg-secondary-button-hover',
        selected && 'bg-secondary-button-hover',
      )}
    >
      <button
        type="button"
        title={name}
        disabled={onClick == null}
        {...(chevron != null ? { 'aria-expanded': chevron === 'open' } : {})}
        onClick={onClick}
        className={cn(
          'flex min-w-0 flex-1 items-center gap-2 text-left text-xs text-text-primary',
          onClick != null ? 'cursor-pointer' : 'cursor-default disabled:opacity-100',
        )}
      >
        {chevron != null ? (
          <Icon
            name={chevron === 'open' ? 'chevron-down' : 'chevron-right'}
            size={14}
            className="text-text-secondary"
          />
        ) : null}
        <Icon name={type.icon} size={14} className="text-primary-button-bg" />
        <span className="min-w-0 flex-1 truncate">{name}</span>
      </button>
      {trailing}
    </div>
  );
}

export type SessionArtifactsListPanelProps = {
  title: string;
  className?: string;
  headerExtra?: ReactNode;
  children: ReactNode;
};

/** Half the column minus half of the parent `gap-2`, so two capped panels fit with the gap. */
const PANEL_MAX_HEIGHT_CLASS = 'max-h-[calc(50%-0.25rem)]';

/** Accordion card: chevron + title in the bordered header; file list expands below. */
export function SessionArtifactsListPanel({ title, className, headerExtra, children }: SessionArtifactsListPanelProps) {
  const [expanded, setExpanded] = useState(true);

  return (
    <Accordion
      expanded={expanded}
      onChange={(_event, next) => setExpanded(next)}
      className={cn(
        'group flex min-h-0 shrink flex-col overflow-hidden rounded-xl border border-border bg-card-bg',
        PANEL_MAX_HEIGHT_CLASS,
        className,
      )}
    >
      <AccordionSummary className="shrink-0 justify-start gap-2 px-3 py-2.5 text-text-primary">
        <Icon
          name="chevron-down"
          size={14}
          aria-hidden
          className="shrink-0 -rotate-90 text-text-secondary transition-transform group-data-[expanded]:rotate-0"
        />
        <h2 className="min-w-0 flex-1 truncate text-sm font-medium">{title}</h2>
      </AccordionSummary>
      <AccordionDetails className="flex min-h-0 flex-1 flex-col overflow-hidden border-t border-border">
        <div role="region" aria-label={title} className="flex min-h-0 flex-1 flex-col overflow-hidden px-2 py-1.5">
          {headerExtra == null ? null : <div className="shrink-0">{headerExtra}</div>}
          <ul className="flex min-h-0 flex-1 flex-col overflow-y-auto">{children}</ul>
        </div>
      </AccordionDetails>
    </Accordion>
  );
}
