// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { DraftEnvironmentPanel } from '@/atoms/draft/DraftEnvironmentPanel.js';
import { ServerProvider } from '@/server/ServerContext.js';
import type { AgentSpec } from '@/server/types.js';
import { createMockAgentUIServer, createMockSandboxEnvironmentServer } from '../../server/mockServer.js';

const agentSpec: AgentSpec = { model: { type: 'fixed', name: 'm' } };

vi.mock('@truefoundry/trueforge-assistant-ui-runtime', () => ({
  useTrueForgeAgentSpec: () => ({ agentSpec, draftSessionId: undefined }),
  useTrueForgeUpdateAgentSpec: () => vi.fn(),
}));

describe('DraftEnvironmentPanel', () => {
  it('reads the environment list again every time the panel opens', async () => {
    const listEnvironments = vi.fn(async () => ({ data: [] }));
    const server = createMockAgentUIServer({
      sandboxEnvironments: createMockSandboxEnvironmentServer({ listEnvironments }),
    });
    const panel = (show: boolean) => (
      <ServerProvider server={server}>
        {show ? <DraftEnvironmentPanel onClose={() => undefined} /> : null}
      </ServerProvider>
    );

    const { rerender } = render(panel(true));
    await screen.findByText(/environment/i);
    expect(listEnvironments).toHaveBeenCalledTimes(1);

    rerender(panel(false));
    rerender(panel(true));

    await vi.waitFor(() => expect(listEnvironments).toHaveBeenCalledTimes(2));
  });
});
