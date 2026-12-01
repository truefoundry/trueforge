'use client';

import { useRef, useState, type ReactNode, type RefObject } from 'react';
import { MermaidBlock } from 'react-markdown-mermaid';

import { Icon } from '../icons/Icon.js';
import { useSlot } from '../theme/SlotsProvider.js';
import { cn } from './lib/cn.js';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from './primitives/Dialog.js';
import { IconButton } from './primitives/IconButton.js';

export type MermaidDiagramProps = {
  code: string;
  darkTheme?: boolean;
  className?: string;
};

function downloadSvgFromRoot({ root, filename }: { root: HTMLElement; filename: string }): boolean {
  const svg = root.querySelector('svg');
  if (svg == null) return false;

  const clone = svg.cloneNode(true);
  if (!(clone instanceof SVGElement)) return false;
  if (!clone.getAttribute('xmlns')) {
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  }

  const payload = new XMLSerializer().serializeToString(clone);
  const blob = new Blob([payload], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
  return true;
}

function ToolbarButton({
  label,
  onClick,
  disabled,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <IconButton
      type="button"
      variant="ghost"
      tooltip={label}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className="h-7 w-7"
    >
      {children}
    </IconButton>
  );
}

function MermaidBody({
  code,
  darkTheme,
  view,
  previewRef,
  className,
}: {
  code: string;
  darkTheme: boolean;
  view: 'preview' | 'source';
  previewRef?: RefObject<HTMLDivElement | null>;
  className?: string;
}) {
  const SyntaxHighlighter = useSlot('SyntaxHighlighter');

  if (view === 'preview') {
    return (
      <div
        ref={previewRef}
        className={cn('aui-mermaid-preview overflow-auto p-2', className)}
        data-testid="aui-mermaid-preview"
      >
        <MermaidBlock
          code={code}
          className="aui-mermaid"
          mermaidConfig={{
            startOnLoad: false,
            theme: darkTheme ? 'dark' : 'default',
            flowchart: { useMaxWidth: true },
          }}
        />
      </div>
    );
  }

  return (
    <div className={cn('aui-mermaid-source', className)} data-testid="aui-mermaid-source">
      <SyntaxHighlighter code={code} language="mermaid" darkTheme={darkTheme} className="my-0 rounded-none" />
    </div>
  );
}

function MermaidToolbarActions({
  view,
  copied,
  onToggleView,
  onCopy,
  onDownload,
  onMaximize,
  onMinimize,
}: {
  view: 'preview' | 'source';
  copied: boolean;
  onToggleView: () => void;
  onCopy: () => void;
  onDownload: () => void;
  onMaximize?: () => void;
  onMinimize?: () => void;
}) {
  const isPreview = view === 'preview';

  return (
    <div className="flex items-center gap-0.5">
      <ToolbarButton label={isPreview ? 'Show source' : 'Show preview'} onClick={onToggleView}>
        <Icon name={isPreview ? 'code' : 'chart'} size="0.875em" />
      </ToolbarButton>
      <ToolbarButton label={copied ? 'Copied!' : 'Copy source'} onClick={onCopy}>
        <Icon name={copied ? 'check' : 'copy'} size="0.875em" />
      </ToolbarButton>
      <ToolbarButton label="Download SVG" disabled={!isPreview} onClick={onDownload}>
        <Icon name="download" size="0.875em" />
      </ToolbarButton>
      {onMaximize != null ? (
        <ToolbarButton label="Maximize" onClick={onMaximize}>
          <Icon name="expand" size="0.875em" />
        </ToolbarButton>
      ) : null}
      {onMinimize != null ? (
        <ToolbarButton label="Minimize" onClick={onMinimize}>
          <Icon name="compress" size="0.875em" />
        </ToolbarButton>
      ) : null}
    </div>
  );
}

export function MermaidDiagram({ code, darkTheme = false, className }: MermaidDiagramProps) {
  const [view, setView] = useState<'preview' | 'source'>('preview');
  const [copied, setCopied] = useState(false);
  const [maximized, setMaximized] = useState(false);
  const previewRootRef = useRef<HTMLDivElement>(null);
  const maximizedPreviewRootRef = useRef<HTMLDivElement>(null);

  const handleCopy = () => {
    void navigator.clipboard.writeText(code).then(() => {
      setCopied(true);
      window.setTimeout(() => {
        setCopied(false);
      }, 2000);
    });
  };

  const handleDownload = () => {
    const root = maximized ? maximizedPreviewRootRef.current : previewRootRef.current;
    if (root == null) return;
    downloadSvgFromRoot({ root, filename: 'mermaid-diagram.svg' });
  };

  const toggleView = () => {
    setView(current => (current === 'preview' ? 'source' : 'preview'));
  };

  return (
    <div
      className={cn(
        'aui-mermaid-diagram my-2 max-w-full min-w-0 overflow-hidden rounded-md border border-input-border bg-secondary-bg/40',
        className,
      )}
      data-testid="aui-mermaid-diagram"
      data-view={view}
      data-maximized={maximized ? 'true' : 'false'}
    >
      <div
        className="aui-mermaid-toolbar flex flex-wrap items-center justify-between gap-1 border-b border-input-border px-1.5 py-1"
        data-testid="aui-mermaid-toolbar"
      >
        <span className="px-1.5 text-xs font-medium text-text-secondary">Mermaid</span>
        <MermaidToolbarActions
          view={view}
          copied={copied}
          onToggleView={toggleView}
          onCopy={handleCopy}
          onDownload={handleDownload}
          onMaximize={() => {
            setMaximized(true);
          }}
        />
      </div>

      <MermaidBody
        code={code}
        darkTheme={darkTheme}
        view={view}
        previewRef={previewRootRef}
        className="max-h-[28rem]"
      />

      {maximized ? (
        <Dialog
          open
          onOpenChange={open => {
            setMaximized(open);
          }}
          aria-label="Mermaid diagram"
          className="max-w-5xl"
        >
          <DialogContent className="flex h-[85dvh] max-w-none flex-col gap-3 p-4">
            <DialogHeader className="flex flex-row items-center justify-between gap-2 space-y-0">
              <DialogTitle>Mermaid</DialogTitle>
              <MermaidToolbarActions
                view={view}
                copied={copied}
                onToggleView={toggleView}
                onCopy={handleCopy}
                onDownload={handleDownload}
                onMinimize={() => {
                  setMaximized(false);
                }}
              />
            </DialogHeader>
            <MermaidBody
              code={code}
              darkTheme={darkTheme}
              view={view}
              previewRef={maximizedPreviewRootRef}
              className="min-h-0 flex-1"
            />
          </DialogContent>
        </Dialog>
      ) : null}
    </div>
  );
}

declare module '../theme/SlotsProvider.js' {
  interface AtomSlots {
    MermaidDiagram: typeof MermaidDiagram;
  }
}
