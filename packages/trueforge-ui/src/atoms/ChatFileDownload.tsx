'use client';

import { useMemo, useState } from 'react';

import {
  useFilePreviewLoader,
  useFilePreviewTurnId,
  useOptionalFilePreview,
  type SandboxFilePreviewTarget,
} from '../filePreview/FilePreviewContext.js';
import { fileTypeLabel } from '../filePreview/readFilePreview.js';
import { useLoadedFilePreview } from '../filePreview/useLoadedFilePreview.js';
import { useSaveArtifactPrompt } from '../hooks/useSaveArtifactPrompt.js';
import { Icon } from '../icons/Icon.js';
import { InlineFilePreviewCard, SaveArtifactButton } from './InlineFilePreviewCard.js';
import { cn } from './lib/cn.js';
import { Spinner } from './primitives/Spinner.js';
import { Tooltip } from './primitives/Tooltip.js';

export type ChatFileDownloadFile = {
  name: string;
  path: string;
};

export type ChatFileDownloadProps = {
  files: ChatFileDownloadFile[];
  fileDownloadBaseUrl?: string;
  onDownloadArtifact?: (path: string, filename: string) => Promise<void>;
  readOnly?: boolean;
  /** Shown on hover when `readOnly` is true. */
  readOnlyTooltip?: string;
};

// Artifact paths are model-authored, so a name may carry characters that change what the
// URL means. Encode per segment so `/` keeps its structural role and the rest stays literal.
function encodeArtifactPath(path: string): string {
  return path.split('/').map(encodeURIComponent).join('/');
}

export function ChatFileDownload({
  files,
  fileDownloadBaseUrl,
  onDownloadArtifact,
  readOnly,
  readOnlyTooltip,
}: ChatFileDownloadProps) {
  const [downloadingPath, setDownloadingPath] = useState<string | null>(null);
  const preview = useOptionalFilePreview();
  const previewTurnId = useFilePreviewTurnId();
  const loadPreviewFile = useFilePreviewLoader();
  const startDownload = ({ path, name }: { path: string; name: string }) => {
    if (!onDownloadArtifact || downloadingPath === path) return;
    setDownloadingPath(path);
    void onDownloadArtifact(path, name).finally(() => {
      setDownloadingPath(current => (current === path ? null : current));
    });
  };

  // Live chat: cards for every sandbox file. Session detail / read-only: chips only (no sandbox preview).
  if (preview != null && previewTurnId != null && loadPreviewFile != null && readOnly !== true) {
    const turnId = previewTurnId;
    const loadFile = loadPreviewFile;
    return (
      <div className="my-2 flex flex-wrap gap-2">
        {files.map(file => {
          const href =
            fileDownloadBaseUrl != null ? `${fileDownloadBaseUrl}${encodeArtifactPath(file.path)}` : undefined;
          return (
            <VisualSandboxFile
              key={file.path}
              name={file.name}
              path={file.path}
              turnId={turnId}
              enlarged={preview.target?.path === file.path && preview.target.turnId === turnId}
              onEnlarge={() => {
                preview.open({
                  name: file.name,
                  path: file.path,
                  turnId,
                  load: () => loadFile(file.path),
                });
              }}
              downloadBusy={downloadingPath === file.path}
              {...(onDownloadArtifact != null
                ? { onDownload: () => startDownload({ path: file.path, name: file.name }) }
                : {})}
              {...(href != null ? { downloadHref: href } : {})}
            />
          );
        })}
      </div>
    );
  }

  return (
    <details
      open
      className="aui-sandbox-artifacts group my-2 overflow-hidden rounded-lg border border-primary-button-bg/20 bg-card-bg"
      data-testid="aui-sandbox-artifacts"
    >
      <summary className="min-h-9 cursor-pointer list-none bg-primary-button-bg/5 px-3 py-2 text-xs font-medium leading-none text-primary-button-bg [&::-webkit-details-marker]:hidden">
        <span className="inline-flex items-center gap-1">
          <Icon name="chevron-down" size={13} className="shrink-0 transition-transform group-open:rotate-180" />
          <Icon name="file" size={16} className="shrink-0" />
          <span className="leading-none">
            {files.length} {files.length === 1 ? 'file' : 'files'} generated
          </span>
        </span>
      </summary>

      <div className="flex flex-wrap items-center gap-y-1 px-3 py-2">
        {files.map(file => (
          <ArtifactChip
            key={file.path}
            file={file}
            downloadingPath={downloadingPath}
            onStartDownload={startDownload}
            {...(fileDownloadBaseUrl != null ? { fileDownloadBaseUrl } : {})}
            {...(onDownloadArtifact != null ? { onDownloadArtifact } : {})}
            {...(readOnly != null ? { readOnly } : {})}
            {...(readOnlyTooltip != null ? { readOnlyTooltip } : {})}
          />
        ))}
      </div>
    </details>
  );
}

