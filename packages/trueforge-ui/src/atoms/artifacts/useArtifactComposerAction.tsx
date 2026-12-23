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
  useOptionalServer,
  useServerCapabilities,
} from '../../server/ServerContext.js';
import { useOptionalShellMode, type ShellMode } from '../../server/ShellModeContext.js';
import type { AgentSessionsServer, AgentSpec, AgentUIServer } from '../../server/types.js';
import { useSlot } from '../../theme/SlotsProvider.js';
import type { DraftComposerAction } from '../draft/DraftComposerActionsMenu.js';
import { findAgentByName } from '../lib/useSearchAgentsList.js';

type SpecArtifactsAttach = {
  enabled: boolean;
  settled: boolean;
};

type NamedChatIdentity = {
  agentId: string | null;
  agentName: string | null;
};

function emptyToNull(value: string | undefined): string | null {
  return value == null || value === '' ? null : value;
}

function namedChatIdentity(mode: ShellMode | undefined): NamedChatIdentity {
  if (mode == null || mode.status !== 'active' || mode.isMutable) {
    return { agentId: null, agentName: null };
  }
  return {
    agentId: emptyToNull(mode.agentId),
    agentName: emptyToNull(mode.agentName),
  };
}

function namedLookupKey({ agentId, agentName }: NamedChatIdentity): string | null {
  return agentId ?? agentName;
}

/**
 * This happens when SingleAgent, history resume, or name-based Try store the agent
 * name in `agentId`. `getAgent` only accepts the immutable id, so look the name up first.
 */
async function resolveNamedAgentId({
  server,
  agentId,
  agentName,
}: {
  server: AgentUIServer | null;
  agentId: string | null;
  agentName: string | null;
}): Promise<string | null> {
  if (agentId != null && agentName != null && agentId !== agentName) {
    return agentId;
  }
  const name = agentName ?? agentId;
  if (name == null) return null;
  if (server != null) {
    try {
      const found = await findAgentByName({ server, agentName: name });
      const resolvedId = found?.agentId ?? found?.name;
      if (resolvedId != null && resolvedId !== '') return resolvedId;
    } catch {
      // Search can fail while getAgent still accepts the original id or name.
    }
  }
  return name;
}

async function loadNamedAgent({
  sessions,
  server,
  identity,
}: {
  sessions: AgentSessionsServer;
  server: AgentUIServer | null;
  identity: NamedChatIdentity;
}) {
  const agentId = await resolveNamedAgentId({ server, ...identity });
  if (agentId == null) {
    throw new Error('Named chat is missing an agent identity.');
  }
  return sessions.getAgent({ agentId });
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
  const { agentSpec, isSpecLoading } = useTrueForgeAgentSpec();
  const shell = useOptionalShellMode();
  const server = useOptionalServer();
  const sessions = useOptionalAgentSessionsServer();
  const queryClient = useServerQueryClient();
  const identity = namedChatIdentity(shell?.mode);
  const lookupKey = namedLookupKey(identity);
  const fetchNamed = agentSpec == null && lookupKey != null && sessions != null;
  const namedQuery = useQuery(
    {
      queryKey: queryKeys.agentDetails.namedChat({
        agentId: identity.agentId ?? '',
        agentName: identity.agentName ?? '',
      }),
      queryFn:
        !fetchNamed || sessions == null || lookupKey == null
          ? skipToken
          : () => loadNamedAgent({ sessions, server, identity }),
    },
    queryClient,
  );

  // When a resumed draft is still loading, agentSpec is the in-memory seed, not the stored session setting.
  if (isSpecLoading) {
    return { enabled: false, settled: false };
  }
  if (agentSpec != null) {
    return { enabled: specArtifactsEnabled(agentSpec), settled: true };
  }
  // This happens when a mutable draft has not loaded its spec yet, so hide Add artifact rather than flash it.
  if (shell?.mode?.status === 'active' && shell.mode.isMutable) {
    return { enabled: false, settled: false };
  }
  if (fetchNamed) {
    if (namedQuery.data == null) {
      // A lookup miss or transient error is not a settled Artifacts refusal.
      return { enabled: false, settled: false };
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
