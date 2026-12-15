'use client';

import { useAui, useAuiState } from '@assistant-ui/react';

import { useTrackAnalytics } from '../analytics/AnalyticsProvider.js';
import { AnalyticsEvents } from '../analytics/events.js';
import type { ComposerAssistantAgentsPickerSelection } from '../atoms/ComposerAssistantAgentsPicker.js';
import { libraryAgentId, useOptionalShellMode, type ShellMode } from '../server/ShellModeContext.js';
import type { AgentLibraryEntry } from '../server/types.js';
import { useSlot } from '../theme/SlotsProvider.js';
import { stashComposerDraftHandoff } from '../utils/composerDraftHandoff.js';
import { isNewChatView } from '../utils/isNewChatView.js';

function selectionFromShell(mode: ShellMode): ComposerAssistantAgentsPickerSelection {
  // Try Agent is the only immutable binding with a display name for this picker.
  if (mode.status === 'active' && !mode.isMutable) {
    const agentName = mode.agentName ?? mode.agentId;
    if (agentName != null && agentName.length > 0) {
      return {
        kind: 'agent',
        agentId: mode.agentId ?? agentName,
        agentName,
      };
    }
  }
  return { kind: 'assistant' };
}

/**
 * Wires the composer Assistant / Agents picker to shell mode.
 * `selectLibraryAgent` / `openDraft` already drive `try_agent_name` via ShellRouteSync.
 */
export function ComposerAssistantAgentsPickerContainer() {
  const ComposerAssistantAgentsPicker = useSlot('ComposerAssistantAgentsPicker');
  const shell = useOptionalShellMode();
  const aui = useAui();
  const track = useTrackAnalytics();
  // Disable only while a turn streams so picking mid-flight cannot remount the runtime.
  const isRunning = useAuiState(s => s.thread.isRunning);
  // History sessions and in-progress threads keep the docked composer without mode switching.
  const showOnNewChatOnly = useAuiState(isNewChatView);

  if (shell == null || !shell.isComposerEnabled || !shell.isLibraryEnabled) {
    return null;
  }

  // New Agent / Edit keep their own chrome; this picker is for New Chat vs Try Agent.
  if (shell.mode.status === 'active' && shell.mode.isMutable && shell.mode.isCreateAgent) {
    return null;
  }

  if (!showOnNewChatOnly) {
    return null;
  }

  const selection = selectionFromShell(shell.mode);
  const disabled = isRunning;

  const handleSelectAssistant = () => {
    // Already on plain New Chat — do not remount / clear the draft.
    if (selection.kind === 'assistant') return;
    track(AnalyticsEvents.Composer.ASSISTANT_SELECTED);
    // Agent selection remounts the chat runtime; keep the typed draft across that reset.
    stashComposerDraftHandoff(aui.composer().getState().text);
    shell.openDraft();
  };

  const handleSelectAgent = (agent: AgentLibraryEntry) => {
    const agentId = libraryAgentId(agent);
    // Same agent already selected — keep the current Try chat mounted.
    if (selection.kind === 'agent' && selection.agentId === agentId) return;
    track(AnalyticsEvents.Composer.AGENT_SELECTED, {
      agent_id: agentId,
      agent_name: agent.name,
    });
    // Agent selection remounts the chat runtime; keep the typed draft across that reset.
    stashComposerDraftHandoff(aui.composer().getState().text);
    // Same path as the library Try button: shell sets history filter, route sync writes ?try_agent_name=.
    shell.selectLibraryAgent({
      isMutable: false,
      agentId,
      agentName: agent.name,
    });
  };

  return (
    <ComposerAssistantAgentsPicker
      selection={selection}
      disabled={disabled}
      onSelectAssistant={handleSelectAssistant}
      onSelectAgent={handleSelectAgent}
    />
  );
}
