'use client';

import { Icon } from '../../icons/Icon.js';
import { auiInputClass } from '../lib/inputClasses.js';
import { Button } from '../primitives/Button.js';
import { Dialog } from '../primitives/Dialog.js';

export type ScheduleTaskFullScreenEditorProps = {
  open: boolean;
  value: string;
  onChange: (value: string) => void;
  onClose: () => void;
  placeholder?: string;
};

export function ScheduleTaskFullScreenEditor({
  open,
  value,
  onChange,
  onClose,
  placeholder,
}: ScheduleTaskFullScreenEditorProps) {
  return (
    <Dialog
      open={open}
      onOpenChange={nextOpen => !nextOpen && onClose()}
      aria-label="Edit task full screen"
      className="h-[calc(100dvh-2rem)] max-h-none w-[calc(100vw-2rem)] max-w-none"
    >
      {open ? (
        <>
          <div className="border-border flex items-center justify-between gap-3 border-b px-4 py-2">
            <h2 className="text-text-primary text-sm font-semibold">Task</h2>
            <Button.Ghost
              type="button"
              size="icon"
              aria-label="Exit full screen"
              title="Exit full screen"
              className="size-7"
              onClick={onClose}
            >
              <Icon name="compress" className="size-4" />
            </Button.Ghost>
          </div>
          <div className="flex min-h-0 flex-1 p-4">
            <textarea
              aria-label="Task (full screen)"
              value={value}
              onChange={event => onChange(event.target.value)}
              placeholder={placeholder}
              className={auiInputClass('min-h-0 flex-1 resize-none py-2')}
              autoFocus
            />
          </div>
        </>
      ) : null}
    </Dialog>
  );
}

declare module '../../theme/SlotsProvider.js' {
  interface AtomSlots {
    ScheduleTaskFullScreenEditor: typeof ScheduleTaskFullScreenEditor;
  }
}
