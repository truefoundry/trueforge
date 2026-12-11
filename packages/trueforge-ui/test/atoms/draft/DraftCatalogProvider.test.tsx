// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { DraftCatalogProvider, useDraftCatalog } from '@/atoms/draft/DraftCatalogProvider.js';
import { reconcileDraftSandbox, reconcileDraftSpecPreferences } from '@/atoms/draft/DraftSpecPreferenceBridge.js';
import { ServerProvider } from '@/server/ServerContext.js';
import type { AgentSkill, ConnectorState, ModelSelection } from '@/server/types.js';
import { createMockAgentUIServer } from '../../server/mockServer.js';

function CatalogProbe() {
  const catalog = useDraftCatalog();

  return (
    <div>
      <button type="button" onClick={() => catalog.ensureLoaded()}>
        Load catalog
      </button>
      <button type="button" onClick={() => catalog.refresh()}>
        Refresh catalog
      </button>
      <button type="button" onClick={() => void catalog.refreshConnectors()}>
        Refresh connectors
      </button>
      <output data-testid="models">{catalog.models.map(model => model.name).join(',')}</output>
      <output data-testid="skills">{catalog.skills.map(skill => skill.name).join(',')}</output>
      <output data-testid="connectors">{catalog.connectors.map(connector => connector.name).join(',')}</output>
      <output data-testid="loading">{String(catalog.loading)}</output>
      <output data-testid="models-settled">{String(catalog.modelsSettled)}</output>
      <output data-testid="error">{catalog.error ?? ''}</output>
    </div>
  );
}

function deferred<T>() {
  let resolvePromise: ((value: T) => void) | undefined;
  let rejectPromise: ((reason?: unknown) => void) | undefined;
  const promise = new Promise<T>((resolve, reject) => {
    resolvePromise = resolve;
    rejectPromise = reject;
  });

  return {
    promise,
    resolve(value: T) {
      if (resolvePromise === undefined) {
        throw new Error('Deferred promise was not initialized');
      }
      resolvePromise(value);
    },
    reject(reason: unknown) {
      if (rejectPromise === undefined) {
        throw new Error('Deferred promise was not initialized');
      }
      rejectPromise(reason);
    },
  };
}

