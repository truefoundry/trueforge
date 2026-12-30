'use client';

import type { ComponentType, ReactNode } from 'react';
import { Suspense, useLayoutEffect, useMemo, useRef } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';

import { useSlot, useThemeMode } from '../theme/SlotsProvider.js';
import { useOptionalContentClassNames } from '../theme/ThemeProvider.js';
import { ExternalUrlConfirmProvider, MarkdownExternalImage, MarkdownExternalLink } from './externalUrlConfirm.js';
import { cn } from './lib/cn.js';
import { sliceNodeSource } from './lib/tableExport.js';
import type { MarkdownTableProps } from './MarkdownTable.js';
import type { MermaidDiagramProps } from './MermaidDiagram.js';
import { preloadOpenUiFenceBlock, type OpenUiFenceBlockProps } from './OpenUiFenceBlock.js';
import type { SandboxArtifactDownloadProps } from './SandboxArtifactDownload.js';
import type { SyntaxHighlighterProps } from './SyntaxHighlighter.js';

let openUiStylesPromise: Promise<void> | undefined;

function loadOpenUiStyles(): Promise<void> {
  openUiStylesPromise ??= import('../theme/ensureOpenUiStyles.js')
    .then(mod => {
      mod.ensureOpenUiStyles();
    })
    .catch((err: unknown) => {
      openUiStylesPromise = undefined;
      throw err;
    });
  return openUiStylesPromise;
}

function OpenUiFenceBoundary({
  OpenUiFenceBlock,
  ...props
}: OpenUiFenceBlockProps & { OpenUiFenceBlock: ComponentType<OpenUiFenceBlockProps> }) {
  // Inject OpenUI CSS lazily for custom OpenUiFenceBlock slot overrides too, not only the default renderer.
  useLayoutEffect(() => {
    void loadOpenUiStyles().catch(() => {});
  }, []);

  return (
    <Suspense fallback={null}>
      <OpenUiFenceBlock {...props} />
    </Suspense>
  );
}

/** Preloads OpenUiFenceBlock so it's ready before the user sees openui content. */
export function preloadMarkdownOpenUI(): Promise<unknown> {
  return preloadOpenUiFenceBlock();
}

/**
 * Prism cost grows with the code body. While the final fence is still open and changing, render
 * it as plain code above this size; closed fences remain highlighted and are not repeatedly
 * downgraded. The active fence is highlighted once when its closing delimiter arrives.
 */
export const LARGE_STREAMING_FENCE_CHARS = 8 * 1024;

export type MarkdownProps = {
  content: string;
  isStreaming?: boolean;
  /** Base URL for resolving sandbox artifact download paths (e.g. gateway file endpoint). */
  fileDownloadBaseUrl?: string;
  /** Custom download handler that receives the original sandbox artifact path. */
  onDownloadArtifact?: (path: string, filename: string) => Promise<void>;
  /** When true, download actions in sandbox artifact blocks are hidden/disabled. */
  readOnly?: boolean;
  /** Shown on hover over sandbox artifact filenames when `readOnly` is true. */
  sandboxDownloadReadOnlyTooltip?: string;
  /** Renders no `sandbox_artifacts` blocks, e.g. when the same message already previews its saved artifacts. */
  hideSandboxArtifacts?: boolean;
  className?: string;
};

/**
 * Body of the final unmatched fenced block while streaming, or null when every fence is closed.
 * Used so only the growing fence skips Prism — completed large fences stay highlighted.
 */
