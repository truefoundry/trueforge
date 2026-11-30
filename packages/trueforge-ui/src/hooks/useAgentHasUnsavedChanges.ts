'use client';

import { useTrueForgeAgentSpec } from '@truefoundry/trueforge-assistant-ui-runtime';

import { useOptionalAgentConfigInstructions } from '../atoms/draft/AgentConfigInstructionsContext.js';
import { useOptionalShellMode } from '../server/ShellModeContext.js';
import type { AgentSpec } from '../server/types.js';

// Key-order-insensitive form; a missing instructions field equals an empty one.
function canonical(spec: AgentSpec, instructions: string): string {
  return JSON.stringify({ ...spec, instructions }, (_key, value: unknown) =>
    typeof value === 'object' && value !== null && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)))
      : value,
  );
}

/**
 * True when editing a saved agent and the live config differs from it. New Chat and unsaved
 * New Agent drafts never report changes, since they have no saved baseline.
 */
export function useAgentHasUnsavedChanges(instructionsOverride?: string): boolean {
  const shell = useOptionalShellMode();
  const { agentSpec } = useTrueForgeAgentSpec();
  // Same precedence Save uses, so the indicator matches what would be stored.
  const contextDraft = useOptionalAgentConfigInstructions()?.draft;
  const instructionsDraft = instructionsOverride ?? contextDraft;
  // Set once the agent is opened or saved, so Save moves the baseline without extra wiring.
  const savedSpec =
    shell?.mode.status === 'active' && shell.mode.agentId !== undefined ? shell.mode.agentSpec : undefined;
  if (agentSpec === null || savedSpec === undefined) return false;
  return (
    canonical(agentSpec, instructionsDraft ?? agentSpec.instructions ?? '') !==
    canonical(savedSpec, savedSpec.instructions ?? '')
  );
}
