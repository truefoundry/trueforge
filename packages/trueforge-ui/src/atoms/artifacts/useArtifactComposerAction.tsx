'use client';

import { skipToken, useQuery } from '@tanstack/react-query';
import { parseArtifactAttachment, useTrueForgeAgentSpec } from '@truefoundry/trueforge-assistant-ui-runtime';
import { useEffect, useMemo } from 'react';

import { useTrackAnalytics } from '../../analytics/AnalyticsProvider.js';
import { AnalyticsEvents } from '../../analytics/events.js';
import { useAui, useAuiState } from '../../assistant-ui.js';
import { useServerQueryClient } from '../../server/queryClient.js';
import { queryKeys } from '../../server/queryKeys.js';
import { isArtifactsChromeEnabled } from '../../server/serverChrome.js';
import {
  useOptionalAgentSessionsServer,
  useOptionalArtifactServer,
  useServerCapabilities,
} from '../../server/ServerContext.js';
import { useOptionalShellMode, type ShellMode } from '../../server/ShellModeContext.js';
import type { AgentSpec } from '../../server/types.js';
import { useSlot } from '../../theme/SlotsProvider.js';
import type { DraftComposerAction } from '../draft/DraftComposerActionsMenu.js';

type SpecArtifactsAttach = {
  enabled: boolean;
  settled: boolean;
};

function namedAgentId(mode: ShellMode | undefined): string | null {
  if (mode == null || mode.status !== 'active' || mode.isMutable) return null;
  const id = mode.agentId ?? mode.agentName;
  return id == null || id === '' ? null : id;
}

function specArtifactsEnabled(spec: AgentSpec): boolean {
  return spec.config?.artifacts?.enabled === true;
}

/**
 * This happens when Add artifact needs the current Artifacts toggle: mutable chats
 * already have a live spec, named chats load the published one, and hosts without
 * agent-detail keep the tenant capability gate only.
 */
function useSpecArtifactsAttach(): SpecArtifactsAttach {
  const { agentSpec } = useTrueForgeAgentSpec();
  const shell = useOptionalShellMode();
  const sessions = useOptionalAgentSessionsServer();
  const queryClient = useServerQueryClient();
  const namedId = namedAgentId(shell?.mode);
  const fetchNamed = agentSpec == null && namedId != null && sessions != null;
  const namedQuery = useQuery(
    {
      queryKey: queryKeys.agentDetails.agent(namedId ?? ''),
      queryFn:
        !fetchNamed || sessions == null || namedId == null ? skipToken : () => sessions.getAgent({ agentId: namedId }),
    },
    queryClient,
  );

  if (agentSpec != null) {
    return { enabled: specArtifactsEnabled(agentSpec), settled: true };
  }
  // This happens when a mutable draft has not loaded its spec yet, so hide Add artifact rather than flash it.
  if (shell?.mode?.status === 'active' && shell.mode.isMutable) {
    return { enabled: false, settled: false };
  }
  if (fetchNamed) {
    if (namedQuery.data == null) {
      return { enabled: false, settled: namedQuery.isError };
    }
    return { enabled: specArtifactsEnabled(namedQuery.data.agentSpec), settled: true };
  }
  return { enabled: true, settled: true };
}

function useClearArtifactAttachments({ enabled, settled }: { enabled: boolean; settled: boolean }) {
  const aui = useAui();
  const attachments = useAuiState(state => state.composer.attachments);

  useEffect(() => {
    // While capabilities or the named spec are still loading, leave chips alone so they do not vanish and return.
    if (!settled || enabled) return;
    for (const attachment of attachments) {
      if (parseArtifactAttachment(attachment) == null) continue;
      void aui.composer().attachment({ id: attachment.id }).remove();
    }
  }, [attachments, aui, enabled, settled]);
}

/**
 * Plus-menu action for attaching saved artifacts. Null when tenant artifacts chrome
 * is off or the current agent/chat has Artifacts turned off.
 */
export function useArtifactComposerAction(): DraftComposerAction | null {
  const ComposerArtifactsPanel = useSlot('ComposerArtifactsPanel');
  const artifactServer = useOptionalArtifactServer();
  const capabilities = useServerCapabilities();
  const track = useTrackAnalytics();
  const specAttach = useSpecArtifactsAttach();
  const chromeEnabled = isArtifactsChromeEnabled({ artifacts: artifactServer, capabilities });
  const enabled = chromeEnabled && specAttach.enabled;
  // Capabilities still loading are not a refusal, so wait before dropping staged artifact chips.
  const settled = capabilities != null && specAttach.settled;

  useClearArtifactAttachments({ enabled, settled });

  return useMemo(() => {
    if (!enabled) return null;
    return {
      id: 'attach-artifacts',
      label: 'Add artifact',
      icon: 'gallery-horizontal-end',
      onSelect: () => {
        track(AnalyticsEvents.Composer.ADD_MENU_ITEM_SELECTED, { item: 'attach-artifacts' });
      },
      submenu: <ComposerArtifactsPanel />,
    };
  }, [ComposerArtifactsPanel, enabled, track]);
}
