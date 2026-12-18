'use client';

import { useLayoutEffect, useMemo, useState } from 'react';

import { useTrackAnalytics } from '../analytics/AnalyticsProvider.js';
import { AnalyticsEvents } from '../analytics/events.js';
import type { FilePreviewPanelProps } from '../atoms/FilePreviewPanel.js';
import { auiButtonClass } from '../atoms/lib/buttonClasses.js';
import { useCompactLayout } from '../atoms/lib/CompactLayoutContext.js';
import { useIsMobile } from '../atoms/lib/useIsMobile.js';
import { LightTooltip } from '../atoms/primitives/Tooltip.js';
import { useFilePreview, type SandboxFilePreviewTarget } from '../filePreview/FilePreviewContext.js';
import { folderFileTarget } from '../filePreview/folderFileTarget.js';
import { clampPreviewWidth, defaultPreviewWidth, sessionArtifactsReservedPx } from '../filePreview/previewPaneWidth.js';
import { useLoadedFilePreview } from '../filePreview/useLoadedFilePreview.js';
import { useCanManageArtifact } from '../hooks/useCanManageArtifact.js';
import { Icon } from '../icons/Icon.js';
import { useSlot } from '../theme/SlotsProvider.js';
import { filenameFromPath, triggerBrowserDownload } from '../utils/triggerBrowserDownload.js';
import { FilePreviewFolderBrowserContainer } from './FilePreviewFolderBrowserContainer.js';
import { useSessionArtifactsVisible } from './SessionArtifactsContainer.js';
import { useToasterOptional } from './ToasterContainer.js';

const PREVIEW_WIDTH_KEY = 'trueforge.file-preview-width';

function readStoredPreviewWidth(): number | null {
  try {
    const raw = sessionStorage.getItem(PREVIEW_WIDTH_KEY);
    if (raw == null) return null;
    const value = Number(raw);
    return Number.isFinite(value) ? value : null;
  } catch {
    return null;
  }
}

function storePreviewWidth(widthPx: number) {
  try {
    sessionStorage.setItem(PREVIEW_WIDTH_KEY, String(Math.round(widthPx)));
  } catch {
    // Private browsing can reject storage. The width still applies for this view.
  }
}

/** The one file the panel previews: the target itself, or the file open in its folder (its entry file until another is picked). */
function activeFileTarget(
  target: SandboxFilePreviewTarget | null,
  selectedPath: string | null,
): SandboxFilePreviewTarget | null {
  if (target?.folder == null) return target;
  if (selectedPath == null) return null;
  return folderFileTarget({ target, folder: target.folder, path: selectedPath });
}

export type FilePreviewHostProps = {
  /** Fill the parent container instead of rendering as a resizable side pane. */
  fillContainer?: boolean;
};

