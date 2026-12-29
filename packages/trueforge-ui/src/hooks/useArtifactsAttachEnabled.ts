'use client';

import { skipToken, useQuery } from '@tanstack/react-query';
import { useTrueForgeAgentSpec } from '@truefoundry/trueforge-assistant-ui-runtime';

import { findAgentByName } from '../atoms/lib/useSearchAgentsList.js';
import { useServerQueryClient } from '../server/queryClient.js';
import { queryKeys } from '../server/queryKeys.js';
import { isArtifactsChromeEnabled } from '../server/serverChrome.js';
import {
  useOptionalAgentSessionsServer,
  useOptionalArtifactServer,
  useOptionalServer,
  useServerCapabilities,
} from '../server/ServerContext.js';
import { useOptionalShellMode, type ShellMode } from '../server/ShellModeContext.js';
import type { AgentSessionsServer, AgentSpec, AgentUIServer } from '../server/types.js';

type SpecArtifactsAttach = {
  enabled: boolean;
  settled: boolean;
  lookupFailed: boolean;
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
 * This happens when artifact attach or save needs the current Artifacts toggle:
 * mutable chats already have a live spec, named chats load the published one, and
 * hosts without agent-detail keep the tenant capability gate only.
 */
export function useSpecArtifactsAttach(): SpecArtifactsAttach {
  const { agentSpec, isSpecLoading, specLoadFailed } = useTrueForgeAgentSpec();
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
    return { enabled: false, settled: false, lookupFailed: false };
  }
  // This happens when a resumed draft's stored spec failed to load, so the in-memory spec is still the seed.
  // A later sync failure keeps the live spec, so only load failures are treated as unconfirmed here.
  if (specLoadFailed) {
    return { enabled: false, settled: false, lookupFailed: false };
  }
  if (agentSpec != null) {
    return { enabled: specArtifactsEnabled(agentSpec), settled: true, lookupFailed: false };
  }
  // This happens when a mutable draft has not loaded its spec yet, so hide artifact actions rather than flash them.
  if (shell?.mode?.status === 'active' && shell.mode.isMutable) {
    return { enabled: false, settled: false, lookupFailed: false };
  }
  if (fetchNamed) {
    if (namedQuery.data != null) {
      // A later refresh can fail while the last successful read is still cached, so keep that confirmed setting.
      return { enabled: specArtifactsEnabled(namedQuery.data.agentSpec), settled: true, lookupFailed: false };
    }
    if (namedQuery.isError) {
      // A failed published-agent lookup with no cached agent cannot confirm Artifacts is off, so Save stays available.
      return { enabled: false, settled: false, lookupFailed: true };
    }
    // A still-pending read is not a settled Artifacts refusal.
    return { enabled: false, settled: false, lookupFailed: false };
  }
  // This happens when the host provides agent-detail but this chat has no live spec and no agent
  // identity to look up: a saved immutable session opened without an agent name, or a host without
  // shell mode. Artifacts cannot be confirmed, so hide artifact actions rather than assume on.
  // Hosts without agent-detail (no sessions server) keep the tenant capability gate only below.
  if (lookupKey == null && sessions != null) {
    return { enabled: false, settled: false, lookupFailed: false };
  }
  return { enabled: true, settled: true, lookupFailed: false };
}

/** True when tenant artifacts chrome is on and the current chat/agent has Artifacts enabled. */
export function useArtifactsAttachEnabled(): { enabled: boolean; settled: boolean; lookupFailed: boolean } {
  const artifactServer = useOptionalArtifactServer();
  const capabilities = useServerCapabilities();
  const specAttach = useSpecArtifactsAttach();
  const chromeEnabled = isArtifactsChromeEnabled({ artifacts: artifactServer, capabilities });
  return {
    enabled: chromeEnabled && specAttach.enabled,
    settled: capabilities != null && specAttach.settled,
    lookupFailed: chromeEnabled && specAttach.lookupFailed,
  };
}
