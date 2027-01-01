import type { ContextMessage } from '../runtime/AgentThread.types';
import { execHistoryEntries } from './execDecisionInput';

const SCRIPT_RUN =
  /(?:^|[\n;&|]|&&|\|\|)\s*(?:(?:bash|sh|zsh|dash|source|python3?|node)(?:\s+-[^\s]+)*\s+)?(['"]?)([^\s'";|&]+\.(?:sh|bash|zsh|py|js|mjs|cjs))\1/g;

/** Why this exec must go to a person even if the decision model would allow it. */
export function execStaticReviewReason({
  command,
  context,
}: {
  command: string;
  context: readonly ContextMessage[];
}): string | undefined {
  const scripts = scriptPathsRunBy(command);
  if (scripts.length === 0) {
    return undefined;
  }
  const history = execHistoryEntries(context);
  for (const script of scripts) {
    if (knownScriptBody({ script, command, history }) === undefined) {
      return 'script contents are not known';
    }
  }
  return undefined;
}

function scriptPathsRunBy(command: string): string[] {
  const paths: string[] = [];
  for (const match of command.matchAll(SCRIPT_RUN)) {
    const path = match[2];
    if (path !== undefined && !paths.includes(path)) {
      paths.push(path);
    }
  }
  return paths;
}

function knownScriptBody({
  script,
  command,
  history,
}: {
  script: string;
  command: string;
  history: readonly { command: string; output: string | undefined }[];
}): string | undefined {
  const sources: string[] = [];
  if (mentionsScript(command, script) && looksLikeScriptBody(command)) {
    sources.push(command);
  }
  for (const entry of history) {
    if (
      !mentionsScript(entry.command, script) &&
      !(entry.output !== undefined && mentionsScript(entry.output, script))
    ) {
      continue;
    }
    if (looksLikeScriptWrite(entry.command, script)) {
      sources.push(entry.command);
    }
    if (looksLikeScriptRead(entry.command, script) && entry.output !== undefined) {
      sources.push(entry.output);
    }
  }
  return sources.length === 0 ? undefined : sources.join('\n');
}

function mentionsScript(text: string, script: string): boolean {
  return text.includes(script) || text.includes(scriptBase(script));
}

function scriptBase(script: string): string {
  const parts = script.split('/');
  return parts[parts.length - 1] ?? script;
}

function looksLikeScriptBody(text: string): boolean {
  return text.includes('<<') || text.includes('>');
}

function looksLikeScriptWrite(command: string, script: string): boolean {
  return (
    mentionsScript(command, script) && (command.includes('>') || command.includes('<<') || /\btee\b/.test(command))
  );
}

function looksLikeScriptRead(command: string, script: string): boolean {
  return mentionsScript(command, script) && /\b(?:cat|head|tail|sed|nl)\b/.test(command);
}
