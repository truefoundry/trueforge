// @vitest-environment jsdom
import { render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { ArtifactShareBoot } from '@/routing/ArtifactShareBoot.js';
import { ServerProvider } from '@/server/ServerContext.js';
import { ShellModeProvider, useShellMode } from '@/server/ShellModeContext.js';
import type { AgentBuilderCapabilitiesResponse } from '@/server/types.js';
import {
  createMockAgentUIServer,
  createMockArtifactServer,
  createMockCatalog,
  tenantSessionSharing,
} from '../server/mockServer.js';

afterEach(() => {
  window.history.replaceState(null, '', '/');
});

const capabilities = (status: 'enabled' | 'disabled'): AgentBuilderCapabilitiesResponse['data'] => ({
  sandbox: { enabled: true },
  skill: { enabled: true },
  autoModelRouting: { status: 'disabled' },
  sessionSharing: tenantSessionSharing,
  artifacts: { status },
});

function Probe() {
  const shell = useShellMode();
  return (
    <div>
      <span>{shell.artifactsOpen ? 'artifacts-open' : 'artifacts-closed'}</span>
      <span>{shell.sharedArtifactRef ?? 'no-shared-artifact'}</span>
    </div>
  );
}

function renderBoot(status: 'enabled' | 'disabled' = 'enabled') {
  const server = createMockAgentUIServer({
    catalog: createMockCatalog(),
    artifacts: createMockArtifactServer(),
  });
  return render(
    <ServerProvider server={server} capabilities={capabilities(status)}>
      <ShellModeProvider agentConfig={{ mode: 'AgentLibraryWithComposer' }}>
        <ArtifactShareBoot />
        <Probe />
      </ShellModeProvider>
    </ServerProvider>,
  );
}

describe('ArtifactShareBoot', () => {
  it('opens the shared artifact preview from ?sharedArtifact= and clears the query', () => {
    window.history.replaceState(null, '', '/?theme=dark&sharedArtifact=q4-brief--a1');
    const { getByText } = renderBoot();
    expect(getByText('artifacts-open')).toBeInTheDocument();
    expect(getByText('q4-brief--a1')).toBeInTheDocument();
    expect(window.location.search).toBe('?theme=dark');
  });

  it('stays closed without the share query', () => {
    const { getByText } = renderBoot();
    expect(getByText('artifacts-closed')).toBeInTheDocument();
    expect(getByText('no-shared-artifact')).toBeInTheDocument();
  });

  it('keeps the query and stays closed while artifacts are disabled', () => {
    window.history.replaceState(null, '', '/?sharedArtifact=q4-brief--a1');
    const { getByText } = renderBoot('disabled');
    expect(getByText('artifacts-closed')).toBeInTheDocument();
    expect(window.location.search).toBe('?sharedArtifact=q4-brief--a1');
  });
});
