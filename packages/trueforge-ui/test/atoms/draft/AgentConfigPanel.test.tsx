// @vitest-environment jsdom
import { fireEvent, render, screen, within } from '@testing-library/react';
import { modelParams } from '@truefoundry/trueforge-assistant-ui-runtime';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import { AgentConfigPanel } from '@/atoms/draft/AgentConfigPanel.js';
import { withInitialUserMessages } from '@/atoms/draft/agentConfigMessages.js';
import { CompactLayoutProvider } from '@/atoms/lib/CompactLayoutContext.js';
import type { AgentSpec, AutoRoutingCategory, ModelSelection } from '@/server/types.js';
import { SlotsProvider } from '@/theme/SlotsProvider.js';

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute('open');
    this.dispatchEvent(new Event('close'));
  };
});

const model: ModelSelection = {
  id: 'claude',
  name: 'anthropic/claude',
  provider: { name: 'Anthropic' },
  properties: {
    contextLength: 200_000,
    maxOutputTokens: 8_192,
  },
};

const secondModel: ModelSelection = {
  id: 'claude-sonnet',
  name: 'anthropic/claude-sonnet',
  provider: { name: 'Anthropic' },
  properties: {
    contextLength: 200_000,
    maxOutputTokens: 32_000,
  },
};

const catalogProps = {
  models: [model, secondModel],
  modelsLoading: false,
  modelsError: null,
  skills: [{ id: 'agent-skill:acme/team-a/echo:3', name: 'Echo', version: 3 }],
};

const spec: AgentSpec = {
  model: {
    type: 'fixed',
    name: model.name,
    params: {
      maxTokens: 25000,
      reasoningEffort: 'high',
      temperature: 0.7,
      topP: 0.9,
      topK: 40,
      parallelToolCalls: true,
    },
  },
  instructions: 'Be useful.',
  mcpServers: [{ id: 'github', name: 'GitHub', enableTools: ['issues.list'] }],
  skills: [{ id: 'research', name: 'Research' }],
  config: { sandbox: { enabled: true } },
};

