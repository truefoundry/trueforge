// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { OnboardingGate } from '@/containers/Onboarding/OnboardingGate.js';
import { ServerProvider } from '@/server/ServerContext.js';
import { ShellModeProvider, useShellMode } from '@/server/ShellModeContext.js';
import type { AgentUIServer } from '@/server/types.js';
import { SlotsProvider } from '@/theme/SlotsProvider.js';

import {
  autoNotConfigured,
  createMockAgentUIServer,
  createMockCatalog,
  tenantSessionSharing,
} from '../../server/mockServer.js';
import { allSettingsSections } from '../../server/settingsCapabilityFixture.js';

const reachableModel = {
  id: 'gpt-4.1',
  name: 'openai/gpt-4.1',
  provider: { name: 'OpenAI' },
  properties: {},
};

function renderGate({
  getModels,
  manageProviders = true,
}: {
  getModels: AgentUIServer['getModels'];
  manageProviders?: boolean;
}) {
  const server = createMockAgentUIServer({
    catalog: createMockCatalog(),
    getModels,
    getCapabilities: async () => ({
      data: {
        sandbox: { enabled: true, environments: { enabled: true } },
        skill: { enabled: true },
        autoModelRouting: autoNotConfigured,
        sessionSharing: tenantSessionSharing,
        settings: { ...allSettingsSections(true), modelProviders: { enabled: true, manageProviders } },
      },
    }),
  });
  return render(
    <ServerProvider server={server}>
      <ShellModeProvider>
        <ShellProbe />
        <SlotsProvider
          overrides={{
            Onboarding: ({ onComplete }) => (
              <button type="button" onClick={onComplete}>
                onboarding
              </button>
            ),
          }}
        >
          <OnboardingGate />
        </SlotsProvider>
      </ShellModeProvider>
    </ServerProvider>,
  );
}

/** Exposes Settings state and a way to open it, so tests can check what onboarding leaves behind. */
function ShellProbe() {
  const shell = useShellMode();
  return (
    <>
      <span>{shell.settingsOpen ? 'settings-open' : 'settings-closed'}</span>
      <button type="button" onClick={() => shell.setSettingsOpen(true, 'models')}>
        open settings
      </button>
    </>
  );
}

const settle = () => new Promise(resolve => setTimeout(resolve, 20));

describe('OnboardingGate', () => {
  it('opens onboarding when no model is reachable', async () => {
    renderGate({ getModels: async () => [] });
    expect(await screen.findByRole('button', { name: 'onboarding' })).toBeInTheDocument();
  });

  it('closes once onboarding completes', async () => {
    renderGate({ getModels: async () => [] });
    fireEvent.click(await screen.findByRole('button', { name: 'onboarding' }));
    expect(screen.queryByRole('button', { name: 'onboarding' })).not.toBeInTheDocument();
  });

  it('closes Settings when onboarding completes over a Settings page', async () => {
    renderGate({ getModels: async () => [] });
    const onboarding = await screen.findByRole('button', { name: 'onboarding' });
    await waitFor(() => {
      fireEvent.click(screen.getByRole('button', { name: 'open settings' }));
      expect(screen.getByText('settings-open')).toBeInTheDocument();
    });

    fireEvent.click(onboarding);
    expect(screen.getByText('settings-closed')).toBeInTheDocument();
  });

  it('stays closed when models are reachable, even with no saved provider', async () => {
    const getModels = vi.fn(async () => [reachableModel]);
    renderGate({ getModels });
    await waitFor(() => expect(getModels).toHaveBeenCalled());
    await settle();
    expect(screen.queryByRole('button', { name: 'onboarding' })).not.toBeInTheDocument();
  });

  it('never opens for callers who cannot manage providers', async () => {
    const getModels = vi.fn(async () => []);
    renderGate({ getModels, manageProviders: false });
    await settle();
    expect(getModels).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'onboarding' })).not.toBeInTheDocument();
  });

  it('does not block the app when the model lookup fails', async () => {
    const getModels = vi.fn(() => Promise.reject(new Error('boom')));
    renderGate({ getModels });
    await waitFor(() => expect(getModels).toHaveBeenCalled());
    await settle();
    expect(screen.queryByRole('button', { name: 'onboarding' })).not.toBeInTheDocument();
  });
});
