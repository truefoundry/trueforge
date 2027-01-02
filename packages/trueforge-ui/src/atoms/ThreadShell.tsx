import { forwardRef, type ComponentPropsWithRef, type CSSProperties, type ReactNode } from 'react';

import { cn } from './lib/cn.js';

/** Locates the scroll root from descendants that need to follow or restore its scroll position. */
export const THREAD_VIEWPORT_SELECTOR = '[data-slot="aui_thread-viewport"]';

const THREAD_EMPTY_MAX_WIDTH = '44rem';
const THREAD_MAX_WIDTH = '48rem';
const THREAD_CONTENT_MAX_WIDTH = `var(--thread-max-width, ${THREAD_EMPTY_MAX_WIDTH})`;

function threadMaxWidth(isEmpty: boolean | undefined): string {
  // Empty welcome stays at the original column; the first sent message widens transcript and composer together.
  return isEmpty === false ? THREAD_MAX_WIDTH : THREAD_EMPTY_MAX_WIDTH;
}

export type ThreadRootShellProps = ComponentPropsWithRef<'div'> & {
  /** True on a brand-new chat with no messages yet. */
  isEmpty?: boolean;
};

export const ThreadRootShell = forwardRef<HTMLDivElement, ThreadRootShellProps>(
  ({ className, style, isEmpty, ...rest }, ref) => {
    const cssVars: CSSProperties = {
      ['--thread-max-width' as string]: threadMaxWidth(isEmpty),
      ['--composer-padding' as string]: '8px',
    };
    return (
      <div
        ref={ref}
        className={cn(
          'font-sans-flex aui-root aui-thread-root bg-card-bg @container flex h-full min-h-0 w-full min-w-0 flex-col overflow-hidden',
          className,
        )}
        style={{ ...cssVars, ...style }}
        {...rest}
      />
    );
  },
);
ThreadRootShell.displayName = 'ThreadRootShell';

export type ThreadViewportShellProps = ComponentPropsWithRef<'div'> & {
  isEmpty?: boolean;
  /** Disable the inner scroll root when an ancestor owns the combined surface scroll. */
  scrollable?: boolean;
  /** Override the conversation content width without changing the scroll root width. */
  contentMaxWidth?: string;
  /** Column beside the messages inside the scroll root, so the scrollbar stays at the far right edge. */
  aside?: ReactNode;
};

export const ThreadViewportShell = forwardRef<HTMLDivElement, ThreadViewportShellProps>(
  ({ className, isEmpty, scrollable = true, contentMaxWidth, aside, children, ...rest }, ref) => (
    <div
      ref={ref}
      data-slot="aui_thread-viewport"
      className={cn(
        'relative flex min-h-0 min-w-0 flex-col',
        scrollable ? 'flex-1 overflow-x-hidden overflow-y-auto overscroll-contain' : 'shrink-0 overflow-visible',
        className,
      )}
      {...rest}
    >
      <div className="flex min-h-full w-full min-w-0 shrink-0 px-3">
        <div
          data-slot="aui_thread-content"
          className={cn(
            'mx-auto flex w-full min-w-0 flex-1 flex-col pt-3',
            isEmpty ? 'min-h-full justify-center pb-4' : 'pb-32',
          )}
          style={{ maxWidth: contentMaxWidth ?? THREAD_CONTENT_MAX_WIDTH }}
        >
          {children}
        </div>
        {aside}
      </div>
    </div>
  ),
);
ThreadViewportShell.displayName = 'ThreadViewportShell';

export type ThreadComposerAreaShellProps = ComponentPropsWithRef<'div'> & {
  isEmpty?: boolean;
};

export const ThreadComposerAreaShell = forwardRef<HTMLDivElement, ThreadComposerAreaShellProps>(
  ({ className, isEmpty, ...rest }, ref) => (
    <div
      ref={ref}
      data-slot="aui_thread-composer"
      className={cn(
        'aui-thread-composer bg-card-bg relative mx-auto flex w-full min-w-0 max-w-(--thread-max-width) shrink-0 flex-col gap-3 pb-[max(1rem,env(safe-area-inset-bottom,0px))] sm:gap-4 md:pb-[max(1.5rem,env(safe-area-inset-bottom,0px))]',
        !isEmpty && 'rounded-t-(--composer-radius)',
        className,
      )}
      {...rest}
    />
  ),
);
ThreadComposerAreaShell.displayName = 'ThreadComposerAreaShell';

export type MessageGroupProps = ComponentPropsWithRef<'div'>;

export const MessageGroup = forwardRef<HTMLDivElement, MessageGroupProps>(({ className, ...rest }, ref) => (
  <div
    ref={ref}
    data-slot="aui_message-group"
    className={cn('flex flex-col gap-y-4 empty:hidden', className)}
    {...rest}
  />
));
MessageGroup.displayName = 'MessageGroup';

declare module '../theme/SlotsProvider.js' {
  interface AtomSlots {
    ThreadRootShell: typeof ThreadRootShell;
    ThreadViewportShell: typeof ThreadViewportShell;
    ThreadComposerAreaShell: typeof ThreadComposerAreaShell;
    MessageGroup: typeof MessageGroup;
  }
}
