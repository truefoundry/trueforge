// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { AgentMcpEditorContent } from '@/atoms/draft/AgentMcpEditorContent.js';
import type { AgentSpec, McpToolSelection } from '@/server/types.js';
import { SlotsProvider } from '@/theme/SlotsProvider.js';

function tool(name: string, annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean }): McpToolSelection {
  const row: McpToolSelection = { id: name, name, description: name };
  if (annotations !== undefined) Reflect.set(row, 'annotations', annotations);
  return row;
}

const tools = [
  tool('list_items', { readOnlyHint: true, destructiveHint: false }),
  tool('rename_item', { readOnlyHint: false, destructiveHint: false }),
  tool('delete_item', { readOnlyHint: false, destructiveHint: true }),
];

function renderEditor({
  spec,
  onChange,
  serverTools = tools,
  toolsError = null,
  connectors = [{ id: 'linear', name: 'Linear', authenticated: true }],
  activeConnectorId = 'linear',
}: {
  spec: AgentSpec;
  onChange: (next: AgentSpec) => void;
  serverTools?: McpToolSelection[];
  toolsError?: string | null;
  connectors?: Array<{ id: string; name: string; authenticated: boolean }>;
  activeConnectorId?: string | null;
}) {
  return render(
    <SlotsProvider>
      <AgentMcpEditorContent
        spec={spec}
        connectors={connectors}
        query=""
        activeConnectorId={activeConnectorId}
        tools={serverTools}
        connectorLoading={false}
        connectorError={null}
        toolsLoading={false}
        toolsError={toolsError}
        onQueryChange={vi.fn()}
        onSelectConnector={vi.fn()}
        onRetryTools={vi.fn()}
        onChange={onChange}
      />
    </SlotsProvider>,
  );
}

const mountedSpec: AgentSpec = {
  model: { type: 'fixed', name: 'openai/gpt' },
  mcpServers: [{ id: 'linear', name: 'Linear', enableTools: ['@all'] }],
};

