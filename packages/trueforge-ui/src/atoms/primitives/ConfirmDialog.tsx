'use client';

import type { ReactNode } from 'react';

import { Button } from './Button.js';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from './Dialog.js';
import { Spinner } from './Spinner.js';

export type ConfirmDialogProps = {
  title: string;
  description: ReactNode;
  confirmLabel?: string;
  confirmVariant?: 'destructive' | 'primary';
  busy?: boolean;
  /** Kept in the dialog so a rejected action explains why, such as agents still using the entry. */
  error?: string | null;
  onCancel: () => void;
  onConfirm: () => void;
};

/** "Remove skill?" → "Can't remove skill" so a refused delete is not another confirm. */
function refusedTitle(title: string): string {
  return title.replace(/\?$/, '').replace(/^Remove /i, "Can't remove ");
}

/** Render only while an action is pending; closing is the caller's `onCancel`. */
const ConfirmDialog = ({
  title,
  description,
  confirmLabel = 'Remove',
  confirmVariant = 'destructive',
  busy = false,
  error = null,
  onCancel,
  onConfirm,
}: ConfirmDialogProps) => {
  const refused = error != null && error !== '';
  const heading = refused ? refusedTitle(title) : title;

  return (
    <Dialog
      open
      onOpenChange={next => {
        if (!next) onCancel();
      }}
      aria-label={heading}
      className="max-w-md"
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{heading}</DialogTitle>
          {refused ? (
            <p role="alert" className="text-sm text-failure-bg">
              {error}
            </p>
          ) : (
            <p className="text-sm text-text-secondary">{description}</p>
          )}
        </DialogHeader>
      </DialogContent>
      <DialogFooter>
        {refused ? (
          <Button.Secondary type="button" onClick={onCancel}>
            Close
          </Button.Secondary>
        ) : (
          <>
            <Button.Secondary type="button" disabled={busy} onClick={onCancel}>
              Cancel
            </Button.Secondary>
            <Button variant={confirmVariant} type="button" disabled={busy} onClick={onConfirm}>
              {busy ? <Spinner size={14} className="mr-1.5" aria-hidden role="presentation" /> : null}
              {confirmLabel}
            </Button>
          </>
        )}
      </DialogFooter>
    </Dialog>
  );
};

export default ConfirmDialog;
