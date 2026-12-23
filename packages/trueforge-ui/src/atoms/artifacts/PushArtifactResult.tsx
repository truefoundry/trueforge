'use client';

import type { FilePreviewView } from '../FilePreviewPanel.js';
import { InlineFilePreviewCard } from '../InlineFilePreviewCard.js';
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
  /** Loaded entry file; without it the card shows a spinner until the file settles. */
  previewView?: FilePreviewView;
  /** Short file type (e.g. `ZIP`) for a card whose file has no inline preview. */
  typeLabel?: string;
  enlarged?: boolean;
  onOpen?: () => void;
  onDownload?: () => void;
  downloadBusy?: boolean;
};

const UNAVAILABLE_MESSAGE = 'Artifact preview is unavailable';

/** Chat presentation for a completed `push_artifact`: a thumbnail card, or a static file card when there is no preview. */
export function PushArtifactResult({
  name,
  status,
  unavailableReason,
  previewView,
  typeLabel,
  enlarged = false,
  onOpen,
  onDownload,
  downloadBusy = false,
}: PushArtifactResultProps) {
  if (status === PushArtifactStatus.Unavailable) {
    const message = unavailableReason ?? UNAVAILABLE_MESSAGE;
    return (
      <div className="my-2" data-testid="aui-push-artifact-result">
        <Tooltip content={message} triggerClassName="block w-full">
          <div>
            <InlineFilePreviewCard
              name={name}
              view={{ status: 'unavailable', message }}
              enlarged={false}
              showArtifactBadge
            />
          </div>
        </Tooltip>
      </div>
    );
  }

  return (
    <div className="my-2" data-testid="aui-push-artifact-result">
      <InlineFilePreviewCard
        name={name}
        view={previewView ?? { status: 'loading' }}
        enlarged={enlarged}
        showArtifactBadge
        downloadBusy={downloadBusy}
        {...(typeLabel != null ? { typeLabel } : {})}
        {...(onOpen != null ? { onEnlarge: onOpen } : {})}
        {...(onDownload != null ? { onDownload } : {})}
      />
    </div>
  );
}

declare module '../../theme/SlotsProvider.js' {
  interface AtomSlots {
    PushArtifactResult: typeof PushArtifactResult;
  }
}