/** Side pane, or a preview that fills its container; full page opens the same preview in a modal on top. */
export function FilePreviewHost({ fillContainer = false }: FilePreviewHostProps = {}) {
  const preview = useFilePreview();
  const FilePreviewPanel = useSlot('FilePreviewPanel');
  const ShareArtifactDialog = useSlot('ShareArtifactDialog');
  const compact = useCompactLayout();
  const isMobile = useIsMobile();
  const toaster = useToasterOptional();
  const track = useTrackAnalytics();
  const canManageArtifact = useCanManageArtifact(preview.target?.artifact);
  const artifactsListOpen = useSessionArtifactsVisible();
  const [reloadToken, setReloadToken] = useState(0);
  const [downloadBusy, setDownloadBusy] = useState(false);
  const [widthPx, setWidthPx] = useState<number | null>(readStoredPreviewWidth);
  const target = preview.target;
  const targetKey = target == null ? null : `${target.turnId}:${target.path}`;
  const [selection, setSelection] = useState<{ targetKey: string; path: string } | null>(null);
  // A pick belongs to the preview it was made in. It is dropped once that preview closes or another opens, so
  // reopening the same folder starts on its entry file, which the freshly mounted tree reveals.
  if (selection != null && selection.targetKey !== targetKey) setSelection(null);
  const picked = selection != null && selection.targetKey === targetKey ? selection.path : null;
  const selectedPath = picked ?? target?.folder?.entryPoint ?? null;
  const activeTarget = useMemo(() => activeFileTarget(target, selectedPath), [target, selectedPath]);
  const loaded = useLoadedFilePreview(activeTarget, reloadToken);
  const placement = fillContainer ? 'fill' : compact || isMobile ? 'overlay' : 'side';

  useLayoutEffect(() => {
    if (target == null || placement !== 'side') return;
    const row = document.querySelector('[data-slot="aui_file-preview-row"]');
    const rowWidth = row?.getBoundingClientRect().width ?? 0;
    if (rowWidth <= 0) return;
    const reservedPx = sessionArtifactsReservedPx(row);
    const next = clampPreviewWidth({
      requested: widthPx ?? defaultPreviewWidth(rowWidth),
      rowWidth,
      reservedPx,
    });
    if (widthPx == null || Math.abs(next - widthPx) > 1) setWidthPx(next);
  }, [artifactsListOpen, placement, target, widthPx]);

  if (target == null) return null;
  const shareArtifact = target.artifact;
  const reload = () => {
    track(AnalyticsEvents.FilePreview.RELOADED);
    setReloadToken(token => token + 1);
  };

  const handleSelectFile = (path: string) => {
    if (targetKey == null) return;
    track(AnalyticsEvents.FilePreview.FOLDER_FILE_SELECTED);
    setSelection({ targetKey, path });
  };

  const handleDownload = () => {
    if (downloadBusy || activeTarget == null) return;
    setDownloadBusy(true);
    void (async () => {
      try {
        const blob = loaded.blob ?? (await activeTarget.load());
        triggerBrowserDownload(blob, filenameFromPath(activeTarget.path));
      } catch (error) {
        if (toaster != null) toaster.showError(error);
        else console.error('Failed to download sandbox file', error);
      } finally {
        setDownloadBusy(false);
      }
    })();
  };

  const { folder } = target;
  // The previewed artifact decides Share, not the active chat session: the library opens artifacts of any session.
  const shareControl =
    shareArtifact == null || !canManageArtifact ? undefined : (
      <LightTooltip title="Share" side="bottom">
        <span className="inline-flex">
          <ShareArtifactDialog
            artifact={shareArtifact}
            trigger={
              <button
                type="button"
                aria-label={`Share ${shareArtifact.name}`}
                className={auiButtonClass({ variant: 'ghost', size: 'icon', className: 'h-7 w-7' })}
              >
                <Icon name="share" size={14} />
              </button>
            }
          />
        </span>
      </LightTooltip>
    );
  const panelProps: Omit<FilePreviewPanelProps, 'placement'> = {
    name: folder == null || selectedPath == null ? target.name : filenameFromPath(selectedPath),
    view: loaded.view,
    onClose: preview.close,
    onDownload: handleDownload,
    onReload: reload,
    downloadBusy,
    onEnterFullPage: () => preview.setPresentation('full'),
    onExitFullPage: () => preview.setPresentation('panel'),
    ...(shareControl === undefined ? {} : { shareControl }),
    ...(folder == null
      ? {}
      : {
          folder: {
            browser: (
              <FilePreviewFolderBrowserContainer
                key={targetKey}
                folder={folder}
                selectedPath={selectedPath}
                onSelect={handleSelectFile}
              />
            ),
            fileOpen: selectedPath != null,
          },
        }),
  };

  return (
    <>
      <FilePreviewPanel
        {...panelProps}
        placement={placement}
        covered={preview.presentation === 'full'}
        {...(placement === 'side' && widthPx != null ? { widthPx } : {})}
        {...(placement === 'side'
          ? {
              onWidthChange: (next: number) => {
                setWidthPx(next);
                storePreviewWidth(next);
              },
            }
          : {})}
      />
      {/* When maximized, a second panel opens in a modal; the pane underneath keeps its layout but not its frame. */}
      {preview.presentation === 'full' ? <FilePreviewPanel {...panelProps} placement="full" /> : null}
    </>
  );
}
