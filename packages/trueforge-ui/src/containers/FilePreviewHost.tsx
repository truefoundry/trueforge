'use client';

import { useLayoutEffect, useMemo, useState } from 'react';

import { useTrackAnalytics } from '../analytics/AnalyticsProvider.js';
import { AnalyticsEvents } from '../analytics/events.js';
import { auiButtonClass } from '../atoms/lib/buttonClasses.js';
import { cn } from '../atoms/lib/cn.js';
import { useCompactLayout } from '../atoms/lib/CompactLayoutContext.js';
import { useIsMobile } from '../atoms/lib/useIsMobile.js';
import { LightTooltip } from '../atoms/primitives/Tooltip.js';
import {
  filePreviewKey,
  useFilePreview,
  type FilePreviewTab,
  type SandboxFilePreviewTarget,
} from '../filePreview/FilePreviewContext.js';
import { folderFileTarget } from '../filePreview/folderFileTarget.js';
import { clampPreviewWidth, defaultPreviewWidth, sessionArtifactsReservedPx } from '../filePreview/previewPaneWidth.js';
import { useLoadedFilePreview } from '../filePreview/useLoadedFilePreview.js';
import { useArtifactAllows } from '../hooks/useArtifactAllows.js';
import { useCanManageArtifact } from '../hooks/useCanManageArtifact.js';
import { Icon } from '../icons/Icon.js';
import { useSlot } from '../theme/SlotsProvider.js';
import { filenameFromPath, triggerBrowserDownload } from '../utils/triggerBrowserDownload.js';
import { FilePreviewFolderBrowserContainer } from './FilePreviewFolderBrowserContainer.js';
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

/** A folder tab is named after the file open in it, like the header of a single preview. */
function tabItem({ key, target, pickedPath }: FilePreviewTab) {
  if (target.folder == null) return { key, name: target.name, path: target.path };
  const path = pickedPath ?? target.folder.entryPoint;
  return { key, name: filenameFromPath(path), path };
}

export type FilePreviewHostProps = {
  /** Fill the parent container instead of rendering as a resizable side pane. */
  fillContainer?: boolean;
  /** Portal target when expanded to full page (e.g. the layout main pane next to the sidebar). */
  fullPagePortalTarget?: HTMLElement | null;
  /** Maximize to the viewport edges (non-modal) instead of the portal target's rectangle. */
  fullPageEdgeToEdge?: boolean;
};