describe('AgentMcpEditorContent tool approvals', () => {
  it('marks write and destructive tools as approval-gated by default', () => {
    renderEditor({ spec: mountedSpec, onChange: vi.fn() });

    expect(screen.getByRole('button', { name: 'Require approval for rename_item' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByRole('button', { name: 'Require approval for delete_item' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByRole('button', { name: 'Require approval for list_items' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
  });

  it('gates a read-only tool the harness would otherwise auto-run', () => {
    const onChange = vi.fn();
    renderEditor({
      spec: {
        model: { type: 'fixed', name: 'openai/gpt' },
        mcpServers: [{ id: 'linear', name: 'Linear', enableTools: ['@all'], requireApprovalForTools: [] }],
      },
      onChange,
    });

    fireEvent.click(screen.getByRole('button', { name: 'Require approval for list_items' }));

    expect(onChange).toHaveBeenCalledWith({
      model: { type: 'fixed', name: 'openai/gpt' },
      mcpServers: [{ id: 'linear', name: 'Linear', enableTools: ['@all'], requireApprovalForTools: ['list_items'] }],
    });
  });

  it('collapses to @all once every tool is gated', () => {
    const onChange = vi.fn();
    renderEditor({
      spec: {
        model: { type: 'fixed', name: 'openai/gpt' },
        mcpServers: [
          { id: 'linear', name: 'Linear', enableTools: ['@all'], requireApprovalForTools: ['@write', '@destructive'] },
        ],
      },
      onChange,
    });

    fireEvent.click(screen.getByRole('button', { name: 'Require approval for list_items' }));

    expect(onChange).toHaveBeenCalledWith({
      model: { type: 'fixed', name: 'openai/gpt' },
      mcpServers: [{ id: 'linear', name: 'Linear', enableTools: ['@all'], requireApprovalForTools: ['@all'] }],
    });
  });

  it('writes an empty list when the last gated tool is set to auto-run', () => {
    const onChange = vi.fn();
    renderEditor({
      spec: {
        model: { type: 'fixed', name: 'openai/gpt' },
        mcpServers: [
          { id: 'linear', name: 'Linear', enableTools: ['@all'], requireApprovalForTools: ['@destructive'] },
        ],
      },
      onChange,
    });

    fireEvent.click(screen.getByRole('button', { name: 'Require approval for delete_item' }));

    expect(onChange).toHaveBeenCalledWith({
      model: { type: 'fixed', name: 'openai/gpt' },
      mcpServers: [{ id: 'linear', name: 'Linear', enableTools: ['@all'], requireApprovalForTools: [] }],
    });
  });

  it('drops the field when the selection returns to the harness default', () => {
    const onChange = vi.fn();
    renderEditor({
      spec: {
        model: { type: 'fixed', name: 'openai/gpt' },
        mcpServers: [
          { id: 'linear', name: 'Linear', enableTools: ['@all'], requireApprovalForTools: ['@destructive'] },
        ],
      },
      onChange,
    });

    fireEvent.click(screen.getByRole('button', { name: 'Require approval for rename_item' }));

    expect(onChange).toHaveBeenCalledWith({
      model: { type: 'fixed', name: 'openai/gpt' },
      mcpServers: [{ id: 'linear', name: 'Linear', enableTools: ['@all'] }],
    });
  });

  it('gates every destructive tool from the section toggle', () => {
    const onChange = vi.fn();
    renderEditor({
      spec: {
        model: { type: 'fixed', name: 'openai/gpt' },
        mcpServers: [{ id: 'linear', name: 'Linear', enableTools: ['@all'], requireApprovalForTools: [] }],
      },
      onChange,
    });

    fireEvent.click(screen.getByRole('switch', { name: 'Require approval for all destructive tools' }));

    expect(onChange).toHaveBeenCalledWith({
      model: { type: 'fixed', name: 'openai/gpt' },
      mcpServers: [{ id: 'linear', name: 'Linear', enableTools: ['@all'], requireApprovalForTools: ['@destructive'] }],
    });
  });

  it('gates every other tool from the section toggle', () => {
    const onChange = vi.fn();
    renderEditor({
      spec: {
        model: { type: 'fixed', name: 'openai/gpt' },
        mcpServers: [{ id: 'linear', name: 'Linear', enableTools: ['@all'], requireApprovalForTools: [] }],
      },
      onChange,
    });

    fireEvent.click(screen.getByRole('switch', { name: 'Require approval for all other tools' }));

    expect(onChange).toHaveBeenCalledWith({
      model: { type: 'fixed', name: 'openai/gpt' },
      mcpServers: [{ id: 'linear', name: 'Linear', enableTools: ['@all'], requireApprovalForTools: ['@write'] }],
    });
  });

  it('starts both write and destructive section toggles on and keeps write tools gated when destructive is switched off', () => {
    const onChange = vi.fn();
    renderEditor({ spec: mountedSpec, onChange });
    const destructiveToggle = screen.getByRole('switch', { name: 'Require approval for all destructive tools' });
    const otherToggle = screen.getByRole('switch', { name: 'Require approval for all other tools' });

    expect(destructiveToggle).toBeChecked();
    expect(otherToggle).toBeChecked();
    fireEvent.click(destructiveToggle);

    expect(onChange).toHaveBeenCalledWith({
      model: { type: 'fixed', name: 'openai/gpt' },
      mcpServers: [{ id: 'linear', name: 'Linear', enableTools: ['@all'], requireApprovalForTools: ['@write'] }],
    });
  });

  it('offers section approval toggles for other and destructive tools', () => {
    renderEditor({ spec: mountedSpec, onChange: vi.fn() });

    expect(screen.getByRole('switch', { name: 'Require approval for all other tools' })).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Require approval for all destructive tools' })).toBeInTheDocument();
    expect(screen.getAllByText('Approval required')).toHaveLength(2);
    expect(screen.queryByRole('switch', { name: /Require approval for all read-only/ })).not.toBeInTheDocument();
  });

  it('hides approval controls for tools that are not enabled', () => {
    renderEditor({
      spec: {
        model: { type: 'fixed', name: 'openai/gpt' },
        mcpServers: [{ id: 'linear', name: 'Linear', enableTools: ['delete_item'] }],
      },
      onChange: vi.fn(),
    });

    expect(screen.getByRole('button', { name: 'Require approval for delete_item' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Require approval for rename_item' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Require approval for list_items' })).not.toBeInTheDocument();
  });

  it('hides a section approval toggle when none of its tools are enabled', () => {
    renderEditor({
      spec: {
        model: { type: 'fixed', name: 'openai/gpt' },
        mcpServers: [{ id: 'linear', name: 'Linear', enableTools: ['rename_item'] }],
      },
      onChange: vi.fn(),
    });

    expect(screen.getByRole('switch', { name: 'Require approval for all other tools' })).toBeInTheDocument();
    expect(
      screen.queryByRole('switch', { name: 'Require approval for all destructive tools' }),
    ).not.toBeInTheDocument();
  });

  it('shows no approval controls until the server is added', () => {
    renderEditor({ spec: { model: { type: 'fixed', name: 'openai/gpt' } }, onChange: vi.fn() });

    expect(screen.queryByRole('button', { name: /^Require approval for/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('switch', { name: /^Require approval for/ })).not.toBeInTheDocument();
  });

  it('lets a mounted server clear approvals when tool listing fails', () => {
    const onChange = vi.fn();
    renderEditor({
      spec: mountedSpec,
      onChange,
      serverTools: [],
      toolsError: 'Failed to list tools',
    });

    const trigger = screen.getByRole('button', { name: 'Require tool approvals for this server' });
    expect(trigger).toHaveTextContent('Destructive only');
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole('option', { name: 'Never' }));

    expect(onChange).toHaveBeenCalledWith({
      model: { type: 'fixed', name: 'openai/gpt' },
      mcpServers: [{ id: 'linear', name: 'Linear', enableTools: ['@all'], requireApprovalForTools: [] }],
    });
  });

  it('writes @all when All tools is chosen while tool listing failed', () => {
    const onChange = vi.fn();
    renderEditor({
      spec: {
        model: { type: 'fixed', name: 'openai/gpt' },
        mcpServers: [{ id: 'linear', name: 'Linear', enableTools: ['@all'], requireApprovalForTools: [] }],
      },
      onChange,
      serverTools: [],
      toolsError: 'Failed to list tools',
    });

    const trigger = screen.getByRole('button', { name: 'Require tool approvals for this server' });
    expect(trigger).toHaveTextContent('Never');
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole('option', { name: 'All tools' }));

    expect(onChange).toHaveBeenCalledWith({
      model: { type: 'fixed', name: 'openai/gpt' },
      mcpServers: [{ id: 'linear', name: 'Linear', enableTools: ['@all'], requireApprovalForTools: ['@all'] }],
    });
  });

  it('shows All tools in the server approval dropdown when the server gates every tool', () => {
    renderEditor({
      spec: {
        model: { type: 'fixed', name: 'openai/gpt' },
        mcpServers: [{ id: 'linear', name: 'Linear', enableTools: ['@all'], requireApprovalForTools: ['@all'] }],
      },
      onChange: vi.fn(),
      serverTools: [],
      toolsError: 'Failed to list tools',
    });

    expect(screen.getByRole('button', { name: 'Require tool approvals for this server' })).toHaveTextContent(
      'All tools',
    );
  });

  it('shows the Failed to load tools title and the BE error description', () => {
    renderEditor({
      spec: mountedSpec,
      onChange: vi.fn(),
      serverTools: [],
      toolsError: 'Upstream timed out while listing tools',
    });

    expect(screen.getByText('Failed to load tools')).toBeInTheDocument();
    expect(screen.getByText('Upstream timed out while listing tools')).toBeInTheDocument();
  });

  it('shows the approval badge in selected tools only while approvals are not Never', () => {
    const failed = { serverTools: [], toolsError: 'Failed to list tools' };
    const on = renderEditor({ spec: mountedSpec, onChange: vi.fn(), ...failed });
    expect(screen.getByText('approval')).toBeInTheDocument();
    on.unmount();

    renderEditor({
      spec: {
        model: { type: 'fixed', name: 'openai/gpt' },
        mcpServers: [{ id: 'linear', name: 'Linear', enableTools: ['@all'], requireApprovalForTools: [] }],
      },
      onChange: vi.fn(),
      ...failed,
    });
    expect(screen.queryByText('approval')).not.toBeInTheDocument();
  });

  it("badges ALL TOOLS per mount from that mount's selectors when tools are unloaded", () => {
    renderEditor({
      spec: {
        model: { type: 'fixed', name: 'openai/gpt' },
        mcpServers: [
          { id: 'linear', name: 'Linear', enableTools: ['@all'] },
          { id: 'slack', name: 'Slack', enableTools: ['@all'], requireApprovalForTools: [] },
        ],
      },
      onChange: vi.fn(),
      serverTools: [],
      toolsError: 'Failed to list tools',
      connectors: [
        { id: 'linear', name: 'Linear', authenticated: true },
        { id: 'slack', name: 'Slack', authenticated: true },
      ],
      activeConnectorId: 'linear',
    });

    // Active Linear uses the default approval policy; Slack is Never — do not reuse Linear’s flag.
    expect(screen.getAllByText('ALL TOOLS ENABLED')).toHaveLength(2);
    expect(screen.getAllByText('approval')).toHaveLength(1);
  });

  it('badges a selected tool without annotations only for @all or an exact name match', () => {
    const failed = { serverTools: [], toolsError: 'Failed to list tools' };
    const mismatched = renderEditor({
      spec: {
        model: { type: 'fixed', name: 'openai/gpt' },
        mcpServers: [
          {
            id: 'linear',
            name: 'Linear',
            enableTools: ['delete_item'],
            requireApprovalForTools: ['export_customer_data'],
          },
        ],
      },
      onChange: vi.fn(),
      ...failed,
    });
    expect(screen.queryByText('approval')).not.toBeInTheDocument();
    mismatched.unmount();

    renderEditor({
      spec: {
        model: { type: 'fixed', name: 'openai/gpt' },
        mcpServers: [
          {
            id: 'linear',
            name: 'Linear',
            enableTools: ['delete_item'],
            requireApprovalForTools: ['delete_item'],
          },
        ],
      },
      onChange: vi.fn(),
      ...failed,
    });
    expect(screen.getByText('approval')).toBeInTheDocument();
  });

  it('hides the server approval dropdown until the server is mounted', () => {
    renderEditor({
      spec: { model: { type: 'fixed', name: 'openai/gpt' } },
      onChange: vi.fn(),
      serverTools: [],
      toolsError: 'Failed to list tools',
    });

    expect(screen.queryByRole('button', { name: 'Require tool approvals for this server' })).not.toBeInTheDocument();
  });

  it('gates only the enabled destructive tools', () => {
    const onChange = vi.fn();
    renderEditor({
      spec: {
        model: { type: 'fixed', name: 'openai/gpt' },
        mcpServers: [{ id: 'linear', name: 'Linear', enableTools: ['delete_item'], requireApprovalForTools: [] }],
      },
      onChange,
      serverTools: [...tools, tool('purge_items', { readOnlyHint: false, destructiveHint: true })],
    });

    fireEvent.click(screen.getByRole('switch', { name: 'Require approval for all destructive tools' }));

    expect(onChange).toHaveBeenCalledWith({
      model: { type: 'fixed', name: 'openai/gpt' },
      mcpServers: [
        { id: 'linear', name: 'Linear', enableTools: ['delete_item'], requireApprovalForTools: ['delete_item'] },
      ],
    });
  });

  it('summarizes how many selected tools need approval', () => {
    renderEditor({
      spec: {
        model: { type: 'fixed', name: 'openai/gpt' },
        mcpServers: [{ id: 'linear', name: 'Linear', enableTools: ['list_items', 'rename_item', 'delete_item'] }],
      },
      onChange: vi.fn(),
    });

    expect(screen.getByText('Selected Tools (3)')).toBeInTheDocument();
    expect(screen.getByText('3 selected · 2 need approval')).toBeInTheDocument();
    expect(screen.getAllByText('approval')).toHaveLength(2);
  });

  it('enables every tool in a section from its Enable all switch', () => {
    const onChange = vi.fn();
    renderEditor({ spec: { model: { type: 'fixed', name: 'openai/gpt' } }, onChange });

    fireEvent.click(screen.getByRole('switch', { name: 'Enable all destructive tools' }));

    expect(onChange).toHaveBeenCalledWith({
      model: { type: 'fixed', name: 'openai/gpt' },
      mcpServers: [{ id: 'linear', name: 'Linear', enableTools: ['delete_item'] }],
    });
  });

  it('keeps write approval when selecting an Other tool under the harness default', () => {
    const onChange = vi.fn();
    renderEditor({
      spec: {
        model: { type: 'fixed', name: 'openai/gpt' },
        mcpServers: [
          {
            id: 'linear',
            name: 'Linear',
            enableTools: ['list_items'],
            requireApprovalForTools: ['@write', '@destructive'],
          },
        ],
      },
      onChange,
    });

    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: 'rename_item' }));

    expect(onChange).toHaveBeenCalledWith({
      model: { type: 'fixed', name: 'openai/gpt' },
      mcpServers: [
        {
          id: 'linear',
          name: 'Linear',
          enableTools: ['list_items', 'rename_item'],
        },
      ],
    });
  });

  it('keeps approval on when selecting a destructive tool', () => {
    const onChange = vi.fn();
    renderEditor({
      spec: {
        model: { type: 'fixed', name: 'openai/gpt' },
        mcpServers: [{ id: 'linear', name: 'Linear', enableTools: ['list_items'], requireApprovalForTools: [] }],
      },
      onChange,
    });

    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: 'delete_item' }));

    expect(onChange).toHaveBeenCalledWith({
      model: { type: 'fixed', name: 'openai/gpt' },
      mcpServers: [
        {
          id: 'linear',
          name: 'Linear',
          enableTools: ['list_items', 'delete_item'],
          requireApprovalForTools: ['@destructive'],
        },
      ],
    });
  });
});