describe('AgentConfigPanel', () => {
  it('shows supported configuration and omits deferred sections', () => {
    render(
      <SlotsProvider>
        <AgentConfigPanel
          spec={spec}
          model={model}
          {...catalogProps}
          skillsAvailable
          instructions={spec.instructions ?? ''}
          onOpenEditor={vi.fn()}
        />
      </SlotsProvider>,
    );

    expect(screen.getByText(/200K/)).toBeInTheDocument();
    expect(screen.getByText('25000')).toBeInTheDocument();
    expect(screen.queryByText('temperature:')).not.toBeInTheDocument();
    expect(screen.queryByText('top-k:')).not.toBeInTheDocument();
    expect(screen.queryByText('parallel tool calls:')).not.toBeInTheDocument();
    expect(screen.queryByText('file downloads:')).not.toBeInTheDocument();
    expect(screen.queryByText('compaction threshold:')).not.toBeInTheDocument();
    expect(screen.getByText('large tool response:')).toBeInTheDocument();
    expect(screen.getByText('dynamic sub-agents:')).toBeInTheDocument();
    expect(screen.getByText('generative UI:')).toBeInTheDocument();
    expect(screen.getByText('ask user questions:')).toBeInTheDocument();
    expect(screen.getByText('1 tools')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Edit Runtime Config' })).toBeInTheDocument();
    expect(screen.queryByText('Structured Output')).not.toBeInTheDocument();
    expect(screen.queryByText('Metadata')).not.toBeInTheDocument();
    expect(screen.queryByText('Endpoint')).not.toBeInTheDocument();
    expect(screen.queryByText('Variables')).not.toBeInTheDocument();
    expect(screen.queryByText('Initial messages')).not.toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'Skills' }).closest('div.items-start')?.querySelector('svg'),
    ).toHaveClass('lucide-scroll-text');
    expect(screen.getByRole('heading', { name: 'Agent Config' }).parentElement).toHaveClass(
      'min-h-14',
      'border-b',
      'bg-topbar-bg',
      'px-3',
      'py-1.5',
    );
  });

  it('routes editor actions from the configuration summary', () => {
    const onOpenEditor = vi.fn();
    render(
      <SlotsProvider>
        <AgentConfigPanel
          spec={spec}
          model={model}
          {...catalogProps}
          skillsAvailable
          instructions={spec.instructions ?? ''}
          onOpenEditor={onOpenEditor}
        />
      </SlotsProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Model settings' }));
    expect(screen.getByRole('menu')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Parameters' })).toBeInTheDocument();
    expect(onOpenEditor).not.toHaveBeenCalledWith('model-settings');

    fireEvent.click(screen.getByRole('button', { name: 'Edit Runtime Config' }));
    expect(onOpenEditor).toHaveBeenCalledWith('runtime');

    fireEvent.click(screen.getByRole('button', { name: 'Edit Instructions' }));
    expect(onOpenEditor).toHaveBeenCalledWith('instructions');
  });

  it('toggles model settings dropdown when clicking the model params summary', () => {
    const onOpenEditor = vi.fn();
    render(
      <SlotsProvider>
        <AgentConfigPanel
          spec={spec}
          model={model}
          {...catalogProps}
          skillsAvailable
          instructions={spec.instructions ?? ''}
          onOpenEditor={onOpenEditor}
        />
      </SlotsProvider>,
    );

    const summaryButton = screen.getByRole('button', { name: 'Edit model settings' });
    // Real clicks fire mousedown then click; DropdownMenu dismisses on document mousedown.
    fireEvent.mouseDown(summaryButton);
    fireEvent.click(summaryButton);
    expect(screen.getByRole('menu')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Parameters' })).toBeInTheDocument();
    expect(onOpenEditor).not.toHaveBeenCalledWith('model-settings');

    fireEvent.mouseDown(summaryButton);
    fireEvent.click(summaryButton);
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  it('opens the model catalog as a dropdown and selects a model', () => {
    const onChange = vi.fn();
    const onOpenEditor = vi.fn();
    render(
      <SlotsProvider>
        <AgentConfigPanel
          spec={spec}
          model={model}
          {...catalogProps}
          skillsAvailable
          instructions={spec.instructions ?? ''}
          onOpenEditor={onOpenEditor}
          onChange={onChange}
        />
      </SlotsProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Edit Model' }));

    expect(screen.getByRole('menu')).toBeInTheDocument();
    expect(screen.getByText('Context')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('option', { name: /claude-sonnet/ }));

    expect(onChange).toHaveBeenCalledWith({
      ...spec,
      model: {
        type: 'fixed',
        name: secondModel.name,
        params: { ...modelParams(spec.model), reasoningEffort: undefined },
      },
    });
    expect(onOpenEditor).not.toHaveBeenCalledWith('model');
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  it('places model settings beside the model selector and opens it independently', () => {
    const onOpenEditor = vi.fn();
    render(
      <SlotsProvider>
        <AgentConfigPanel
          spec={spec}
          model={model}
          {...catalogProps}
          skillsAvailable
          instructions={spec.instructions ?? ''}
          onOpenEditor={onOpenEditor}
          onChange={vi.fn()}
        />
      </SlotsProvider>,
    );

    const modelTrigger = screen.getByRole('button', { name: 'Edit Model' });
    const settingsTrigger = screen.getByRole('button', { name: 'Model settings' });
    const modelDropdown = modelTrigger.parentElement?.parentElement;
    const settingsDropdown = settingsTrigger.parentElement?.parentElement;

    expect(modelDropdown?.parentElement).toBe(settingsDropdown?.parentElement);

    fireEvent.click(settingsTrigger);
    expect(screen.getByRole('menu')).toBeInTheDocument();
    expect(screen.queryByText('Select model')).not.toBeInTheDocument();
    expect(onOpenEditor).not.toHaveBeenCalled();
  });

  it('uses bottom sheets for compact model selection and settings', () => {
    const onChange = vi.fn();
    render(
      <CompactLayoutProvider>
        <SlotsProvider>
          <AgentConfigPanel
            spec={spec}
            model={model}
            {...catalogProps}
            skillsAvailable
            instructions={spec.instructions ?? ''}
            onOpenEditor={vi.fn()}
            onChange={onChange}
          />
        </SlotsProvider>
      </CompactLayoutProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Edit Model' }));

    expect(screen.getByRole('dialog', { name: 'Select model' })).toBeInTheDocument();
    expect(screen.getByText('Select provider')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Anthropic' }));
    expect(screen.getByRole('button', { name: 'Back to providers' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('option', { name: /claude-sonnet/ }));

    expect(onChange).toHaveBeenCalled();
    expect(screen.queryByRole('dialog', { name: 'Select model' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Model settings' }));

    expect(screen.getByRole('dialog', { name: 'Model settings' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Parameters' })).toBeInTheDocument();
    expect(screen.queryByText('Select provider')).not.toBeInTheDocument();
  });

  it('previews instructions and summarizes initial user messages', () => {
    const specWithMessages = withInitialUserMessages({
      spec,
      messages: [
        { type: 'user.message', content: 'First prompt' },
        { type: 'user.message', content: 'Second prompt' },
      ],
    });

    render(
      <SlotsProvider>
        <AgentConfigPanel
          spec={specWithMessages}
          model={model}
          {...catalogProps}
          skillsAvailable
          instructions="Use the configured tools carefully."
          onOpenEditor={vi.fn()}
        />
      </SlotsProvider>,
    );

    expect(screen.getByText('Use the configured tools carefully.')).toBeInTheDocument();
    expect(screen.getByText('2 user messages')).toBeInTheDocument();
  });

  it('removes an MCP server directly from its config chip', () => {
    const onChange = vi.fn();
    render(
      <SlotsProvider>
        <AgentConfigPanel
          spec={spec}
          model={model}
          {...catalogProps}
          skillsAvailable
          instructions={spec.instructions ?? ''}
          onOpenEditor={vi.fn()}
          onChange={onChange}
        />
      </SlotsProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Remove GitHub' }));
    expect(onChange).toHaveBeenCalledWith({ ...spec, mcpServers: [] });
  });

  it('toggles MCP preload from the config chip', () => {
    const onChange = vi.fn();
    render(
      <SlotsProvider>
        <AgentConfigPanel
          spec={spec}
          model={model}
          {...catalogProps}
          skillsAvailable
          instructions={spec.instructions ?? ''}
          onOpenEditor={vi.fn()}
          onChange={onChange}
        />
      </SlotsProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Preload tools for GitHub' }));
    expect(onChange).toHaveBeenCalledWith({
      ...spec,
      mcpServers: [{ id: 'github', name: 'GitHub', enableTools: ['issues.list'], preload: true }],
    });
  });

  it('removes a skill directly from its config chip without offering preload for a git skill', () => {
    const onChange = vi.fn();
    render(
      <SlotsProvider>
        <AgentConfigPanel
          spec={spec}
          model={model}
          {...catalogProps}
          skillsAvailable
          instructions={spec.instructions ?? ''}
          onOpenEditor={vi.fn()}
          onChange={onChange}
        />
      </SlotsProvider>,
    );

    expect(screen.queryByRole('button', { name: 'Preload skill Research' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Remove Research' }));
    expect(onChange).toHaveBeenCalledWith({ ...spec, skills: [] });
  });

  it('toggles preload for an older version of a TrueFoundry skill', () => {
    const onChange = vi.fn();
    const registrySpec = {
      ...spec,
      skills: [{ id: 'agent-skill:acme/team-a/echo:2', name: 'Echo' }],
    };
    render(
      <SlotsProvider>
        <AgentConfigPanel
          spec={registrySpec}
          model={model}
          {...catalogProps}
          skillsAvailable
          instructions={registrySpec.instructions ?? ''}
          onOpenEditor={vi.fn()}
          onChange={onChange}
        />
      </SlotsProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Preload skill Echo' }));
    expect(onChange).toHaveBeenCalledWith({
      ...registrySpec,
      skills: [{ id: 'agent-skill:acme/team-a/echo:2', name: 'Echo', preload: true }],
    });
  });

  it('keeps the preload tooltips from capturing pointer events over the toggle', () => {
    const registrySpec = {
      ...spec,
      skills: [{ id: 'agent-skill:acme/team-a/echo:2', name: 'Echo' }],
    };
    render(
      <SlotsProvider>
        <AgentConfigPanel
          spec={registrySpec}
          model={model}
          {...catalogProps}
          skillsAvailable
          instructions={registrySpec.instructions ?? ''}
          onOpenEditor={vi.fn()}
          onChange={vi.fn()}
        />
      </SlotsProvider>,
    );

    fireEvent.mouseEnter(screen.getByRole('button', { name: 'Preload skill Echo' }));
    expect(screen.getByText('Preload skill').closest('[role="tooltip"]')).toHaveClass('pointer-events-none');
    fireEvent.mouseLeave(screen.getByRole('button', { name: 'Preload skill Echo' }));

    fireEvent.mouseEnter(screen.getByRole('button', { name: 'Preload tools for GitHub' }));
    expect(screen.getByText('Preload tools').closest('[role="tooltip"]')).toHaveClass('pointer-events-none');
  });

  it('leaves keyboard activation of chip controls to the chip', () => {
    const onOpenEditor = vi.fn();
    render(
      <SlotsProvider>
        <AgentConfigPanel
          spec={spec}
          model={model}
          {...catalogProps}
          skillsAvailable
          instructions={spec.instructions ?? ''}
          onOpenEditor={onOpenEditor}
          onChange={vi.fn()}
        />
      </SlotsProvider>,
    );

    fireEvent.keyDown(screen.getByRole('button', { name: 'Remove GitHub' }), { key: 'Enter' });
    fireEvent.keyDown(screen.getByRole('button', { name: 'Preload tools for GitHub' }), { key: ' ' });

    expect(onOpenEditor).not.toHaveBeenCalled();
  });

  it('opens the MCP editor from the section add action', () => {
    const onOpenEditor = vi.fn();
    render(
      <SlotsProvider>
        <AgentConfigPanel
          spec={spec}
          model={model}
          {...catalogProps}
          skillsAvailable
          instructions={spec.instructions ?? ''}
          onOpenEditor={onOpenEditor}
          onChange={vi.fn()}
        />
      </SlotsProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Add MCP server' }));
    expect(onOpenEditor).toHaveBeenCalledWith('mcp');
  });

  it('opens the clicked MCP server chip instead of the first mounted server', () => {
    const onOpenEditor = vi.fn();
    render(
      <SlotsProvider>
        <AgentConfigPanel
          spec={{
            ...spec,
            mcpServers: [
              { id: 'github', name: 'GitHub', enableTools: ['issues.list'] },
              { id: 'slack', name: 'Slack', enableTools: ['@all'] },
            ],
          }}
          model={model}
          {...catalogProps}
          skillsAvailable
          instructions={spec.instructions ?? ''}
          onOpenEditor={onOpenEditor}
          onChange={vi.fn()}
        />
      </SlotsProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Configure Slack' }));
    expect(onOpenEditor).toHaveBeenCalledTimes(1);
    expect(onOpenEditor).toHaveBeenCalledWith('mcp', { connectorId: 'slack' });
  });

  it('shows the MCP empty state without a selected-servers message', () => {
    render(
      <SlotsProvider>
        <AgentConfigPanel
          spec={{ ...spec, mcpServers: [] }}
          model={model}
          {...catalogProps}
          skillsAvailable
          instructions={spec.instructions ?? ''}
          onOpenEditor={vi.fn()}
        />
      </SlotsProvider>,
    );

    expect(screen.getByText('MCP Servers')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add MCP server' })).toBeInTheDocument();
    expect(screen.queryByText('No MCP servers selected.')).not.toBeInTheDocument();
  });

  it('renders an optional close action for overlay layouts', () => {
    const onClose = vi.fn();
    render(
      <SlotsProvider>
        <AgentConfigPanel
          spec={spec}
          model={model}
          {...catalogProps}
          skillsAvailable
          instructions={spec.instructions ?? ''}
          onOpenEditor={vi.fn()}
          onClose={onClose}
        />
      </SlotsProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Close agent config' }));
    expect(onClose).toHaveBeenCalledOnce();
  });
});

describe('AgentConfigPanel with an Auto model', () => {
  const routable = (
    name: string,
    categories: AutoRoutingCategory[] = ['basic', 'standard', 'advanced', 'frontier'],
  ): ModelSelection => ({
    id: name.slice(name.indexOf('/') + 1),
    name,
    provider: { name: 'Anthropic' },
    properties: { autoRouting: { supported: true, enabled: true, categories } },
  });
  const workspaceModels = ['sonnet', 'haiku', 'opus', 'fable'].map(name => routable(`anthropic/${name}`));
  const candidateModels = workspaceModels.map(item => item.name);

  function renderAuto({
    candidates = candidateModels,
    onChange = vi.fn(),
    disabled = false,
    models = workspaceModels,
  }: {
    candidates?: string[];
    onChange?: (next: AgentSpec) => void;
    disabled?: boolean;
    models?: ModelSelection[];
  }) {
    const autoSpec: AgentSpec = { model: { type: 'auto', candidateModels: candidates } };
    render(
      <SlotsProvider>
        <AgentConfigPanel
          spec={autoSpec}
          models={models}
          modelsLoading={false}
          modelsError={null}
          skillsAvailable={false}
          instructions=""
          onOpenEditor={vi.fn()}
          onChange={onChange}
          disabled={disabled}
        />
      </SlotsProvider>,
    );
    return autoSpec;
  }

  it('shows Auto without a candidates row', () => {
    renderAuto({});

    expect(screen.getByRole('button', { name: 'Edit Model' })).toHaveTextContent('Auto');
    expect(screen.getByRole('button', { name: 'Edit Model' })).not.toHaveTextContent('models');
    expect(screen.queryByRole('button', { name: 'Edit candidate models' })).not.toBeInTheDocument();
    expect(screen.queryByText(/candidates:/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Model settings' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit model settings' })).not.toBeInTheDocument();
    expect(screen.queryByText(/removed from workspace list/)).not.toBeInTheDocument();
  });

  it('still shows Auto when the agent names no candidates', () => {
    renderAuto({ candidates: [] });

    expect(screen.getByRole('button', { name: 'Edit Model' })).toHaveTextContent('Auto');
    expect(screen.queryByRole('button', { name: 'Edit candidate models' })).not.toBeInTheDocument();
  });

  it('warns about candidates the workspace dropped and syncs them away on hover', async () => {
    const onChange = vi.fn();
    renderAuto({ candidates: [...candidateModels, 'anthropic/retired'], onChange });

    fireEvent.mouseEnter(screen.getByText('1 model removed from workspace list'));
    const card = await screen.findByRole('tooltip');
    expect(card).toHaveTextContent('Workspace model list changed since this agent was saved.');
    fireEvent.click(within(card).getByRole('button', { name: 'Sync with workspace' }));

    expect(onChange).toHaveBeenCalledWith({ model: { type: 'auto', candidateModels } });
  });

  it('keeps a short list as it is when syncing leaves every tier covered', async () => {
    const onChange = vi.fn();
    renderAuto({ candidates: ['anthropic/sonnet', 'anthropic/retired'], onChange });

    fireEvent.mouseEnter(screen.getByText('1 model removed from workspace list'));
    const card = await screen.findByRole('tooltip');
    expect(card).not.toHaveTextContent("Can't sync");
    fireEvent.click(within(card).getByRole('button', { name: 'Sync with workspace' }));

    expect(onChange).toHaveBeenCalledWith({ model: { type: 'auto', candidateModels: ['anthropic/sonnet'] } });
  });

  it('adds a workspace model when syncing would leave a tier uncovered', async () => {
    const onChange = vi.fn();
    const basicOnly = routable('anthropic/mini', ['basic']);
    renderAuto({
      candidates: [basicOnly.name, 'anthropic/retired'],
      onChange,
      models: [basicOnly, ...workspaceModels],
    });

    fireEvent.mouseEnter(screen.getByText('1 model removed from workspace list'));
    const card = await screen.findByRole('tooltip');
    fireEvent.click(within(card).getByRole('button', { name: 'Sync with workspace' }));

    expect(onChange).toHaveBeenCalledWith({
      model: { type: 'auto', candidateModels: [basicOnly.name, 'anthropic/sonnet'] },
    });
  });

  it('disables Sync when the workspace models cannot cover every tier', async () => {
    const onChange = vi.fn();
    const basicOnly = routable('anthropic/mini', ['basic']);
    renderAuto({ candidates: [basicOnly.name, 'anthropic/retired'], onChange, models: [basicOnly] });

    fireEvent.mouseEnter(screen.getByText('1 model removed from workspace list'));
    const card = await screen.findByRole('tooltip');
    expect(card).toHaveTextContent(
      "Can't sync: workspace models aren't enough (add a model that handles Standard, Advanced, and Frontier).",
    );
    const sync = within(card).getByRole('button', { name: 'Sync with workspace' });
    expect(sync).toBeDisabled();
    fireEvent.click(sync);

    expect(onChange).not.toHaveBeenCalled();
    expect(within(card).getByRole('button', { name: 'Review changes' })).toBeEnabled();
  });

  it('opens the model picker from Review changes', async () => {
    renderAuto({ candidates: [...candidateModels, 'anthropic/retired'] });

    fireEvent.mouseEnter(screen.getByText('1 model removed from workspace list'));
    fireEvent.click(within(await screen.findByRole('tooltip')).getByRole('button', { name: 'Review changes' }));

    expect(screen.getByRole('menu')).toBeInTheDocument();
  });

  it('offers no fixes in the warning while the agent cannot be edited', async () => {
    renderAuto({ candidates: [...candidateModels, 'anthropic/retired'], disabled: true });

    fireEvent.mouseEnter(screen.getByText('1 model removed from workspace list'));
    const card = await screen.findByRole('tooltip');

    expect(within(card).queryByRole('button')).not.toBeInTheDocument();
  });
});
