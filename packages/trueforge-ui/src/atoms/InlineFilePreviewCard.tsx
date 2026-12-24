'use client';

import { Icon } from '../icons/Icon.js';
import { useSlot, useThemeMode } from '../theme/SlotsProvider.js';
import type { FilePreviewView } from './FilePreviewPanel.js';
import { auiButtonClass } from './lib/buttonClasses.js';
import { cn } from './lib/cn.js';
import { keepThumbnailInert } from './lib/keepThumbnailInert.js';
import { Badge } from './primitives/Badge.js';
import { Spinner } from './primitives/Spinner.js';
import { Tooltip } from './primitives/Tooltip.js';

/**
 * Clip Prism/Markdown chrome so a card thumbnail never scrolls and always fills the frame.
 * Prism oneDark paints a block background on `code` (not only `pre`); leave that on and the
 * wrapped text looks selected against the card surface.
 */
const SOURCE_THUMBNAIL_OVERFLOW_CLASS = cn(
  'h-full w-full min-w-0 overflow-hidden',
  '[&_.aui-markdown]:h-full [&_.aui-markdown]:w-full [&_.aui-markdown]:max-w-none [&_.aui-markdown]:overflow-hidden',
  '[&_.aui-syntax-highlighter]:my-0 [&_.aui-syntax-highlighter]:h-full [&_.aui-syntax-highlighter]:w-full [&_.aui-syntax-highlighter]:max-w-none [&_.aui-syntax-highlighter]:!overflow-hidden [&_.aui-syntax-highlighter]:rounded-none [&_.aui-syntax-highlighter]:!bg-transparent',
  '[&_.aui-syntax-highlighter_pre]:!m-0 [&_.aui-syntax-highlighter_pre]:!h-full [&_.aui-syntax-highlighter_pre]:!w-full [&_.aui-syntax-highlighter_pre]:!max-w-none [&_.aui-syntax-highlighter_pre]:!overflow-hidden [&_.aui-syntax-highlighter_pre]:!bg-transparent [&_.aui-syntax-highlighter_pre]:!p-0 [&_.aui-syntax-highlighter_pre]:![text-shadow:none]',
  '[&_.aui-syntax-highlighter_code]:!bg-transparent [&_.aui-syntax-highlighter_code]:!whitespace-pre-wrap [&_.aui-syntax-highlighter_code]:!break-all [&_.aui-syntax-highlighter_code]:![text-shadow:none]',
  '[&_.aui-syntax-highlighter_span]:!bg-transparent',
  '[&_.aui-inline-code]:!bg-transparent [&_.aui-inline-code]:rounded-none [&_.aui-inline-code]:px-0',
  '[&_.aui-syntax-highlighter_button]:hidden',
);

export type InlineFilePreviewCardProps = {
  name: string;
  view: FilePreviewView;
  enlarged: boolean;
  /** Omit while the file is still loading so the thumbnail is not clickable yet. */
  onEnlarge?: () => void;
  onSave?: () => void;
  saveDisabled?: boolean;
  /** When true, show an Artifact badge instead of a save control (already-saved push results). */
  showArtifactBadge?: boolean;
  onDownload?: () => void;
  downloadHref?: string;
  downloadBusy?: boolean;
  /** Short file type (e.g. `ZIP`) shown on the card when the file has no inline preview. */
  typeLabel?: string;
};

/** Files with nothing readable to excerpt show their type instead of a text snapshot. */
function typeThumbnail(view: FilePreviewView): { icon: string; label: string } | null {
  if (view.status === 'document') {
    return view.format === 'xlsx' ? { icon: 'file-spreadsheet', label: 'XLSX' } : { icon: 'file-text', label: 'DOCX' };
  }
  if (view.status === 'media' && view.media === 'audio') return { icon: 'file-audio', label: 'Audio' };
  if (view.status === 'media' && view.media === 'video') return { icon: 'file-video', label: 'Video' };
  return null;
}