function VisualSandboxFile({
  name,
  path,
  turnId,
  enlarged,
  onEnlarge,
  onDownload,
  downloadHref,
  downloadBusy,
}: {
  name: string;
  path: string;
  turnId: string;
  enlarged: boolean;
  onEnlarge: () => void;
  onDownload?: () => void;
  downloadHref?: string;
  downloadBusy: boolean;
}) {
  const loadFile = useFilePreviewLoader();
  const { onSave, saveDisabled, showSave } = useSaveArtifactPrompt({ path });
  const target = useMemo((): SandboxFilePreviewTarget | null => {
    if (loadFile == null) return null;
    return { name, path, turnId, load: () => loadFile(path) };
  }, [loadFile, name, path, turnId]);
  const loaded = useLoadedFilePreview(target, 0);
  const typeLabel = fileTypeLabel({ name, path });
  // A sandbox file with no preview has nothing in the panel beyond Download, so its card stays a plain row.
  const hasPreview = loaded.view.status !== 'unavailable' && loaded.view.status !== 'error';

  return (
    <InlineFilePreviewCard
      name={name}
      view={loaded.view}
      enlarged={enlarged}
      {...(hasPreview ? { onEnlarge } : {})}
      {...(showSave ? { onSave, saveDisabled } : {})}
      downloadBusy={downloadBusy}
      {...(typeLabel != null ? { typeLabel } : {})}
      {...(onDownload != null ? { onDownload } : {})}
      {...(downloadHref != null ? { downloadHref } : {})}
    />
  );
}

function ArtifactChipSave({ name, path }: { name: string; path: string }) {
  const { onSave, saveDisabled, showSave } = useSaveArtifactPrompt({ path });
  if (!showSave) return null;
  return <SaveArtifactButton name={name} onSave={onSave} disabled={saveDisabled} />;
}

function ArtifactChipDownload({
  name,
  path,
  href,
  isDownloading,
  onDownloadArtifact,
  onStartDownload,
}: {
  name: string;
  path: string;
  href: string | undefined;
  isDownloading: boolean;
  onDownloadArtifact?: (path: string, filename: string) => Promise<void>;
  onStartDownload: (file: { path: string; name: string }) => void;
}) {
  const canDownload = Boolean(onDownloadArtifact || href);
  const label = isDownloading ? `Downloading ${name}` : `Download ${name}`;

  if (!canDownload) {
    return (
      <span aria-label={label} className="inline-flex items-center text-text-primary pointer-events-none opacity-60">
        <Icon name="download" size={14} />
      </span>
    );
  }

  if (onDownloadArtifact) {
    return (
      <button
        type="button"
        onClick={() => onStartDownload({ path, name })}
        disabled={isDownloading}
        aria-busy={isDownloading || undefined}
        aria-label={label}
        title={label}
        className={cn(
          'inline-flex items-center text-text-primary',
          isDownloading ? 'cursor-progress' : 'cursor-pointer hover:text-text-primary',
        )}
      >
        {isDownloading ? <Spinner size={14} /> : <Icon name="download" size={14} />}
      </button>
    );
  }

  return (
    <a
      href={href}
      download={name}
      aria-label={label}
      title={label}
      className="inline-flex items-center text-text-primary hover:text-text-primary"
    >
      <Icon name="download" size={14} />
    </a>
  );
}

function ArtifactChip({
  file,
  downloadingPath,
  onStartDownload,
  fileDownloadBaseUrl,
  onDownloadArtifact,
  readOnly,
  readOnlyTooltip,
}: {
  file: ChatFileDownloadFile;
  downloadingPath: string | null;
  onStartDownload: (file: { path: string; name: string }) => void;
  fileDownloadBaseUrl?: string;
  onDownloadArtifact?: (path: string, filename: string) => Promise<void>;
  readOnly?: boolean;
  readOnlyTooltip?: string;
}) {
  const { name, path } = file;

  if (readOnly) {
    const itemClassName =
      'mr-3 inline-flex min-h-7 items-center gap-1.5 border-r border-border pr-3 text-xs text-text-secondary last:mr-0 last:border-r-0 last:pr-0';
    const label = (
      <>
        <Icon name="file" size={14} className="shrink-0" />
        <span className="leading-none">{name}</span>
      </>
    );
    if (readOnlyTooltip) {
      return (
        <Tooltip content={readOnlyTooltip} triggerClassName={itemClassName}>
          <span className="inline-flex items-center gap-1.5">{label}</span>
        </Tooltip>
      );
    }
    return <span className={itemClassName}>{label}</span>;
  }

  const href = fileDownloadBaseUrl ? `${fileDownloadBaseUrl}${encodeArtifactPath(path)}` : undefined;
  const isDownloading = downloadingPath === path;

  return (
    <span className="mr-3 inline-flex min-h-7 items-center gap-2.5 border-r border-border pr-3 last:mr-0 last:border-r-0 last:pr-0">
      <span className="inline-flex items-center gap-1.5 text-xs text-text-primary">
        <Icon name="file" size={14} className="shrink-0 text-text-secondary" />
        <span className="leading-none">{name}</span>
      </span>
      <span className="inline-flex items-center gap-1">
        <ArtifactChipSave name={name} path={path} />
        <ArtifactChipDownload
          name={name}
          path={path}
          href={href}
          isDownloading={isDownloading}
          onStartDownload={onStartDownload}
          {...(onDownloadArtifact != null ? { onDownloadArtifact } : {})}
        />
      </span>
    </span>
  );
}

declare module '../theme/SlotsProvider.js' {
  interface AtomSlots {
    ChatFileDownload: typeof ChatFileDownload;
  }
}
