import { describe, expect, it } from 'vitest';

import {
  formatDuration,
  getAskUserAnswerResult,
  getJsonDisplayValue,
  getToolResultContent,
  hasValidEmptyOrObjectArgs,
  mcpDisplayName,
  parseArtifactTarget,
  parseAskUserQuestionArgs,
  parseMcpToolArgs,
  parseMemorySummary,
  parsePushArtifactResult,
  parseSandboxArgs,
  parseSandboxResult,
  parseWebSearchSummary,
  resolveBuiltInToolPresentation,
  toStatus,
  toolResultIndicatesError,
} from '@/utils/toolCallParsing.js';

describe('toolCallParsing', () => {
  it('parses ask-user args', () => {
    expect(parseAskUserQuestionArgs(JSON.stringify({ question: 'Pick one', options: ['a', 'b', 3] }))).toEqual({
      question: 'Pick one',
      options: ['a', 'b'],
    });
    expect(parseAskUserQuestionArgs('not-json')).toEqual({});
  });

  it('reads ask-user answers from string or content object', () => {
    expect(getAskUserAnswerResult('  yes  ')).toBe('yes');
    expect(getAskUserAnswerResult({ content: 'no' })).toBe('no');
    expect(getAskUserAnswerResult('')).toBeUndefined();
  });

  it('formats durations', () => {
    expect(formatDuration(500)).toBe('0.5s');
    expect(formatDuration(40)).toBe('0.1s');
    expect(formatDuration(1500)).toBe('1.5s');
    expect(formatDuration(15000)).toBe('15s');
    expect(formatDuration(125000)).toBe('2m 5s');
  });

  it('maps status types', () => {
    expect(toStatus('complete')).toBe('success');
    expect(toStatus('incomplete')).toBe('error');
    expect(toStatus('running')).toBe('running');
  });

  it('detects tool result errors without treating nonzero exit as failure', () => {
    expect(
      toolResultIndicatesError({
        error: [{ type: 'text', text: 'Sandbox initialization failed: Invalid credentials' }],
      }),
    ).toBe(true);
    expect(
      toolResultIndicatesError(
        JSON.stringify({
          error: [{ type: 'text', text: 'Sandbox exec timed out after 300s' }],
        }),
      ),
    ).toBe(true);
    expect(toolResultIndicatesError({ success: false, error: 'Sandbox exec timed out after 300s' })).toBe(true);
    expect(toolResultIndicatesError(JSON.stringify({ success: false, error: 'timed out' }))).toBe(true);
    expect(toolResultIndicatesError({ success: true, response: { exitCode: 1, result: 'fail' } })).toBe(false);
    expect(toolResultIndicatesError({ success: true, error: null })).toBe(false);
    expect(toolResultIndicatesError({ response: { exitCode: 1, result: 'fail' } })).toBe(false);
    expect(toolResultIndicatesError({ error: null })).toBe(false);
    expect(toolResultIndicatesError({ error: '' })).toBe(false);
    expect(toolResultIndicatesError({ error: [] })).toBe(false);
    expect(toolResultIndicatesError(undefined)).toBe(false);
    expect(toolResultIndicatesError('plain text')).toBe(false);
    expect(toolResultIndicatesError('{"error":')).toBe(false);
  });

  it('parses sandbox args and results', () => {
    expect(parseSandboxArgs(JSON.stringify({ command: 'ls', intent: 'list' }))).toMatchObject({
      command: 'ls',
      intent: 'list',
    });
    expect(parseSandboxArgs('{"command":"pnpm test","intent":"still stream')).toEqual({
      command: 'pnpm test',
      intent: 'still stream',
      argsJson: '{"command":"pnpm test","intent":"still stream',
    });
    expect(parseSandboxResult(JSON.stringify({ response: { exitCode: 0, result: 'ok' } }))).toMatchObject({
      exitCode: 0,
      resultText: 'ok',
    });
    expect(parseSandboxResult('{"response":{"exitCode":0,"result":"streamed output"')).toEqual({
      exitCode: 0,
      resultText: 'streamed output',
      resultJson: '{"response":{"exitCode":0,"result":"streamed output"',
    });
    expect(parseSandboxResult('plain')).toEqual({ resultText: 'plain' });
  });

  it('parses push_artifact success results and rejects errors', () => {
    expect(parsePushArtifactResult({ artifact_id: 'a1', name: 'Report', url: '/artifacts/a1' })).toEqual({
      artifactId: 'a1',
      name: 'Report',
    });
    expect(parsePushArtifactResult(JSON.stringify({ artifact_id: 'a1', name: 'Report' }))).toEqual({
      artifactId: 'a1',
      name: 'Report',
    });
    expect(
      parsePushArtifactResult({
        content: [{ type: 'text', text: JSON.stringify({ artifact_id: 'a1', name: 'Report' }) }],
      }),
    ).toEqual({ artifactId: 'a1', name: 'Report' });
    expect(parsePushArtifactResult({ error_message: 'Push failed' })).toBeNull();
    expect(parsePushArtifactResult({ artifact_id: '', name: 'Report' })).toBeNull();
    expect(parsePushArtifactResult('plain')).toBeNull();
  });

  it('parses mcp tool args and display names', () => {
    expect(
      parseMcpToolArgs(
        JSON.stringify({
          mcp_server: 'github',
          tool_name: 'search',
          input: { q: 'x' },
        }),
      ),
    ).toEqual({
      mcpServer: 'github',
      innerToolName: 'search',
      input: { q: 'x' },
    });
    expect(mcpDisplayName('call_tool', 'github', 'search')).toBe('call_tool: search (github)');
    expect(mcpDisplayName('list_tools', 'github', undefined)).toBe('list_tools (github)');
    expect(mcpDisplayName('get_tool_output_schema', 'github', 'search')).toBe(
      'get_tool_output_schema: search (github)',
    );
  });

  it('pretty-prints json display values', () => {
    expect(getJsonDisplayValue('{"a":1}')).toEqual({
      value: '{\n  "a": 1\n}',
      isJson: true,
    });
    expect(getJsonDisplayValue('{"a":1,"streaming":"unfinished')).toEqual({
      value: '{"a":1,"streaming":"unfinished',
      isJson: false,
    });
    expect(getJsonDisplayValue('hello')).toEqual({
      value: 'hello',
      isJson: false,
    });
  });

  it('extracts tool result content arrays', () => {
    expect(getToolResultContent({ content: [{ text: '{"ok":true}' }] })).toEqual({
      data: '{\n  "ok": true\n}',
      isJson: true,
    });
  });

  it('parses web search and fetch summaries incrementally with query/URL fallbacks', () => {
    expect(
      parseWebSearchSummary({
        toolName: 'web_search',
        argsText: JSON.stringify({
          search_queries: ['depot pnpm cache'],
          objective: '  Find Depot pnpm docs  ',
        }),
      }),
    ).toBe('Find Depot pnpm docs');
    expect(
      parseWebSearchSummary({
        toolName: 'web_search',
        argsText: '{"search_queries":["pnpm"],"objective":"Streaming obj',
      }),
    ).toBe('Streaming obj');
    expect(
      parseWebSearchSummary({
        toolName: 'web_search',
        argsText: JSON.stringify({ search_queries: ['depot pnpm', 'buildkit cache'] }),
      }),
    ).toBe('depot pnpm, buildkit cache');
    expect(
      parseWebSearchSummary({
        toolName: 'web_fetch',
        argsText: JSON.stringify({ urls: ['https://depot.dev/docs'] }),
      }),
    ).toBe('https://depot.dev/docs');
    expect(parseWebSearchSummary({ toolName: 'web_search', argsText: undefined })).toBeUndefined();
    expect(parseWebSearchSummary({ toolName: 'web_search', argsText: 'not-json' })).toBeUndefined();
    expect(parseWebSearchSummary({ toolName: 'web_search', argsText: '{broken' })).toBeUndefined();
    expect(parseWebSearchSummary({ toolName: 'web_search', argsText: '[1, 2, 3]' })).toBeUndefined();
    expect(
      parseWebSearchSummary({
        toolName: 'web_search',
        argsText: JSON.stringify({ objective: 123, search_queries: [null, '   '] }),
      }),
    ).toBeUndefined();
    expect(
      parseWebSearchSummary({
        toolName: 'web_search',
        argsText: JSON.stringify({ objective: 'Find\nDepot\tdocs' }),
      }),
    ).toBe('Find Depot docs');
  });

  it('parses memory_search and memory_add summaries incrementally with safe fallbacks', () => {
    expect(
      parseMemorySummary({
        toolName: 'memory_search',
        argsText: JSON.stringify({ query: '  dietary\npreferences  ', limit: 5 }),
      }),
    ).toBe('dietary preferences');
    expect(
      parseMemorySummary({
        toolName: 'memory_add',
        argsText: JSON.stringify({ content: 'Always use pnpm instead of npm' }),
      }),
    ).toBe('Always use pnpm instead of npm');
    expect(
      parseMemorySummary({
        toolName: 'memory_search',
        argsText: '{"query":"Streaming mem',
      }),
    ).toBe('Streaming mem');
    expect(parseMemorySummary({ toolName: 'memory_search', argsText: undefined })).toBeUndefined();
    expect(parseMemorySummary({ toolName: 'memory_search', argsText: '{broken' })).toBeUndefined();
    expect(parseMemorySummary({ toolName: 'memory_search', argsText: '[1, 2]' })).toBeUndefined();
    expect(
      parseMemorySummary({ toolName: 'memory_search', argsText: JSON.stringify({ query: '   ' }) }),
    ).toBeUndefined();
    expect(parseMemorySummary({ toolName: 'memory_add', argsText: JSON.stringify({ content: 42 }) })).toBeUndefined();
  });

  it('parses artifact targets from args and results with safe fallbacks', () => {
    expect(
      parseArtifactTarget({
        toolName: 'push_artifact',
        argsText: JSON.stringify({ name: 'Q3 Report.pdf', path: '/workspace/q3.pdf' }),
      }),
    ).toBe('Q3 Report.pdf');
    expect(
      parseArtifactTarget({
        toolName: 'push_artifact',
        argsText: JSON.stringify({ artifact_id: 'art-1', path: '/workspace/report.pdf' }),
        result: { artifact_id: 'art-1', name: 'Q3 Executive Report' },
      }),
    ).toBe('Q3 Executive Report');
    expect(
      parseArtifactTarget({
        toolName: 'push_artifact',
        argsText: JSON.stringify({ artifact_id: 'art-1', path: '/workspace/charts/' }),
      }),
    ).toBe('charts');
    expect(
      parseArtifactTarget({
        toolName: 'push_artifact',
        argsText: JSON.stringify({ artifact_id: 'art-1', path: '/' }),
      }),
    ).toBe('art-1');
    expect(
      parseArtifactTarget({
        toolName: 'pull_artifact',
        argsText: JSON.stringify({ artifact_id: 'art-123' }),
      }),
    ).toBe('art-123');
    expect(
      parseArtifactTarget({
        toolName: 'pull_artifact',
        argsText: JSON.stringify({ artifact_id: 'art-123' }),
        result: { entry_point: 'report.pdf', downloaded_dir: '/tmp/art-123' },
      }),
    ).toBe('report.pdf');
    expect(
      parseArtifactTarget({
        toolName: 'pull_artifact',
        argsText: JSON.stringify({ artifact_id: 'art-123' }),
        result: { error_message: 'Artifact not found' },
      }),
    ).toBe('art-123');
    expect(
      parseArtifactTarget({
        toolName: 'update_artifact',
        argsText: JSON.stringify({ artifact_id: 'art-123', name: 'Q4 Report.pdf' }),
      }),
    ).toBe('Q4 Report.pdf');
    expect(
      parseArtifactTarget({
        toolName: 'update_artifact',
        argsText: '{"artifact_id":"art-123","name":"',
      }),
    ).toBe('art-123');
    expect(parseArtifactTarget({ toolName: 'push_artifact', argsText: '{}' })).toBeUndefined();
    expect(
      parseArtifactTarget({
        toolName: 'push_artifact',
        argsText: '{broken',
        result: { artifact_id: 'art-1', name: 'Ignored' },
      }),
    ).toBeUndefined();
    expect(parseArtifactTarget({ toolName: 'pull_artifact', argsText: '{}' })).toBeUndefined();
  });

  it('validates zero-required-arg built-in args and resolves built-in tool presentations', () => {
    expect(hasValidEmptyOrObjectArgs(undefined)).toBe(true);
    expect(hasValidEmptyOrObjectArgs('')).toBe(true);
    expect(hasValidEmptyOrObjectArgs('{}')).toBe(true);
    expect(hasValidEmptyOrObjectArgs('{"limit":10}')).toBe(true);
    expect(hasValidEmptyOrObjectArgs('{malformed')).toBe(false);
    expect(hasValidEmptyOrObjectArgs('[1,2]')).toBe(false);

    expect(resolveBuiltInToolPresentation({ toolName: 'list_artifacts', argsText: '{}' })).toEqual({
      summary: 'Listing artifacts',
      icon: 'gallery-horizontal-end',
      awaitingText: 'Loading…',
    });
    expect(resolveBuiltInToolPresentation({ toolName: 'get_current_datetime', argsText: '{}' })).toEqual({
      summary: 'Checking current time',
      icon: 'clock',
      awaitingText: 'Running…',
    });
    expect(resolveBuiltInToolPresentation({ toolName: 'get_openui_instructions', argsText: '{}' })).toEqual({
      summary: 'Loading OpenUI instructions',
      icon: 'book-open',
      awaitingText: 'Running…',
    });
    expect(resolveBuiltInToolPresentation({ toolName: 'list_artifacts', argsText: '{malformed' })).toBeUndefined();
    expect(
      resolveBuiltInToolPresentation({ toolName: 'get_current_datetime', argsText: '{malformed' }),
    ).toBeUndefined();
    expect(resolveBuiltInToolPresentation({ toolName: 'get_openui_instructions', argsText: '[1]' })).toBeUndefined();
    expect(resolveBuiltInToolPresentation({ toolName: 'custom_tool', argsText: '{}' })).toBeUndefined();
  });
});