function Thumbnail({ name, view }: { name: string; view: FilePreviewView }) {
  if (view.status === 'loading') {
    return (
      <div className="flex aspect-video items-center justify-center bg-primary-bg text-text-secondary">
        <Spinner size={16} />
      </div>
    );
  }

  if (view.status === 'html') {
    return (
      <div className="@container relative aspect-video overflow-hidden bg-white">
        <iframe
          title={`Thumbnail of ${name}`}
          // Scripts paint the page. Forms and popups stay off so a card cannot leave the thread on its own.
          sandbox="allow-scripts"
          referrerPolicy="no-referrer"
          srcDoc={view.text}
          tabIndex={-1}
          // Desktop-sized frame, scaled into the card so the page lays out as it will when enlarged.
          style={{ width: '80rem', height: '45rem', transform: 'scale(calc(100cqw / 80rem))' }}
          className="pointer-events-none absolute top-0 left-0 origin-top-left border-0"
        />
      </div>
    );
  }

  if (view.status === 'svg') {
    return (
      <div className="aspect-video overflow-hidden bg-white">
        <iframe
          title={`Thumbnail of ${name}`}
          sandbox=""
          referrerPolicy="no-referrer"
          srcDoc={view.text}
          tabIndex={-1}
          className="pointer-events-none h-full w-full border-0"
        />
      </div>
    );
  }

  if (view.status === 'media' && view.media === 'image') {
    return (
      <div className="aspect-video overflow-hidden bg-primary-bg">
        <img src={view.objectUrl} alt="" className="h-full w-full object-cover object-top" />
      </div>
    );
  }

  if (view.status === 'media' && view.media === 'pdf') {
    return (
      <iframe
        title={`Thumbnail of ${name}`}
        src={view.objectUrl}
        tabIndex={-1}
        className="pointer-events-none aspect-video w-full border-0 bg-white"
      />
    );
  }

  if (
    view.status === 'text' ||
    view.status === 'markdown' ||
    view.status === 'table' ||
    view.status === 'json' ||
    view.status === 'notebook' ||
    view.status === 'mermaid'
  ) {
    return <SourceThumbnail name={name} view={view} />;
  }

  const typeBadge = typeThumbnail(view);
  if (typeBadge != null) {
    return (
      <div className="flex aspect-video flex-col items-center justify-center gap-2 bg-primary-bg text-text-secondary">
        <Icon name={typeBadge.icon} size={28} />
        <span className="text-xs font-medium">{typeBadge.label}</span>
      </div>
    );
  }

  return (
    <div className="flex aspect-video items-center justify-center bg-primary-bg px-4 text-center text-xs text-text-secondary">
      Open the preview to read this file.
    </div>
  );
}

function thumbnailLanguage(
  view: Extract<FilePreviewView, { status: 'text' | 'json' | 'notebook' | 'markdown' | 'table' | 'mermaid' }>,
) {
  if (view.status === 'text') return view.language === undefined ? {} : { language: view.language };
  if (view.status === 'json' || view.status === 'notebook') return { language: 'json' };
  return {};
}

function SourceThumbnail({
  name,
  view,
}: {
  name: string;
  view: Extract<FilePreviewView, { status: 'text' | 'markdown' | 'table' | 'json' | 'notebook' | 'mermaid' }>;
}) {
  const Markdown = useSlot('Markdown');
  const SyntaxHighlighter = useSlot('SyntaxHighlighter');
  const darkTheme = useThemeMode() === 'dark';
  const snippet = view.text.slice(0, 2000);

  return (
    <div title={`Thumbnail of ${name}`} className="aspect-video overflow-hidden bg-card-bg">
      <div
        className={cn(
          'pointer-events-none h-full w-full overflow-hidden p-3 text-[0.625rem] leading-relaxed text-text-primary',
          SOURCE_THUMBNAIL_OVERFLOW_CLASS,
        )}
      >
        {view.status === 'markdown' ? (
          <Markdown content={snippet} className="text-[0.625rem] leading-relaxed" />
        ) : (
          <SyntaxHighlighter
            code={snippet}
            darkTheme={darkTheme}
            className="m-0 h-full w-full !overflow-hidden rounded-none text-[0.625rem] leading-relaxed"
            {...thumbnailLanguage(view)}
          />
        )}
      </div>
    </div>
  );
}

function DownloadControl({
  name,
  onDownload,
  downloadHref,
  downloadBusy,
}: {
  name: string;
  onDownload?: () => void;
  downloadHref?: string;
  downloadBusy: boolean;
}) {
  const className = auiButtonClass({
    variant: 'ghost',
    size: 'icon',
    className: 'h-7 w-7 text-text-primary',
  });
  const label = downloadBusy ? `Downloading ${name}` : `Download ${name}`;
  const icon = downloadBusy ? <Spinner size={14} /> : <Icon name="download" size={14} />;

  if (onDownload != null) {
    return (
      <button
        type="button"
        onClick={onDownload}
        disabled={downloadBusy}
        aria-busy={downloadBusy || undefined}
        aria-label={label}
        title="Download"
        className={className}
      >
        {icon}
      </button>
    );
  }

  if (downloadHref == null) return null;
  return (
    <a href={downloadHref} download={name} aria-label={label} title="Download" className={className}>
      {icon}
    </a>
  );
}

