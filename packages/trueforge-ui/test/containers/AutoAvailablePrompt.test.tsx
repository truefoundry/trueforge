// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';

import { AutoAvailablePrompt } from '@/containers/AutoAvailablePrompt.js';
import { ServerProvider } from '@/server/ServerContext.js';
import { ShellModeProvider, useShellMode } from '@/server/ShellModeContext.js';
import type { AgentBuilderCapabilitiesResponse } from '@/server/types.js';
import { SlotsProvider } from '@/theme/SlotsProvider.js';
import { createMockAgentUIServer, createMockCatalog, tenantSessionSharing } from '../server/mockServer.js';
import { allSettingsSections } from '../server/settingsCapabilityFixture.js';

type Auto = AgentBuilderCapabilitiesResponse['data']['autoModelRouting'];

function renderPrompt({ auto, settingsEnabled = true }: { auto: Auto; settingsEnabled?: boolean }) {
  const server = createMockAgentUIServer({
    catalog: createMockCatalog(),
    getCapabilities: async () => ({
      data: {
        sandbox: { enabled: true, environments: { enabled: true } },
        skill: { enabled: true },
        autoModelRouting: auto,
        sessionSharing: tenantSessionSharing,
        settings: {
          ...allSettingsSections(false),
          // Settings chrome only opens for a catalog section; Auto settings sit inside the Models tab.
          modelProviders: { enabled: settingsEnabled, manageProviders: settingsEnabled },
          autoModelRouting: { enabled: settingsEnabled, manageProviders: settingsEnabled },
        },
      },
    }),
  });
  return render(
    <ServerProvider server={server}>
      <ShellModeProvider>
        <ShellProbe />
        <SlotsProvider>
          <AutoAvailablePrompt />
        </SlotsProvider>
      </ShellModeProvider>
    </ServerProvider>,
  );
}

function ShellProbe() {
  const shell = useShellMode();
  return <span>{shell.settingsOpen ? `settings-open:${shell.settingsSection}` : 'settings-closed'}</span>;
}

const settle = () => new Promise(resolve => setTimeout(resolve, 20));

describe('AutoAvailablePrompt', () => {
  beforeEach(() => window.localStorage.clear());

  it('prompts admins when Auto is disabled', async () => {
    renderPrompt({ auto: { status: 'disabled' } });
    expect(await screen.findByText('Auto model routing is available')).toBeInTheDocument();
  });

  it('stays hidden when the caller has no settings access', async () => {
    renderPrompt({ auto: { status: 'disabled' }, settingsEnabled: false });
    await settle();
    expect(screen.queryByText('Auto model routing is available')).not.toBeInTheDocument();
  });

  it.each<Auto>([{ status: 'enabled' }, { status: 'not_configured' }])(
    'stays hidden when Auto is $status',
    async auto => {
      renderPrompt({ auto });
      await settle();
      expect(screen.queryByText('Auto model routing is available')).not.toBeInTheDocument();
    },
  );

  it('opens Models settings and stays dismissed afterwards', async () => {
    const first = renderPrompt({ auto: { status: 'disabled' } });
    fireEvent.click(await screen.findByRole('button', { name: 'Set up Auto' }));
    expect(screen.getByText('settings-open:models')).toBeInTheDocument();
    expect(screen.queryByText('Auto model routing is available')).not.toBeInTheDocument();
    first.unmount();

    renderPrompt({ auto: { status: 'disabled' } });
    await settle();
    expect(screen.queryByText('Auto model routing is available')).not.toBeInTheDocument();
  });

  it('remembers a dismissal', async () => {
    renderPrompt({ auto: { status: 'disabled' } });
    fireEvent.click(await screen.findByRole('button', { name: 'Maybe later' }));
    expect(screen.queryByText('Auto model routing is available')).not.toBeInTheDocument();
    expect(window.localStorage.getItem('aui-auto-available-prompt-dismissed')).toBe('1');
  });
});