export function getActiveStreamingFenceCode(content: string): string | null {
  const re = /^(`{3,})([^\n]*)\n?/gm;
  const markers: Array<{ after: number }> = [];
  let match: RegExpExecArray | null;
  while ((match = re.exec(content)) !== null) {
    markers.push({ after: match.index + match[0].length });
  }
  if (markers.length % 2 === 0) return null;
  const open = markers[markers.length - 1];
  if (open == null) return null;
  return content.slice(open.after).replace(/\n$/, '');
}

function makeComponents(opts: {
  isStreaming?: boolean;
  /** Latest unmatched fence body; read via ref so `components` identity stays stable across growth. */
  getActiveFenceCode: () => string | null;
  /** Latest markdown, read via ref so `components` identity stays stable while content streams in. */
  getContent: () => string;
  darkTheme: boolean;
  fileDownloadBaseUrl?: string;
  onDownloadArtifact?: (path: string, filename: string) => Promise<void>;
  readOnly?: boolean;
  sandboxDownloadReadOnlyTooltip?: string;
  hideSandboxArtifacts?: boolean;
  OpenUiFenceBlock: ComponentType<OpenUiFenceBlockProps>;
  SandboxArtifactDownload: ComponentType<SandboxArtifactDownloadProps>;
  SyntaxHighlighter: ComponentType<SyntaxHighlighterProps>;
  MarkdownTable: ComponentType<MarkdownTableProps>;
  MermaidDiagram: ComponentType<MermaidDiagramProps>;
  inlineCodeClassName?: string;
}): Components {
  const {
    isStreaming,
    getActiveFenceCode,
    getContent,
    darkTheme,
    fileDownloadBaseUrl,
    onDownloadArtifact,
    readOnly,
    sandboxDownloadReadOnlyTooltip,
    hideSandboxArtifacts,
    OpenUiFenceBlock,
    SandboxArtifactDownload,
    SyntaxHighlighter,
    MarkdownTable,
    MermaidDiagram,
    inlineCodeClassName,
  } = opts;

  return {
    // External http(s) links/images confirm first; trusted hosts skip via localStorage.
    a: MarkdownExternalLink,
    img: MarkdownExternalImage,
    table({ node, children }) {
      return (
        <MarkdownTable
          showActions={isStreaming !== true}
          getMarkdownSource={() => sliceNodeSource({ content: getContent(), position: node?.position })}
        >
          <table>{children}</table>
        </MarkdownTable>
      );
    },
    // Strip default <pre> wrapper — each block renderer provides its own container.
    pre({ children }: { children?: ReactNode }) {
      return <>{children}</>;
    },
    code({ className, children }) {
      const language = /language-(\w+)/.exec(className ?? '')?.[1];
      const raw = String(children ?? '');
      const code = raw.replace(/\n$/, '');

      // Unlabeled fences share the missing language-* className with inline `code`; fenced
      // bodies keep a trailing newline in the AST, so use that to keep them as blocks.
      const isInline = className == null && !raw.includes('\n');
      if (isInline) {
        return (
          <code
            className={cn('aui-inline-code rounded bg-secondary-bg px-1 py-0.5 font-mono text-sm', inlineCodeClassName)}
          >
            {children}
          </code>
        );
      }

      if (language === 'openui') {
        return (
          <OpenUiFenceBoundary
            OpenUiFenceBlock={OpenUiFenceBlock}
            content={code}
            isStreaming={isStreaming}
            darkTheme={darkTheme}
          />
        );
      }

      if (language === 'sandbox_artifacts') {
        // The same message already previews these files as saved artifacts; a second block would duplicate them.
        if (hideSandboxArtifacts) return null;
        return (
          <SandboxArtifactDownload
            code={code}
            fileDownloadBaseUrl={fileDownloadBaseUrl}
            onDownloadArtifact={onDownloadArtifact}
            readOnly={readOnly}
            sandboxDownloadReadOnlyTooltip={sandboxDownloadReadOnlyTooltip}
          />
        );
      }

      // Only the unmatched growing fence skips Prism; closed fences stay highlighted.
      const activeFenceCode = getActiveFenceCode();
      const isActiveStreamingFence = isStreaming === true && activeFenceCode != null && code === activeFenceCode;

      // When a mermaid fence is still streaming its source is incomplete and would fail to parse, so show code until it closes.
      if (language === 'mermaid' && !isActiveStreamingFence) {
        return <MermaidDiagram code={code} darkTheme={darkTheme} />;
      }

      const isActiveOversizedFence = isActiveStreamingFence && code.length > LARGE_STREAMING_FENCE_CHARS;

      if (isActiveOversizedFence) {
        return (
          <pre
            className={cn(
              'aui-syntax-highlighter my-2 max-w-full min-w-0 overflow-x-auto whitespace-pre-wrap break-words rounded-md',
            )}
            data-testid="aui-plain-streaming-fence"
          >
            <code className={cn(className, 'whitespace-pre-wrap break-words')}>{code}</code>
          </pre>
        );
      }

      return <SyntaxHighlighter code={code} language={language} darkTheme={darkTheme} />;
    },
  };
}

const REMARK_PLUGINS = [remarkGfm];

export function Markdown({
  content,
  isStreaming,
  fileDownloadBaseUrl,
  onDownloadArtifact,
  readOnly,
  sandboxDownloadReadOnlyTooltip,
  hideSandboxArtifacts,
  className,
}: MarkdownProps) {
  const mode = useThemeMode();
  const classNames = useOptionalContentClassNames();
  const darkTheme = mode === 'dark';
  const OpenUiFenceBlock = useSlot('OpenUiFenceBlock');
  const SandboxArtifactDownload = useSlot('SandboxArtifactDownload');
  const SyntaxHighlighter = useSlot('SyntaxHighlighter');
  const MarkdownTable = useSlot('MarkdownTable');
  const MermaidDiagram = useSlot('MermaidDiagram');

  // Ref keeps `components` stable while the active fence grows so completed Prism trees do not remount.
  const activeFenceCodeRef = useRef<string | null>(null);
  activeFenceCodeRef.current = isStreaming === true ? getActiveStreamingFenceCode(content) : null;
  const contentRef = useRef(content);
  contentRef.current = content;

  const components = useMemo(
    () =>
      makeComponents({
        isStreaming,
        getActiveFenceCode: () => activeFenceCodeRef.current,
        getContent: () => contentRef.current,
        darkTheme,
        fileDownloadBaseUrl,
        onDownloadArtifact,
        readOnly,
        sandboxDownloadReadOnlyTooltip,
        hideSandboxArtifacts,
        OpenUiFenceBlock,
        SandboxArtifactDownload,
        SyntaxHighlighter,
        MarkdownTable,
        MermaidDiagram,
        inlineCodeClassName: classNames.inlineCode,
      }),
    [
      isStreaming,
      darkTheme,
      fileDownloadBaseUrl,
      onDownloadArtifact,
      readOnly,
      sandboxDownloadReadOnlyTooltip,
      hideSandboxArtifacts,
      OpenUiFenceBlock,
      SandboxArtifactDownload,
      SyntaxHighlighter,
      MarkdownTable,
      MermaidDiagram,
      classNames.inlineCode,
    ],
  );

  return (
    <ExternalUrlConfirmProvider>
      <div
        className={cn('aui-markdown markdown-body min-w-0 max-w-full overflow-x-clip', classNames.markdown, className)}
      >
        <ReactMarkdown remarkPlugins={REMARK_PLUGINS} components={components}>
          {content}
        </ReactMarkdown>
      </div>
    </ExternalUrlConfirmProvider>
  );
}

declare module '../theme/SlotsProvider.js' {
  interface AtomSlots {
    Markdown: typeof Markdown;
  }
}