/** Save control shared by chat artifact cards and chips. */
export function SaveArtifactButton({
  name,
  onSave,
  disabled = false,
}: {
  name: string;
  onSave: () => void;
  disabled?: boolean;
}) {
  const button = (
    <button
      type="button"
      disabled={disabled}
      onClick={event => {
        event.stopPropagation();
        if (disabled) return;
        onSave();
      }}
      aria-label={`Save ${name}`}
      className={auiButtonClass({
        variant: 'ghost',
        size: 'small',
        className: 'h-7 text-primary-button-bg disabled:pointer-events-none',
      })}
    >
      <Icon name="plus" size={14} />
      Save
    </button>
  );

  if (disabled) {
    return (
      <Tooltip content="Available after the response is complete" interactive={false}>
        <span className="inline-flex">{button}</span>
      </Tooltip>
    );
  }

  return (
    <Tooltip content="Save as artifact" interactive={false}>
      {button}
    </Tooltip>
  );
}

export function InlineFilePreviewCard({
  name,
  view,
  enlarged,
  onEnlarge,
  onSave,
  saveDisabled = false,
  showArtifactBadge = false,
  onDownload,
  downloadHref,
  downloadBusy = false,
  typeLabel,
}: InlineFilePreviewCardProps) {
  // Binary, empty, oversized, or failed-to-load files have no thumbnail, so the card is a plain row with Save / Download.
  // A folder keeps `onEnlarge` so its other files stay reachable in the panel.
  if (view.status === 'unavailable' || view.status === 'error') {
    const fileSummary = (
      <div className="flex min-w-0 items-center gap-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary-bg text-text-secondary">
          <Icon name="file" size={16} />
        </span>
        <div className="flex min-w-0 flex-col">
          <span className="truncate text-sm text-text-primary">{name}</span>
          {typeLabel != null ? <span className="text-xs text-text-secondary">{typeLabel}</span> : null}
        </div>
      </div>
    );
    return (
      <article
        data-slot="aui_inline-file-preview"
        className={cn(
          'flex w-full max-w-100 items-center justify-between gap-3 rounded-xl border bg-card-bg p-3',
          enlarged ? 'border-primary-button-bg' : 'border-border',
        )}
      >
        {onEnlarge != null ? (
          <button
            type="button"
            onClick={onEnlarge}
            aria-pressed={enlarged}
            aria-label={`Enlarge preview of ${name}`}
            className="min-w-0 flex-1 cursor-pointer text-left"
          >
            {fileSummary}
          </button>
        ) : (
          <div className="min-w-0 flex-1">{fileSummary}</div>
        )}
        <div className="flex shrink-0 items-center gap-1">
          {showArtifactBadge ? (
            <Badge variant="secondary" shape="pill" size="sm" className="text-primary-button-bg">
              <Icon name="check" size={12} aria-hidden />
              Artifact
            </Badge>
          ) : onSave != null ? (
            <SaveArtifactButton name={name} onSave={onSave} disabled={saveDisabled} />
          ) : null}
          <DownloadControl
            name={name}
            downloadBusy={downloadBusy}
            {...(onDownload != null ? { onDownload } : {})}
            {...(downloadHref != null ? { downloadHref } : {})}
          />
        </div>
      </article>
    );
  }

  return (
    <article
      data-slot="aui_inline-file-preview"
      className={cn(
        'w-full max-w-80 overflow-hidden rounded-lg border bg-card-bg shadow-sm',
        enlarged ? 'border-primary-button-bg' : 'border-border',
      )}
    >
      <div className="relative">
        <div aria-hidden="true" ref={keepThumbnailInert}>
          <Thumbnail name={name} view={view} />
        </div>
        {onEnlarge != null ? (
          <button
            type="button"
            onClick={onEnlarge}
            aria-pressed={enlarged}
            aria-label={`Enlarge preview of ${name}`}
            className="absolute inset-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary-button-bg"
          />
        ) : null}
      </div>
      <footer className="flex items-center gap-1 border-t border-border px-2.5 py-1.5">
        <span className="min-w-0 flex-1 truncate text-sm text-text-primary">{name}</span>
        {showArtifactBadge ? (
          <Badge variant="secondary" shape="pill" size="sm" className="text-primary-button-bg">
            <Icon name="check" size={12} aria-hidden />
            Artifact
          </Badge>
        ) : onSave != null ? (
          <SaveArtifactButton name={name} onSave={onSave} disabled={saveDisabled} />
        ) : null}
        <DownloadControl
          name={name}
          downloadBusy={downloadBusy}
          {...(onDownload != null ? { onDownload } : {})}
          {...(downloadHref != null ? { downloadHref } : {})}
        />
      </footer>
    </article>
  );
}
