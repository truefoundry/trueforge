import { describe, expect, it } from 'vitest';

import { toolCallDescription } from '@/utils/sessionTimelineEvents.js';

describe('toolCallDescription', () => {
  it('shows the sandbox tool name and intent', () => {
    expect(
      toolCallDescription({
        function: {
          name: 'exec',
          arguments: JSON.stringify({ command: 'ls', intent: 'List workspace files' }),
        },
      }),
    ).toBe('Sandbox: exec - List workspace files');
    expect(
      toolCallDescription({
        function: { name: 'sandbox_exec', arguments: '{"intent":"Generate a PDF"}' },
      }),
    ).toBe('Sandbox: sandbox_exec - Generate a PDF');
  });

  it('falls back to the tool name when intent is missing', () => {
    expect(toolCallDescription({ function: { name: 'exec', arguments: '{"command":"ls"}' } })).toBe('Sandbox: exec');
    expect(toolCallDescription({ function: { name: 'search', arguments: '{"q":"x"}' } })).toBe('search');
  });

  it('shows web_search and web_fetch objective when present', () => {
    expect(
      toolCallDescription({
        function: {
          name: 'web_search',
          arguments: JSON.stringify({ objective: 'Find Depot docs', search_queries: ['depot'] }),
        },
      }),
    ).toBe('web_search - Find Depot docs');
    expect(
      toolCallDescription({
        function: {
          name: 'web_fetch',
          arguments: JSON.stringify({ objective: 'Extract cache flags', urls: ['https://depot.dev'] }),
        },
      }),
    ).toBe('web_fetch - Extract cache flags');
    expect(
      toolCallDescription({
        function: {
          name: 'web_search',
          arguments: JSON.stringify({ search_queries: ['depot'] }),
        },
      }),
    ).toBe('web_search - depot');
    expect(toolCallDescription({ function: { name: 'web_search', arguments: '{}' } })).toBe('web_search');
  });

  it('shows memory and artifact summaries when present', () => {
    expect(
      toolCallDescription({
        function: {
          name: 'memory_search',
          arguments: JSON.stringify({ query: 'dietary preferences' }),
        },
      }),
    ).toBe('memory_search - dietary preferences');
    expect(
      toolCallDescription({
        function: {
          name: 'memory_add',
          arguments: JSON.stringify({ content: 'Prefer concise answers' }),
        },
      }),
    ).toBe('memory_add - Prefer concise answers');
    expect(
      toolCallDescription({
        function: {
          name: 'push_artifact',
          arguments: JSON.stringify({ name: 'Q3 Report.pdf', path: '/tmp/q3.pdf' }),
        },
      }),
    ).toBe('push_artifact - Q3 Report.pdf');
    expect(
      toolCallDescription({
        function: {
          name: 'pull_artifact',
          arguments: JSON.stringify({ artifact_id: 'art-1' }),
        },
      }),
    ).toBe('pull_artifact - art-1');
    expect(
      toolCallDescription({
        function: {
          name: 'update_artifact',
          arguments: JSON.stringify({ artifact_id: 'art-1', name: 'Q4 Report.pdf' }),
        },
      }),
    ).toBe('update_artifact - Q4 Report.pdf');
    expect(toolCallDescription({ function: { name: 'list_artifacts', arguments: '{}' } })).toBe('list_artifacts');
    expect(toolCallDescription({ function: { name: 'memory_search', arguments: '{}' } })).toBe('memory_search');
  });

  it('unwraps deferred MCP meta-tool args so the real tool name is visible', () => {
    expect(
      toolCallDescription({
        function: {
          name: 'call_tool',
          arguments: JSON.stringify({
            mcp_server: 'github',
            tool_name: 'search_issues',
            input: { q: 'bug' },
          }),
        },
      }),
    ).toBe('call_tool: search_issues (github)');
    expect(
      toolCallDescription({
        function: {
          name: 'get_tool_info',
          arguments: JSON.stringify({ mcp_server: 'linear', tool_name: 'create_issue' }),
        },
      }),
    ).toBe('get_tool_info: create_issue (linear)');
    expect(
      toolCallDescription({
        function: {
          name: 'list_tools',
          arguments: JSON.stringify({ mcp_server: 'slack-workspace' }),
        },
      }),
    ).toBe('list_tools (slack-workspace)');
  });
});
