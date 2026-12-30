import type { MessageStatus } from '@assistant-ui/core';
import type { McpAuthRequiredEvent, TurnStateDone } from './server/index.js';
import { EVENT_TYPE, TURN_STATUS } from './server/index.js';

import { interruptRequiredAssistantStatus, runningAssistantStatus } from './assistantMessageStatus.js';
import { MESSAGE_CUSTOM_KEY, type McpAuthMessageCustomMetadata } from './messageCustomMetadata.js';
import type { AssistantContentPart } from './modelMessageContent.js';
import { replaceSessionSnapshot, STREAM_SEGMENT_STATUS, type SessionSnapshot } from './sessionSnapshot.js';

type McpServerAuthInfo = McpAuthRequiredEvent['mcpServers'][number];

const MCP_AUTH_HINT_TEXT = [
  'This agent needs access to external services before it can continue.',
  '',
  'Click the **Connect** button(s) to authorize the Connectors, then press **Continue**.',
].join('\n');

export function buildMcpAuthTextParts(servers?: readonly McpServerAuthInfo[]): AssistantContentPart[] {
  void servers;
  return [{ type: 'text', text: MCP_AUTH_HINT_TEXT }];
}

/**
 * Parallel tool calls or concurrent sub-agents can request auth for the same MCP server.
 * Collapse duplicates by id while keeping first-seen order and the newest entry's fields.
 */
export function deduplicateMcpAuthServers<T extends { id: string }>(servers: readonly T[]): T[] {
  const byId = new Map<string, T>();
  for (const server of servers) {
    byId.set(server.id, server);
  }
  return [...byId.values()];
}

/**
 * Concurrent sub-agents emit separate `mcp.auth_required` events during the same pause.
 * Merge them so later events do not drop earlier servers or repeat the same server.
 */
export function mergePendingMcpAuth({
  current,
  incoming,
}: {
  current: McpAuthRequiredEvent | undefined;
  incoming: McpAuthRequiredEvent;
}): McpAuthRequiredEvent {
  return {
    ...incoming,
    mcpServers: deduplicateMcpAuthServers([...(current?.mcpServers ?? []), ...incoming.mcpServers]),
  };
}

export function findMcpAuthRequired(
  requiredActions: TurnStateDone['requiredActions'] | undefined,
): McpAuthRequiredEvent | undefined {
  // Kept for history written before paused turns became non-terminal.
  let merged: McpAuthRequiredEvent | undefined;
  for (const action of requiredActions ?? []) {
    if (action.type === EVENT_TYPE.MCP_AUTH_REQUIRED) {
      merged = mergePendingMcpAuth({ current: merged, incoming: action });
    }
  }
  return merged;
}

export function mcpAuthAssistantStatus(): MessageStatus {
  return interruptRequiredAssistantStatus();
}

export function mcpAuthMessageCustom(servers: readonly McpServerAuthInfo[]): McpAuthMessageCustomMetadata {
  return {
    [MESSAGE_CUSTOM_KEY.PENDING_MCP_AUTH]: true,
    [MESSAGE_CUSTOM_KEY.MCP_SERVERS]: deduplicateMcpAuthServers(servers),
  };
}

function omitMcpAuthMessageCustom(custom: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(custom).filter(
      ([key]) => key !== MESSAGE_CUSTOM_KEY.PENDING_MCP_AUTH && key !== MESSAGE_CUSTOM_KEY.MCP_SERVERS,
    ),
  );
}

function omitMcpAuthHintText(content: readonly AssistantContentPart[]): AssistantContentPart[] {
  return content.filter(part => !(part.type === 'text' && part.text === MCP_AUTH_HINT_TEXT));
}

/**
 * Clears Connect chrome after the continue request has returned success, so
 * Working... can show before the stream reports running. A failed request does
 * not call this, and the prompt stays. Stream updates can put Connect back if
 * auth is still required.
 */
export function withOptimisticMcpAuthContinue(snapshot: SessionSnapshot): SessionSnapshot {
  const active = snapshot.activeStream;
  if (active == null) {
    return replaceSessionSnapshot(snapshot, { pendingMcpAuth: undefined });
  }

  const priorCustom = active.update.metadata?.custom;
  const hadOnlyMcpAuth =
    priorCustom?.[MESSAGE_CUSTOM_KEY.PENDING_MCP_AUTH] === true &&
    priorCustom[MESSAGE_CUSTOM_KEY.TOOL_APPROVAL_THREAD_ID] == null &&
    priorCustom[MESSAGE_CUSTOM_KEY.TOOL_RESPONSE_THREAD_ID] == null;
  const custom = priorCustom == null ? undefined : omitMcpAuthMessageCustom(priorCustom);

  if (!hadOnlyMcpAuth) {
    return replaceSessionSnapshot(snapshot, {
      pendingMcpAuth: undefined,
      activeStream: {
        ...active,
        update: {
          ...active.update,
          ...(custom == null
            ? {}
            : {
                metadata: {
                  ...active.update.metadata,
                  custom,
                },
              }),
        },
      },
    });
  }

  const runningTurn =
    snapshot.runningTurn == null
      ? undefined
      : {
          ...snapshot.runningTurn,
          state: { status: TURN_STATUS.RUNNING },
        };

  return replaceSessionSnapshot(snapshot, {
    pendingMcpAuth: undefined,
    ...(runningTurn != null ? { runningTurn } : {}),
    activeStream: {
      ...active,
      segmentStatus: STREAM_SEGMENT_STATUS.OPEN,
      update: {
        ...active.update,
        content: omitMcpAuthHintText(active.update.content),
        status: runningAssistantStatus(),
        turnState: { status: TURN_STATUS.RUNNING },
        ...(custom == null
          ? {}
          : {
              metadata: {
                ...active.update.metadata,
                custom,
              },
            }),
      },
    },
  });
}
