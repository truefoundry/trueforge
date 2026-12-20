'use client';

import type { ReactNode } from 'react';

import type { Artifact } from '../../server/types.js';
import { useSlot } from '../../theme/SlotsProvider.js';
import type { SessionOutputFile } from '../../utils/sessionSandboxOutputs.js';
import { SideDrawer } from '../primitives/SideDrawer.js';

export type SessionArtifactsDrawerProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Remounts list UI (open folders) when the viewed session changes. */
  sessionId: string;
  artifacts: Artifact[];
  /** True until the first list arrives. */
  loading?: boolean;
  selectedKey: string | undefined;
  onOpenArtifact: (artifact: Artifact) => void;
  renderFolderFiles?: (artifact: Artifact) => ReactNode;
  onToggleFolder?: (artifact: Artifact) => void;
  foldersWithOpenFile?: ReadonlySet<string>;
  /** When false, hides per-artifact share controls. Defaults to true. */
  shareEnabled?: boolean;
  /** Sandbox-generated files for this session (same Outputs list as the chat panel). */
  outputFiles?: readonly SessionOutputFile[];
  selectedOutputPath?: string;
  onOpenOutput?: (file: SessionOutputFile) => void;
  /** Right-pane preview (FilePreviewHost) or empty-state placeholder. */
  preview: ReactNode;
};

/** Sessions-page drawer: artifact list on the left, preview on the right. */
export function SessionArtifactsDrawer({
  open,
  onOpenChange,
  sessionId,
  artifacts,
  loading = false,
  selectedKey,
  onOpenArtifact,
  renderFolderFiles,
  onToggleFolder,
  foldersWithOpenFile,
  shareEnabled = true,
  outputFiles = [],
  selectedOutputPath,
  onOpenOutput,
  preview,
}: SessionArtifactsDrawerProps) {
  const SessionArtifactsCard = useSlot('SessionArtifactsCard');

  return (
    <SideDrawer
      open={open}
      onOpenChange={onOpenChange}
      title="Artifacts"
      size="2xl"
      anchor="right"
      bodyClassName="overflow-hidden"
    >
      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden md:flex-row">
        <div className="max-h-[40%] min-h-0 w-full shrink-0 overflow-y-auto border-b border-border p-3 md:max-h-none md:w-72 md:border-b-0 md:border-r">
          <SessionArtifactsCard
            key={sessionId}
            artifacts={artifacts}
            loading={loading}
            selectedKey={selectedKey}
            onOpen={onOpenArtifact}
            shareEnabled={shareEnabled}
            outputFiles={outputFiles}
            {...(selectedOutputPath === undefined ? {} : { selectedOutputPath })}
            {...(onOpenOutput === undefined ? {} : { onOpenOutput })}
            {...(renderFolderFiles === undefined ? {} : { renderFolderFiles })}
            {...(onToggleFolder === undefined ? {} : { onToggleFolder })}
            {...(foldersWithOpenFile === undefined ? {} : { foldersWithOpenFile })}
            uncapped
            className="w-full"
          />
        </div>
        <div data-slot="aui_file-preview-row" className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
          {preview}
        </div>
      </div>
    </SideDrawer>
  );
}

declare module '../../theme/SlotsProvider.js' {
  interface AtomSlots {
    SessionArtifactsDrawer: typeof SessionArtifactsDrawer;
  }
}
