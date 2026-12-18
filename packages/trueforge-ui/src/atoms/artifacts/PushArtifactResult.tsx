'use client';

import { Icon } from '../../icons/Icon.js';
import type { FilePreviewView } from '../FilePreviewPanel.js';
import { InlineFilePreviewCard } from '../InlineFilePreviewCard.js';
import { cn } from '../lib/cn.js';
import { Spinner } from '../primitives/Spinner.js';
import { Tooltip } from '../primitives/Tooltip.js';

/** Metadata fetch in flight, ready to open, or no ArtifactServer / fetch failed. */
export enum PushArtifactStatus {
  Loading = 'loading',
  Ready = 'ready',
  Unavailable = 'unavailable',
}

export type PushArtifactResultProps = {
  name: string;
  status: PushArtifactStatus;
  /** The API's error for an unavailable artifact, shown as its tooltip. */
  unavailableReason?: string;
  /** When set, render a thumbnail card instead of a chip (image / html / pdf entry files). */
  previewView?: FilePreviewView;
  enlarged?: boolean;
  onOpen?: () => void;
  onDownload?: () => void;
  onSave?: () => void;
  saveDisabled?: boolean;
  downloadBusy?: boolean;
};

function ArtifactChip({
  name,
  status,
  unavailableReason,
  enlarged,
  onOpen,
  onDownload,
  downloadBusy,
}: {
  name: string;
  status: PushArtifactStatus;
  unavailableReason: string | undefined;
  enlarged: boolean;
  onOpen?: () => void;
  onDownload?: () => void;
  downloadBusy: boolean;
}) {
  const canInteract = status === PushArtifactStatus.Ready && onOpen != null;

  if (status === PushArtifactStatus.Unavailable || !canInteract) {
    const label = (
      <span className="inline-flex items-center gap-1.5">
        {status === PushArtifactStatus.Loading ? (
          <Spinner size={14} className="shrink-0" />
        ) : (
          <Icon name="file" size={14} className="shrink-0" />
        )}
        <span className="leading-none">{name}</span>
      </span>
    );
    if (status === PushArtifactStatus.Unavailable) {
      return (
        <Tooltip
          content={unavailableReason ?? 'Artifact preview is unavailable'}
          triggerClassName="mr-3 inline-flex min-h-7 items-center border-r border-border pr-3 text-xs text-text-secondary last:mr-0 last:border-r-0 last:pr-0"
        >
          {label}
        </Tooltip>
      );
    }
    return (
      <span className="mr-3 inline-flex min-h-7 items-center gap-1.5 border-r border-border pr-3 text-xs text-text-secondary last:mr-0 last:border-r-0 last:pr-0">
        {label}
      </span>
    );
  }

  return (
    <span
      className={cn(
        'mr-3 inline-flex min-h-7 items-center gap-1 border-r border-border pr-3 last:mr-0 last:border-r-0 last:pr-0',
        enlarged && 'rounded-md bg-primary-button-bg/10',
      )}
    >
      <button
        type="button"
        onClick={onOpen}
        aria-pressed={enlarged}
        title={`Preview ${name}`}
        aria-label={`Preview ${name}`}
        className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-text-primary hover:text-primary-button-bg"
      >
        <Icon name="file" size={14} className="shrink-0 text-text-secondary" />
        <span className="leading-none">{name}</span>
      </button>
      {onDownload != null ? (
        <button
          type="button"
          onClick={onDownload}
          disabled={downloadBusy}
          aria-busy={downloadBusy || undefined}
          aria-label={downloadBusy ? `Downloading ${name}` : `Download ${name}`}
          title={downloadBusy ? `Downloading ${name}` : `Download ${name}`}
          className={cn(
            'inline-flex items-center text-primary-button-bg',
            downloadBusy ? 'cursor-progress' : 'cursor-pointer hover:text-primary-button-bg',
          )}
        >
          {downloadBusy ? <Spinner size={14} /> : <Icon name="download" size={14} />}
        </button>
      ) : null}
    </span>
  );
}

/** Chat presentation for a completed `push_artifact` — chip or thumbnail, matching sandbox file UX. */
export function PushArtifactResult({
  name,
  status,
  unavailableReason,
  previewView,
  enlarged = false,
  onOpen,
  onDownload,
  onSave,
  saveDisabled = false,
  downloadBusy = false,
}: PushArtifactResultProps) {
  if (previewView != null && status === PushArtifactStatus.Ready && onOpen != null) {
    return (
      <div className="my-2" data-testid="aui-push-artifact-result">
        <InlineFilePreviewCard
          name={name}
          view={previewView}
          enlarged={enlarged}
          onEnlarge={onOpen}
          downloadBusy={downloadBusy}
          {...(onSave != null ? { onSave, saveDisabled } : {})}
          {...(onDownload != null ? { onDownload } : {})}
        />
      </div>
    );
  }

  return (
    <div
      className="aui-sandbox-artifacts my-2 overflow-hidden rounded-lg border border-primary-button-bg/20 bg-card-bg"
      data-testid="aui-push-artifact-result"
    >
      <div className="min-h-9 bg-primary-button-bg/5 px-3 py-2 text-xs font-medium leading-none text-primary-button-bg">
        <span className="inline-flex items-center gap-1">
          <Icon name="file" size={16} className="shrink-0" />
          <span className="leading-none">Artifact saved</span>
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-y-1 px-3 py-2">
        <ArtifactChip
          name={name}
          status={status}
          unavailableReason={unavailableReason}
          enlarged={enlarged}
          downloadBusy={downloadBusy}
          {...(onOpen != null ? { onOpen } : {})}
          {...(onDownload != null ? { onDownload } : {})}
        />
      </div>
    </div>
  );
}

declare module '../../theme/SlotsProvider.js' {
  interface AtomSlots {
    PushArtifactResult: typeof PushArtifactResult;
  }
}
