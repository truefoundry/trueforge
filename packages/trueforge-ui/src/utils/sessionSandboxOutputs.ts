import { parseSandboxArtifacts, type SandboxArtifact } from '../atoms/SandboxArtifactDownload.js';

type MessageLike = {
  role: string;
  parts?: readonly { type: string; text?: string }[];
};

const SANDBOX_ARTIFACTS_FENCE_RE = /```sandbox_artifacts\s*\n([\s\S]*?)```/g;

function fenceBodies(text: string): string[] {
  const bodies: string[] = [];
  for (const match of text.matchAll(SANDBOX_ARTIFACTS_FENCE_RE)) {
    const body = match[1];
    if (body != null && body.length > 0) bodies.push(body);
  }
  return bodies;
}

/** Collects sandbox-generated files from assistant messages, newest first. */
export function sessionOutputFilesFromMessages(messages: readonly MessageLike[]): SandboxArtifact[] {
  const byPath = new Map<string, SandboxArtifact>();
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index];
    if (message == null || message.role !== 'assistant') continue;
    for (const part of message.parts ?? []) {
      if (part.type !== 'text' || typeof part.text !== 'string') continue;
      for (const body of fenceBodies(part.text)) {
        for (const file of parseSandboxArtifacts(body)) {
          if (!byPath.has(file.path)) byPath.set(file.path, file);
        }
      }
    }
  }
  return [...byPath.values()];
}