/** Side pane, or a preview that fills the chat column without covering the app sidebar. */
export function FilePreviewHost({
  fillContainer = false,
  fullPagePortalTarget,
  fullPageEdgeToEdge = false,
}: FilePreviewHostProps = {}) {
  const preview = useFilePreview();
  const FilePreviewPanel = useSlot('FilePreviewPanel');
  const ShareArtifactDialog = useSlot('ShareArtifactDialog');
  const compact = useCompactLayout();
  const isMobile = useIsMobile();
  const toaster = useToasterOptional();
  const track = useTrackAnalytics();
  const { canManage: canManageArtifact } = useCanManageArtifact(preview.target?.artifact);
  const { allows: artifactAllows } = useArtifactAllows(preview.target?.artifact);
  const [reloadToken, setReloadToken] = useState(0);
  const [downloadBusy, setDownloadBusy] = useState(false);
  const [widthPx, setWidthPx] = useState<number | null>(readStoredPreviewWidth);
  const target = preview.target;
  const targetKey = target == null ? null : filePreviewKey(target);
  const picked = preview.activeTab?.pickedPath ?? null;
  const selectedPath = picked ?? target?.folder?.entryPoint ?? null;
  const activeTarget = useMemo(() => activeFileTarget(target, selectedPath), [target, selectedPath]);
  const loaded = useLoadedFilePreview(activeTarget, reloadToken);
  const placement =
    preview.presentation === 'full' ? 'full' : fillContainer ? 'fill' : compact || isMobile ? 'overlay' : 'side';

  // Side width comes from the row DOM. Remeasure when the chat artifacts sibling opens/closes — do not
  // observe the whole row (our pane is inside it and would ResizeObserver-loop). No AUI dependency so
  // session detail / artifacts pages can mount this host without a blank runtime.
  useLayoutEffect(() => {
    if (target == null || placement !== 'side') return;
    const row = document.querySelector('[data-slot="aui_file-preview-row"]');
    if (row == null) return;

    const measure = () => {
      const rowWidth = row.getBoundingClientRect().width;
      if (rowWidth <= 0) return;
      const reservedPx = sessionArtifactsReservedPx(row);
      setWidthPx(prev => {
        const next = clampPreviewWidth({
          requested: prev ?? defaultPreviewWidth(rowWidth),
          rowWidth,
          reservedPx,
        });
        return prev != null && Math.abs(next - prev) <= 1 ? prev : next;
      });
    };

    measure();
    const artifactsCol = row.querySelector('[data-slot="aui_session-artifacts"]');
    if (artifactsCol == null || typeof MutationObserver !== 'function') return;
    const observer = new MutationObserver(measure);
    observer.observe(artifactsCol, { attributes: true, attributeFilter: ['data-state'] });
    return () => observer.disconnect();
  }, [placement, target]);

  if (target == null) return null;
  const shareArtifact = target.artifact;
  const reload = () => {
    track(AnalyticsEvents.FilePreview.RELOADED);
    setReloadToken(token => token + 1);
  };

  const handleSelectFile = (path: string) => {
    if (targetKey == null) return;
    track(AnalyticsEvents.FilePreview.FOLDER_FILE_SELECTED);
    preview.selectFolderFile({ tabKey: targetKey, path });
  };

  const handleSelectTab = (key: string) => {
    if (key === targetKey) return;
    track(AnalyticsEvents.FilePreview.TAB_SELECTED);
    preview.selectTab(key);
  };

  const handleCloseTab = (key: string) => {
    track(AnalyticsEvents.FilePreview.TAB_CLOSED);
    preview.closeTab(key);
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
  // Fill without a portal target is already the whole drawer; expand would not change the layout.
  const canExpandFullPage = !fillContainer || fullPagePortalTarget != null;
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
  // Chat side pane leaves the flex flow when full (`absolute`). Keep its width so chat/artifacts
  // do not expand, otherwise minimize clip-path ends on a layout that has already shifted (jitter).
  const reserveSideSlot = placement === 'full' && !fillContainer && !compact && !isMobile;
  // Sandbox files have no artifact grants; an artifact's bytes need READ on that artifact.
  const canDownload = shareArtifact == null || artifactAllows('READ');
  const panel = (
    <FilePreviewPanel
      name={folder == null || selectedPath == null ? target.name : filenameFromPath(selectedPath)}
      placement={placement}
      view={loaded.view}
      onClose={preview.close}
      {...(canDownload ? { onDownload: handleDownload } : {})}
      onReload={reload}
      downloadBusy={downloadBusy}
      {...(targetKey == null || preview.tabs.length < 2
        ? {}
        : {
            tabs: {
              items: preview.tabs.map(tabItem),
              activeKey: targetKey,
              onSelect: handleSelectTab,
              onClose: handleCloseTab,
            },
          })}
      {...(shareControl === undefined ? {} : { shareControl })}
      {...(canExpandFullPage
        ? {
            onEnterFullPage: () => preview.setPresentation('full'),
            onExitFullPage: () => preview.setPresentation('panel'),
          }
        : {})}
      {...(fullPagePortalTarget !== undefined ? { fullPagePortalTarget } : {})}
      fullPageEdgeToEdge={fullPageEdgeToEdge}
      {...(folder == null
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
          })}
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
  );

  return (
    <>
      {reserveSideSlot ? (
        <div
          aria-hidden
          data-slot="aui_file-preview-slot"
          className={cn('pointer-events-none invisible h-full shrink-0', widthPx == null && 'w-1/2')}
          style={widthPx != null ? { width: `${widthPx}px` } : undefined}
        />
      ) : null}
      {panel}
    </>
  );
}
