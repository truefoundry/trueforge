'use client';

import { useState, type ReactNode } from 'react';

import { Spinner } from '../atoms/primitives/Spinner.js';
import { Icon } from '../icons/Icon.js';
import { useSlot } from '../theme/SlotsProvider.js';
import { useArtifactAttachAction } from './artifacts/useArtifactAttachAction.js';
import type { DraftComposerAction } from './draft/DraftComposerActionsMenu.js';
import { Button } from './primitives/Button.js';

export type ComposerLeftSectionProps = {
  disabled: boolean;
  isRunning: boolean;
  onAttach?: () => void;
};

export type ComposerRightSectionProps = {
  disabled: boolean;
  isRunning: boolean;
};

export type ComposerSendButtonProps = {
  disabled: boolean;
  canSubmit: boolean;
  isRunning: boolean;
  /** True while a cancel request is in flight. */
  isCancelling?: boolean;
  /** True when the composer has trimmed text or attachments. */
  hasContent: boolean;
  blockedReason?: string;
  onSubmit: () => void;
  onCancel?: () => void;
};

export type ComposerLeftSectionSlot = (props: ComposerLeftSectionProps) => ReactNode;
export type ComposerRightSectionSlot = (props: ComposerRightSectionProps) => ReactNode;
export type ComposerSendButtonSlot = (props: ComposerSendButtonProps) => ReactNode;

/** Thread composers without a mutable draft spec attach files, and artifacts when the host has them. */
export function ComposerLeftSection({ disabled, onAttach }: ComposerLeftSectionProps) {
  const DraftComposerActionsMenu = useSlot('DraftComposerActionsMenu');
  // Controlled so the artifacts submenu can close the menu once something is attached.
  const [menuOpen, setMenuOpen] = useState(false);
  const artifactsAction = useArtifactAttachAction({ onClose: () => setMenuOpen(false) });
  if (!onAttach) return null;

  const actions: DraftComposerAction[] = [
    { id: 'attach', label: 'Add Files or photos', icon: 'paperclip', onSelect: onAttach },
    ...(artifactsAction == null ? [] : [artifactsAction]),
  ];

  return <DraftComposerActionsMenu disabled={disabled} actions={actions} open={menuOpen} onOpenChange={setMenuOpen} />;
}

export function ComposerRightSection(_: ComposerRightSectionProps): ReactNode {
  return null;
}

export function ComposerSendButton({
  canSubmit,
  isRunning,
  isCancelling = false,
  hasContent,
  blockedReason,
  onSubmit,
  onCancel,
}: ComposerSendButtonProps) {
  // Cancel only while busy with an empty composer. Content (even when Send is
  // blocked by a missing model) keeps the Send affordance. Keep the control
  // visible while cancel is in flight even if the thread already looks idle.
  if ((isRunning || isCancelling) && !hasContent) {
    return (
      <Button.Primary
        type="button"
        size="small"
        disabled={!onCancel || isCancelling}
        onClick={onCancel}
        aria-label={isCancelling ? 'Cancelling' : 'Cancel'}
      >
        <Spinner size={14} />
        {isCancelling ? 'Cancelling...' : 'Cancel'}
      </Button.Primary>
    );
  }

  const sendLabel = !canSubmit && blockedReason != null ? blockedReason : 'Send message';

  return (
    <Button.Primary
      type="button"
      size="icon"
      data-slot="aui_composer-send"
      className="shadow-none"
      disabled={!canSubmit}
      onClick={onSubmit}
      title={sendLabel}
      aria-label={sendLabel}
    >
      <Icon name="arrow-up" />
    </Button.Primary>
  );
}

declare module '../theme/SlotsProvider.js' {
  interface AtomSlots {
    ComposerLeftSection: ComposerLeftSectionSlot;
    ComposerRightSection: ComposerRightSectionSlot;
    ComposerSendButton: ComposerSendButtonSlot;
  }
}
