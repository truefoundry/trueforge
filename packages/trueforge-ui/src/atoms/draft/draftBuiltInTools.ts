import { readDraftTrueforgeEnabled } from '@truefoundry/trueforge-assistant-ui-runtime/server';

import type { AgentBuilderCapabilitiesResponse, AgentSpec } from '../../server/types.js';

type Capabilities = AgentBuilderCapabilitiesResponse['data'] | null;

export const WEB_SEARCH_BUILTIN_TITLE = 'Web search';
export const WEB_SEARCH_BUILTIN_DESCRIPTION = 'Search the web for up-to-date answers';
export const TRUEFORGE_BUILTIN_TITLE = 'TrueForge';
export const TRUEFORGE_BUILTIN_DESCRIPTION = 'Create and update agents, schedules, and sandbox environments';
export const ARTIFACTS_BUILTIN_TITLE = 'Artifacts';
export const ARTIFACTS_BUILTIN_DESCRIPTION = 'Save, list, open and update artifacts';

export type DraftBuiltInTool = {
  id: 'trueforge' | 'web-search';
  name: string;
  icon: string;
};

/** Until the spec chooses, web search follows what the host offers. */
export function isWebSearchEnabled({
  config,
  capabilities,
}: {
  config: AgentSpec['config'];
  capabilities: Capabilities;
}): boolean {
  return config?.webSearch?.enabled ?? capabilities?.webSearch?.enabled === true;
}

/** TrueForge is on unless the spec explicitly turns it off. */
export function isTrueforgeEnabled(config: AgentSpec['config']): boolean {
  return readDraftTrueforgeEnabled(config) !== false;
}

/** Built-in tools currently on for the draft, in composer chip order. */
export function enabledBuiltInTools({
  config,
  capabilities,
}: {
  config: AgentSpec['config'];
  capabilities: Capabilities;
}): DraftBuiltInTool[] {
  return [
    ...(isTrueforgeEnabled(config) ? [{ id: 'trueforge' as const, name: TRUEFORGE_BUILTIN_TITLE, icon: 'bot' }] : []),
    ...(isWebSearchEnabled({ config, capabilities })
      ? [{ id: 'web-search' as const, name: WEB_SEARCH_BUILTIN_TITLE, icon: 'searchGlobe' }]
      : []),
  ];
}