describe('DraftCatalogProvider', () => {
  it('does not enable sandbox merely because the capability is available for New Agent', () => {
    const update = reconcileDraftSandbox({
      agentSpec: { model: { type: 'fixed' as const, name: 'model' } },
      sandboxEnabled: true,
      kind: 'agent',
    });

    expect(update).toEqual({});
  });

  it('enables sandbox on New Chat when the capability is available', () => {
    const update = reconcileDraftSandbox({
      agentSpec: { model: { type: 'fixed' as const, name: 'model' } },
      sandboxEnabled: true,
      kind: 'chat',
    });

    expect(update).toEqual({
      config: { sandbox: { enabled: true }, artifacts: { enabled: false } },
    });
  });

  it('disables sandbox on New Chat when the capability becomes unavailable', () => {
    const update = reconcileDraftSandbox({
      agentSpec: { model: { type: 'fixed' as const, name: 'model' }, config: { sandbox: { enabled: true } } },
      sandboxEnabled: false,
      kind: 'chat',
    });

    expect(update).toEqual({
      config: { sandbox: { enabled: false }, artifacts: { enabled: false } },
    });
  });

  it('enables artifacts on New Chat only with a sandbox and artifacts enabled for the tenant', () => {
    const agentSpec = { model: { type: 'fixed' as const, name: 'model' } };

    expect(
      reconcileDraftSandbox({ agentSpec, sandboxEnabled: true, artifactsStatus: 'enabled', kind: 'chat' }),
    ).toEqual({ config: { sandbox: { enabled: true }, artifacts: { enabled: true } } });
    expect(
      reconcileDraftSandbox({ agentSpec, sandboxEnabled: true, artifactsStatus: 'disabled', kind: 'chat' }),
    ).toEqual({ config: { sandbox: { enabled: true }, artifacts: { enabled: false } } });
    expect(
      reconcileDraftSandbox({
        agentSpec: { ...agentSpec, config: { sandbox: { enabled: true }, artifacts: { enabled: true } } },
        sandboxEnabled: false,
        artifactsStatus: 'enabled',
        kind: 'chat',
      }),
    ).toEqual({ config: { sandbox: { enabled: false }, artifacts: { enabled: false } } });
  });

  it('turns artifacts back on when the sandbox returns after a forced off', () => {
    expect(
      reconcileDraftSandbox({
        agentSpec: {
          model: { type: 'fixed' as const, name: 'model' },
          config: { sandbox: { enabled: false }, artifacts: { enabled: false } },
        },
        sandboxEnabled: true,
        artifactsStatus: 'enabled',
        kind: 'chat',
      }),
    ).toEqual({ config: { sandbox: { enabled: true }, artifacts: { enabled: true } } });
  });

  it('keeps artifacts off on New Chat after the user opts out', () => {
    expect(
      reconcileDraftSandbox({
        agentSpec: {
          model: { type: 'fixed' as const, name: 'model' },
          config: { sandbox: { enabled: true }, artifacts: { enabled: false } },
        },
        sandboxEnabled: true,
        artifactsStatus: 'enabled',
        artifactsExplicitOff: true,
        kind: 'chat',
      }),
    ).toEqual({});
    expect(
      reconcileDraftSandbox({
        agentSpec: {
          model: { type: 'fixed' as const, name: 'model' },
          config: { sandbox: { enabled: true }, artifacts: { enabled: true } },
        },
        sandboxEnabled: true,
        artifactsStatus: 'enabled',
        artifactsExplicitOff: true,
        kind: 'chat',
      }),
    ).toEqual({ config: { sandbox: { enabled: true }, artifacts: { enabled: false } } });
  });

  it('keeps an existing chat artifacts choice instead of the New Chat opt-out', () => {
    const model = { type: 'fixed' as const, name: 'model' };
    for (const enabled of [true, false]) {
      expect(
        reconcileDraftSandbox({
          agentSpec: { model, config: { sandbox: { enabled: true }, artifacts: { enabled } } },
          sandboxEnabled: true,
          artifactsStatus: 'enabled',
          artifactsExplicitOff: enabled,
          editsStoredSpec: true,
          kind: 'chat',
        }),
      ).toEqual({});
    }
  });

  it('keeps an existing chat artifacts on through a sandbox outage', () => {
    const model = { type: 'fixed' as const, name: 'model' };
    const outage = reconcileDraftSandbox({
      agentSpec: { model, config: { sandbox: { enabled: true }, artifacts: { enabled: true } } },
      sandboxEnabled: false,
      artifactsStatus: 'enabled',
      editsStoredSpec: true,
      kind: 'chat',
    });
    expect(outage).toEqual({ config: { sandbox: { enabled: false }, artifacts: { enabled: true } } });

    const recovered = reconcileDraftSandbox({
      agentSpec: { model, ...outage },
      sandboxEnabled: true,
      artifactsStatus: 'enabled',
      editsStoredSpec: true,
      kind: 'chat',
    });
    expect(recovered).toEqual({ config: { sandbox: { enabled: true }, artifacts: { enabled: true } } });
  });

  it('does not update New Chat or New Agent when artifacts already match', () => {
    expect(
      reconcileDraftSandbox({
        agentSpec: {
          model: { type: 'fixed' as const, name: 'model' },
          config: { sandbox: { enabled: true }, artifacts: { enabled: true } },
        },
        sandboxEnabled: true,
        artifactsStatus: 'enabled',
        kind: 'chat',
      }),
    ).toEqual({});
    expect(
      reconcileDraftSandbox({
        agentSpec: { model: { type: 'fixed' as const, name: 'model' }, config: { sandbox: { enabled: true } } },
        sandboxEnabled: true,
        artifactsStatus: 'enabled',
        kind: 'agent',
      }),
    ).toEqual({});
  });

  it('does not update an active draft whose sandbox already matches capabilities', () => {
    expect(
      reconcileDraftSandbox({
        agentSpec: { model: { type: 'fixed' as const, name: 'model' }, config: { sandbox: { enabled: true } } },
        sandboxEnabled: true,
        kind: 'agent',
      }),
    ).toEqual({});
    expect(
      reconcileDraftSandbox({
        agentSpec: { model: { type: 'fixed' as const, name: 'model' }, config: { sandbox: { enabled: true } } },
        sandboxEnabled: true,
        kind: 'chat',
      }),
    ).toEqual({});
  });

  it('does not update an active draft while sandbox capabilities are unavailable', () => {
    const agentSpec = { model: { type: 'fixed' as const, name: 'model' }, config: { sandbox: { enabled: true } } };

    expect(reconcileDraftSandbox({ agentSpec, sandboxEnabled: undefined, kind: 'agent' })).toEqual({});
    expect(reconcileDraftSandbox({ agentSpec, sandboxEnabled: null, kind: 'agent' })).toEqual({});
    expect(reconcileDraftSandbox({ agentSpec, sandboxEnabled: undefined, kind: 'chat' })).toEqual({});
    expect(reconcileDraftSandbox({ agentSpec, sandboxEnabled: null, kind: 'chat' })).toEqual({});
  });

  it('prunes unavailable remembered choices and falls back to the live model catalog', () => {
    const update = reconcileDraftSpecPreferences({
      agentSpec: {
        model: { type: 'fixed' as const, name: 'removed/model' },
        skills: [{ name: 'Available skill' }, { name: 'Removed skill' }],
        mcpServers: [{ name: 'Available MCP' }, { name: 'Removed MCP' }],
      },
      models: [
        {
          id: 'live/model',
          name: 'live/model',
          provider: { name: 'Live' },
          properties: { reasoningEfforts: ['none', 'low'] },
        },
      ],
      skills: [{ id: 'available-skill', name: 'Available skill' }],
      connectors: [{ id: 'available-mcp', name: 'Available MCP' }],
      skillsEnabled: true,
      isAutoModelKept: false,
    });

    expect(update).toEqual({
      model: { type: 'fixed' as const, name: 'live/model', params: { reasoningEffort: 'low' } },
      skills: [{ name: 'Available skill' }],
      mcpServers: [{ name: 'Available MCP' }],
    });
  });

  it('keeps a stored chat model that left the catalog', () => {
    const update = reconcileDraftSpecPreferences({
      agentSpec: {
        model: { type: 'fixed' as const, name: 'removed/model', params: { reasoningEffort: 'low' } },
        skills: [{ name: 'Removed skill' }],
      },
      models: [
        {
          id: 'live/model',
          name: 'live/model',
          provider: { name: 'Live' },
          properties: { reasoningEfforts: ['low'] },
        },
      ],
      skills: [],
      connectors: [],
      skillsEnabled: true,
      isAutoModelKept: false,
      replaceMissingModel: false,
    });

    expect(update.model).toBeUndefined();
    expect(update.skills).toEqual([]);
  });

  describe('Auto model', () => {
    const live: ModelSelection = {
      id: 'live/model',
      name: 'live/model',
      provider: { name: 'Live' },
      properties: {},
    };
    const reconcile = (kept: boolean) =>
      reconcileDraftSpecPreferences({
        agentSpec: { model: { type: 'auto', candidateModels: ['a/one', 'a/two', 'a/three', 'a/four'] } },
        models: [live],
        skills: [],
        connectors: [],
        skillsEnabled: true,
        isAutoModelKept: kept,
      });

    it('keeps an Auto draft while Auto can be picked', () => {
      expect(reconcile(true)).toEqual({});
    });

    it('falls back to a catalog model once Auto can no longer be picked', () => {
      expect(reconcile(false)).toEqual({
        model: { type: 'fixed', name: 'live/model' },
      });
    });
  });

  it('prunes MCP mounts missing from the complete connector catalog', () => {
    const update = reconcileDraftSpecPreferences({
      agentSpec: {
        model: { type: 'fixed' as const, name: 'live/model' },
        mcpServers: [{ name: 'Available MCP' }, { name: 'Removed MCP' }],
      },
      models: [{ id: 'live/model', name: 'live/model', provider: { name: 'Live' }, properties: {} }],
      skills: [],
      connectors: [{ id: 'available-mcp', name: 'Available MCP' }],
      skillsEnabled: true,
      isAutoModelKept: false,
    });

    expect(update).toEqual({ mcpServers: [{ name: 'Available MCP' }] });
  });

  it('clears remembered skills when skills are unavailable', () => {
    const update = reconcileDraftSpecPreferences({
      agentSpec: {
        model: { type: 'fixed' as const, name: 'live/model' },
        skills: [{ name: 'Skill' }],
      },
      models: [],
      skills: [{ id: 'skill', name: 'Skill' }],
      connectors: [],
      skillsEnabled: false,
      isAutoModelKept: false,
    });

    expect(update.skills).toEqual([]);
  });

  it('restores the catalog display name for post-turn FQN skill mounts', () => {
    const update = reconcileDraftSpecPreferences({
      agentSpec: {
        model: { type: 'fixed' as const, name: 'live/model' },
        skills: [{ name: 'agent-skill:acme/team/echo:3', preload: false }],
      },
      models: [{ id: 'live/model', name: 'live/model', provider: { name: 'Live' }, properties: {} }],
      skills: [{ id: 'agent-skill:acme/team/echo:3', name: 'echo' }],
      connectors: [],
      skillsEnabled: true,
      isAutoModelKept: false,
    });

    expect(update).toEqual({
      skills: [{ id: 'agent-skill:acme/team/echo:3', name: 'echo', preload: false }],
    });
  });

  it('keeps skill mounts when only the version suffix differs from the catalog', () => {
    const skills = [{ name: 'agent-skill:acme/team/echo:2' }];
    const update = reconcileDraftSpecPreferences({
      agentSpec: {
        model: { type: 'fixed' as const, name: 'live/model' },
        skills,
      },
      models: [{ id: 'live/model', name: 'live/model', provider: { name: 'Live' }, properties: {} }],
      skills: [{ id: 'agent-skill:acme/team/echo:3', name: 'echo' }],
      connectors: [],
      skillsEnabled: true,
      isAutoModelKept: false,
    });

    expect(update).toEqual({});
  });

  it('still prunes skill mounts missing from the catalog', () => {
    const update = reconcileDraftSpecPreferences({
      agentSpec: {
        model: { type: 'fixed' as const, name: 'live/model' },
        skills: [{ name: 'agent-skill:acme/team/echo:3' }, { name: 'agent-skill:acme/team/gone:1' }],
      },
      models: [{ id: 'live/model', name: 'live/model', provider: { name: 'Live' }, properties: {} }],
      skills: [{ id: 'agent-skill:acme/team/echo:3', name: 'echo' }],
      connectors: [],
      skillsEnabled: true,
      isAutoModelKept: false,
    });

    expect(update).toEqual({
      skills: [{ id: 'agent-skill:acme/team/echo:3', name: 'echo' }],
    });
  });

  it('does not re-clear an already empty skills list when skills are unavailable', () => {
    const emptySkills: object[] = [];
    const update = reconcileDraftSpecPreferences({
      agentSpec: {
        model: { type: 'fixed' as const, name: 'live/model' },
        skills: emptySkills,
      },
      models: [],
      skills: [],
      connectors: [],
      skillsEnabled: false,
      isAutoModelKept: false,
    });

    expect(update).toEqual({});
  });

  it('exposes an empty, idle catalog when used without a provider', () => {
    render(<CatalogProbe />);

    expect(screen.getByTestId('models')).toBeEmptyDOMElement();
    expect(screen.getByTestId('skills')).toBeEmptyDOMElement();
    expect(screen.getByTestId('connectors')).toBeEmptyDOMElement();
    expect(screen.getByTestId('loading')).toHaveTextContent('false');
    expect(screen.getByTestId('error')).toBeEmptyDOMElement();
  });

  it('loads all catalog collections and publishes them together', async () => {
    const models = deferred<ModelSelection[]>();
    const skills = deferred<AgentSkill[]>();
    const connectors = deferred<ConnectorState[]>();
    const getModels = vi.fn(() => models.promise);
    const getSkills = vi.fn(() => skills.promise);
    const getMcp = vi.fn(() => connectors.promise);
    const server = createMockAgentUIServer({ getModels, getSkills, getMcp });

    render(
      <ServerProvider server={server}>
        <DraftCatalogProvider>
          <CatalogProbe />
        </DraftCatalogProvider>
      </ServerProvider>,
    );

    expect(screen.getByTestId('loading')).toHaveTextContent('false');
    expect(getModels).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Load catalog' }));

    expect(screen.getByTestId('loading')).toHaveTextContent('true');
    expect(getModels).toHaveBeenCalledTimes(1);
    expect(getSkills).toHaveBeenCalledTimes(1);
    expect(getMcp).toHaveBeenCalledTimes(1);

    await act(async () => {
      models.resolve([
        {
          id: 'gpt-4.1',
          name: 'openai/gpt-4.1',
          provider: { name: 'OpenAI' },
          properties: {},
        },
      ]);
      skills.resolve([{ id: 'skill-1', name: 'Release notes' }]);
      connectors.resolve([{ id: 'mcp-1', name: 'GitHub' }]);
      await Promise.all([models.promise, skills.promise, connectors.promise]);
    });

    await waitFor(() => expect(screen.getByTestId('loading')).toHaveTextContent('false'));
    expect(screen.getByTestId('models')).toHaveTextContent('openai/gpt-4.1');
    expect(screen.getByTestId('skills')).toHaveTextContent('Release notes');
    expect(screen.getByTestId('connectors')).toHaveTextContent('GitHub');
    expect(screen.getByTestId('error')).toBeEmptyDOMElement();
  });

  it('marks models settled once the model list resolves, even while skills and connectors still load', async () => {
    const skills = deferred<AgentSkill[]>();
    const connectors = deferred<ConnectorState[]>();
    const server = createMockAgentUIServer({
      getModels: async () => [{ id: 'gpt-4.1', name: 'openai/gpt-4.1', provider: { name: 'OpenAI' }, properties: {} }],
      getSkills: () => skills.promise,
      getMcp: () => connectors.promise,
    });

    render(
      <ServerProvider server={server}>
        <DraftCatalogProvider>
          <CatalogProbe />
        </DraftCatalogProvider>
      </ServerProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Load catalog' }));

    await waitFor(() => expect(screen.getByTestId('models')).toHaveTextContent('openai/gpt-4.1'));
    expect(screen.getByTestId('loading')).toHaveTextContent('true');
    expect(screen.getByTestId('models-settled')).toHaveTextContent('true');

    await act(async () => {
      skills.resolve([]);
      connectors.resolve([]);
      await Promise.all([skills.promise, connectors.promise]);
    });
    await waitFor(() => expect(screen.getByTestId('loading')).toHaveTextContent('false'));
  });

  it('surfaces catalog failures and leaves loading state', async () => {
    const server = createMockAgentUIServer({
      getModels: async () => {
        throw new Error('Catalog unavailable');
      },
    });

    render(
      <ServerProvider server={server}>
        <DraftCatalogProvider>
          <CatalogProbe />
        </DraftCatalogProvider>
      </ServerProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Load catalog' }));

    await waitFor(() => expect(screen.getByTestId('error')).toHaveTextContent('Catalog unavailable'));
    expect(screen.getByTestId('loading')).toHaveTextContent('false');
    expect(screen.getByTestId('models')).toBeEmptyDOMElement();
  });

  it('keeps successful lists when a sibling catalog call fails', async () => {
    const server = createMockAgentUIServer({
      getModels: async () => [
        {
          id: 'gpt-4.1',
          name: 'openai/gpt-4.1',
          provider: { name: 'OpenAI' },
          properties: {},
        },
      ],
      getSkills: async () => {
        throw new Error('Skills unavailable');
      },
      getMcp: async () => [{ id: 'mcp-1', name: 'GitHub' }],
    });

    render(
      <ServerProvider server={server}>
        <DraftCatalogProvider>
          <CatalogProbe />
        </DraftCatalogProvider>
      </ServerProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Load catalog' }));

    await waitFor(() => expect(screen.getByTestId('loading')).toHaveTextContent('false'));
    expect(screen.getByTestId('models')).toHaveTextContent('openai/gpt-4.1');
    expect(screen.getByTestId('connectors')).toHaveTextContent('GitHub');
    expect(screen.getByTestId('skills')).toBeEmptyDOMElement();
    expect(screen.getByTestId('error')).toHaveTextContent('Skills unavailable');
  });

  it('refreshes connectors without reloading models or skills', async () => {
    const getModels = vi.fn(async (): Promise<ModelSelection[]> => [
      {
        id: 'gpt-4.1',
        name: 'openai/gpt-4.1',
        provider: { name: 'OpenAI' },
        properties: {},
      },
    ]);
    const getSkills = vi.fn(async () => [{ id: 'skill-1', name: 'Release notes' }]);
    const getMcp = vi
      .fn<() => Promise<ConnectorState[]>>()
      .mockResolvedValueOnce([{ id: 'linear', name: 'Linear', authenticated: false }])
      .mockResolvedValueOnce([{ id: 'linear', name: 'Linear', authenticated: true }]);
    const server = createMockAgentUIServer({ getModels, getSkills, getMcp });

    render(
      <ServerProvider server={server}>
        <DraftCatalogProvider>
          <CatalogProbe />
        </DraftCatalogProvider>
      </ServerProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Load catalog' }));
    await waitFor(() => expect(getMcp).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByRole('button', { name: 'Refresh connectors' }));

    await waitFor(() => expect(getMcp).toHaveBeenCalledTimes(2));
    expect(getModels).toHaveBeenCalledTimes(1);
    expect(getSkills).toHaveBeenCalledTimes(1);
  });

  it('reloads every collection when the catalog is refreshed', async () => {
    const getModels = vi.fn(async (): Promise<ModelSelection[]> => []);
    const getSkills = vi.fn(async (): Promise<AgentSkill[]> => []);
    const getMcp = vi.fn(async (): Promise<ConnectorState[]> => []);
    const server = createMockAgentUIServer({ getModels, getSkills, getMcp });

    render(
      <ServerProvider server={server}>
        <DraftCatalogProvider>
          <CatalogProbe />
        </DraftCatalogProvider>
      </ServerProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Load catalog' }));
    await waitFor(() => expect(getModels).toHaveBeenCalledOnce());

    fireEvent.click(screen.getByRole('button', { name: 'Refresh catalog' }));

    await waitFor(() => expect(getModels).toHaveBeenCalledTimes(2));
    expect(getSkills).toHaveBeenCalledTimes(2);
    expect(getMcp).toHaveBeenCalledTimes(2);
  });

  it('uses the nearest server when catalog providers are nested', async () => {
    const outerGetModels = vi.fn(async () => []);
    const innerGetModels = vi.fn(async () => [
      {
        id: 'inner-model',
        name: 'inner/model',
        provider: { name: 'Inner' },
        properties: {},
      },
    ]);
    const outerServer = createMockAgentUIServer({ getModels: outerGetModels });
    const innerServer = createMockAgentUIServer({ getModels: innerGetModels });

    render(
      <ServerProvider server={outerServer}>
        <DraftCatalogProvider>
          <ServerProvider server={innerServer}>
            <DraftCatalogProvider>
              <CatalogProbe />
            </DraftCatalogProvider>
          </ServerProvider>
        </DraftCatalogProvider>
      </ServerProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Load catalog' }));

    await waitFor(() => expect(screen.getByTestId('models')).toHaveTextContent('inner/model'));
    expect(innerGetModels).toHaveBeenCalledOnce();
    expect(outerGetModels).not.toHaveBeenCalled();
  });
});
