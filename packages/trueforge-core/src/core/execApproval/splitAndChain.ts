/**
 * Split a shell command on top-level `&&` so each step can be judged on its own.
 * Quoted text, heredoc bodies, and nested `$(...)` / subshells stay inside one step.
 * Returns undefined when the command cannot be split reliably.
 */
export function splitAndChain(command: string): readonly string[] | undefined {
  const segments: string[] = [];
  let current = '';
  let index = 0;
  let quote: '"' | "'" | undefined;
  let escaped = false;
  let parenDepth = 0;
  let inBackticks = false;
  let heredoc: { delimiter: string; stripTabs: boolean } | undefined;
  let heredocPending: { delimiter: string; stripTabs: boolean } | undefined;

  const pushSegment = (): boolean => {
    const trimmed = current.trim();
    if (trimmed.length === 0) {
      return false;
    }
    segments.push(trimmed);
    current = '';
    return true;
  };

  while (index < command.length) {
    const char = command[index];
    if (char === undefined) {
      break;
    }

    if (heredoc !== undefined) {
      const lineEnd = command.indexOf('\n', index);
      const line = lineEnd === -1 ? command.slice(index) : command.slice(index, lineEnd);
      const candidate = heredoc.stripTabs ? line.replace(/^\t+/, '') : line;
      current += lineEnd === -1 ? line : `${line}\n`;
      if (candidate === heredoc.delimiter) {
        heredoc = undefined;
      }
      index = lineEnd === -1 ? command.length : lineEnd + 1;
      continue;
    }

    if (escaped) {
      current += char;
      escaped = false;
      index += 1;
      continue;
    }

    if (quote === "'") {
      current += char;
      if (char === "'") {
        quote = undefined;
      }
      index += 1;
      continue;
    }

    if (char === '\\') {
      current += char;
      escaped = true;
      index += 1;
      continue;
    }

    if (quote === '"') {
      current += char;
      if (char === '"') {
        quote = undefined;
      }
      index += 1;
      continue;
    }

    if (char === "'" || char === '"') {
      quote = char;
      current += char;
      index += 1;
      continue;
    }

    if (char === '`') {
      inBackticks = !inBackticks;
      current += char;
      index += 1;
      continue;
    }

    if (!inBackticks && char === '(') {
      parenDepth += 1;
      current += char;
      index += 1;
      continue;
    }

    if (!inBackticks && char === ')' && parenDepth > 0) {
      parenDepth -= 1;
      current += char;
      index += 1;
      continue;
    }

    if (!inBackticks && parenDepth === 0 && char === '<' && command[index + 1] === '<' && command[index + 2] !== '<') {
      const parsed = readHeredocDelimiter(command, index + 2);
      if (parsed === undefined) {
        return undefined;
      }
      current += command.slice(index, parsed.nextIndex);
      heredocPending = { delimiter: parsed.delimiter, stripTabs: parsed.stripTabs };
      index = parsed.nextIndex;
      continue;
    }

    if (
      !inBackticks &&
      parenDepth === 0 &&
      heredocPending === undefined &&
      char === '&' &&
      command[index + 1] === '&'
    ) {
      if (!pushSegment()) {
        return undefined;
      }
      index += 2;
      continue;
    }

    current += char;
    if (char === '\n' && heredocPending !== undefined) {
      heredoc = heredocPending;
      heredocPending = undefined;
    }
    index += 1;
  }

  if (
    quote !== undefined ||
    escaped ||
    inBackticks ||
    parenDepth > 0 ||
    heredoc !== undefined ||
    heredocPending !== undefined
  ) {
    return undefined;
  }
  if (!pushSegment()) {
    return undefined;
  }
  return segments;
}

function readHeredocDelimiter(
  command: string,
  start: number,
): { delimiter: string; stripTabs: boolean; nextIndex: number } | undefined {
  let index = start;
  let stripTabs = false;
  if (command[index] === '-') {
    stripTabs = true;
    index += 1;
  }
  while (command[index] === ' ' || command[index] === '\t') {
    index += 1;
  }
  const quote = command[index];
  if (quote === "'" || quote === '"') {
    const end = command.indexOf(quote, index + 1);
    if (end === -1) {
      return undefined;
    }
    const delimiter = command.slice(index + 1, end);
    if (delimiter.length === 0) {
      return undefined;
    }
    return { delimiter, stripTabs, nextIndex: end + 1 };
  }
  const match = /^[A-Za-z0-9_]+/.exec(command.slice(index));
  if (match === null) {
    return undefined;
  }
  return { delimiter: match[0], stripTabs, nextIndex: index + match[0].length };
}
