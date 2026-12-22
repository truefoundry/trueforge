import { MESSAGE_CUSTOM_KEY } from '@truefoundry/trueforge-assistant-ui-runtime';

import { parseSandboxArtifacts, type SandboxArtifact } from '../atoms/SandboxArtifactDownload.js';

export type SessionOutputFile = SandboxArtifact & {
  turnId: string;
};

type MessageLike = {
  role: string;
  id?: string;
  metadata?: { custom?: Record<string, unknown> };
  parts?: readonly { type: string; text?: string }[];
};

const SANDBOX_ARTIFACTS_FENCE_RE = /```sandbox_artifacts\s*\n([\s\S]*?)```/g;

function turnIdFromMessage(message: MessageLike): string | undefined {
  const customTurnId = message.metadata?.custom?.[MESSAGE_CUSTOM_KEY.TURN_ID];
  if (typeof customTurnId === 'string' && customTurnId.length > 0) return customTurnId;
  const messageId = message.id ?? '';
  if (messageId.length === 0) return undefined;
  return message.role === 'assistant' ? messageId.replace(/-assistant$/, '') : messageId.replace(/-user$/, '');
}

function fenceBodies(text: string): string[] {
  const bodies: string[] = [];
  for (const match of text.matchAll(SANDBOX_ARTIFACTS_FENCE_RE)) {
    const body = match[1];
    if (body != null && body.length > 0) bodies.push(body);
  }
  return bodies;
}

/** Collects sandbox-generated files from assistant messages, newest first. */
export function sessionOutputFilesFromMessages(messages: readonly MessageLike[]): SessionOutputFile[] {
  const byPath = new Map<string, SessionOutputFile>();
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index];
    if (message == null || message.role !== 'assistant') continue;
    const turnId = turnIdFromMessage(message);
    if (turnId == null) continue;
    for (const part of message.parts ?? []) {
      if (part.type !== 'text' || typeof part.text !== 'string') continue;
      for (const body of fenceBodies(part.text)) {
        for (const file of parseSandboxArtifacts(body)) {
          if (!byPath.has(file.path)) byPath.set(file.path, { ...file, turnId });
        }
      }
    }
  }
  return [...byPath.values()];
}
