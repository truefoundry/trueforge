// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import { AnalyticsProvider } from '@/analytics/AnalyticsProvider.js';
import { AnalyticsEvents } from '@/analytics/events.js';
import { ScheduleFormDrawer } from '@/atoms/schedules/ScheduleFormDrawer.js';
import { ToasterProvider } from '@/containers/ToasterContainer.js';
import { ServerProvider } from '@/server/ServerContext.js';
import { ShellModeProvider, useShellMode } from '@/server/ShellModeContext.js';
import type {
  AgentUIServer,
  ConnectorBase,
  ListPermissionsResponse,
  PermissionsServer,
  Schedule,
  ScheduleServer,
} from '@/server/types.js';
import { SlotsProvider } from '@/theme/SlotsProvider.js';
import { createMockAgentUIServer, createMockCatalog } from '../../server/mockServer.js';

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute('open');
    this.dispatchEvent(new Event('close'));
  };
});

const slackMcp = {
  id: 'Slack 1234',
  name: 'Slack 1234',
  authenticated: false as boolean,
};

const slackCatalogConnector: ConnectorBase = {
  id: 'Slack 1234',
  name: 'Slack 1234',
  description: '',
  url: 'https://example.com',
  auth: { type: 'dcr' },
  requiresAuth: true,
  authenticated: false,
};

function pausedSchedule(overrides: Partial<Schedule> = {}): Schedule {
  return {
    id: 'new',
    name: 'digest',
    agentId: 'demo-agent',
    agentName: 'demo-agent',
    task: 'summarize',
    cron: '0 9 * * *',
    timezone: 'America/New_York',
    status: 'paused',
    lastRunAt: null,
    ...overrides,
  };
}

function mockScheduleServer(overrides: Partial<ScheduleServer> = {}): ScheduleServer {
  return {
    listSchedules: vi.fn(async () => ({ data: [] })),
    getSchedule: vi.fn(),
    createSchedule: vi.fn(async () => pausedSchedule()),
    updateSchedule: vi.fn(async req =>
      pausedSchedule({ ...req, agentId: 'demo-agent', agentName: 'demo-agent', lastRunAt: null }),
    ),
    deleteSchedule: vi.fn(),
    listScheduleRuns: vi.fn(async () => []),
    createScheduleRun: vi.fn(async () => ({
      id: 'run-1',
      scheduleId: 'new',
      name: 'manual-test',
      scheduledFor: '2024-06-01T12:00:00.000Z',
      status: 'triggered' as const,
      triggeredAt: '2024-06-01T12:00:01.000Z',
      triggeredBy: 'alice',
    })),
    ...overrides,
  };
}

function AgentBuilderProbe() {
  const { mode } = useShellMode();
  return mode.status === 'active' && mode.isCreateAgent ? <span>Agent builder open</span> : null;
}

function renderDrawer({
  server,
  scheduleServer,
  permissions,
  withShell = false,
  track,
  ...props
}: Partial<ComponentProps<typeof ScheduleFormDrawer>> & {
  server?: AgentUIServer;
  scheduleServer?: ScheduleServer;
  permissions?: PermissionsServer;
  withShell?: boolean;
  track?: (eventName: string, data?: Record<string, string | number | boolean | undefined>) => void;
}) {
  const agentServer =
    server ??
    createMockAgentUIServer({
      searchAgents: vi.fn(async () => ({
        data: [
          {
            name: 'demo-agent',
            agentId: 'demo-agent',
            agentSpec: {
              model: { type: 'fixed' as const, name: 'openai/gpt-4.1' },
              mcpServers: [{ name: 'Slack 1234' }],
            },
          },
        ],
      })),
      getMcp: vi.fn(async () => [slackMcp]),
      catalog: createMockCatalog({
        connectorCatalog: {
          getConnectorCatalog: async () => [],
          listConnectors: async () => [slackCatalogConnector],
          getConnector: async () => slackCatalogConnector,
          getToolsByConnectorId: async () => [],
          createConnector: vi.fn(),
          updateConnector: vi.fn(),
          authenticateConnector: vi.fn(async () => ({ status: 'AUTHENTICATED' })),
          disconnectConnector: vi.fn(),
        },
      }),
    });
  const schedules = scheduleServer ?? mockScheduleServer();
  const drawer = <ScheduleFormDrawer open mode="create" onOpenChange={() => undefined} {...props} />;
  const tree = (
    <SlotsProvider>
      <ToasterProvider>
        <ServerProvider server={{ ...agentServer, schedules, ...(permissions == null ? {} : { permissions }) }}>
          {withShell ? (
            <ShellModeProvider>
              {drawer}
              <AgentBuilderProbe />
            </ShellModeProvider>
          ) : (
            drawer
          )}
        </ServerProvider>
      </ToasterProvider>
    </SlotsProvider>
  );
  return {
    schedules,
    ...render(track != null ? <AnalyticsProvider track={track}>{tree}</AnalyticsProvider> : tree),
  };
}

async function saveCreateForm() {
  fireEvent.change(await screen.findByLabelText('Name'), { target: { value: 'digest' } });
  fireEvent.change(screen.getByLabelText('Task'), { target: { value: 'summarize' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
}

describe('ScheduleFormDrawer', () => {
  it('shows agent picker on create', async () => {
    renderDrawer({});
    const picker = await screen.findByLabelText('Agent');
    expect(picker).toBeInTheDocument();

    fireEvent.focus(picker);
    await waitFor(() => {
      expect(screen.getByRole('option', { name: 'demo-agent' })).toBeInTheDocument();
    });
  });

  it('filters agents when typing in the agent picker', async () => {
    const searchAgents = vi.fn(async ({ query }: { query?: string } = {}) => {
      const agents = [
        {
          name: 'demo-agent',
          agentId: 'demo-agent',
          agentSpec: {
            model: { type: 'fixed' as const, name: 'openai/gpt-4.1' },
            mcpServers: [{ name: 'Slack 1234' }],
          },
        },
        { name: 'other-agent', agentId: 'other-agent' },
      ];
      if (query == null || query === '') return { data: agents };
      return { data: agents.filter(agent => agent.name.toLowerCase().includes(query.toLowerCase())) };
    });
    renderDrawer({ server: createMockAgentUIServer({ searchAgents }) });

    const picker = await screen.findByLabelText('Agent');
    fireEvent.focus(picker);
    await waitFor(() => expect(screen.getByRole('option', { name: 'demo-agent' })).toBeInTheDocument());

    fireEvent.change(picker, { target: { value: 'other' } });
    await waitFor(() => {
      expect(searchAgents).toHaveBeenCalledWith(expect.objectContaining({ query: 'other' }));
      expect(screen.getByRole('option', { name: 'other-agent' })).toBeInTheDocument();
      expect(screen.queryByRole('option', { name: 'demo-agent' })).not.toBeInTheDocument();
    });
  });

  it('offers to build an agent when none have been created', async () => {
    const onOpenChange = vi.fn();
    renderDrawer({
      server: createMockAgentUIServer({ searchAgents: vi.fn(async () => ({ data: [] })) }),
      onOpenChange,
      withShell: true,
    });

    fireEvent.focus(await screen.findByLabelText('Agent'));

    expect(await screen.findByText('No Agents created yet')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Build Agent' }));

    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(screen.getByText('Agent builder open')).toBeInTheDocument();
  });

  it('disables agent picker on edit', async () => {
    renderDrawer({ mode: 'edit', schedule: pausedSchedule({ status: 'active' }) });
    expect(await screen.findByLabelText('Agent')).toBeDisabled();
  });

  it('groups standard recurrence controls with a schedule summary', async () => {
    renderDrawer({});

    const recurrence = within(await screen.findByRole('group', { name: 'Frequency' }));
    expect(recurrence.getByRole('button', { name: 'Hourly' })).toBeInTheDocument();
    expect(recurrence.getByRole('button', { name: 'Daily' })).toBeInTheDocument();
    expect(recurrence.getByRole('button', { name: 'Weekly' })).toBeInTheDocument();
    expect(recurrence.getByLabelText('Timezone')).toBeInTheDocument();
    expect(recurrence.getByRole('button', { name: 'Custom' })).toBeInTheDocument();
    expect(recurrence.queryByLabelText('Cron expression')).not.toBeInTheDocument();
    expect(recurrence.getByText('Schedule')).toBeInTheDocument();
    expect(recurrence.getByText(/^Daily 9:00 AM/)).toBeInTheDocument();

    fireEvent.click(recurrence.getByRole('button', { name: 'Weekly' }));
    expect(
      recurrence.getByText('Days').compareDocumentPosition(recurrence.getByText('Hour')) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('edits an existing custom cron and rejects malformed expressions', async () => {
    renderDrawer({
      mode: 'edit',
      schedule: pausedSchedule({ cron: '0 9 1 * *' }),
    });

    const input = await screen.findByLabelText('Cron expression');
    expect(input).toHaveValue('0 9 1 * *');

    fireEvent.change(input, { target: { value: '0 */4 *' } });
    expect(screen.getByText('Enter exactly 5 space-separated fields.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();

    fireEvent.change(input, { target: { value: '0 */4 * * *' } });
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
  });

  it('seeds the custom cron from the current recurrence', async () => {
    renderDrawer({});

    fireEvent.click(await screen.findByRole('button', { name: 'Custom' }));
    expect(screen.getByLabelText('Cron expression')).toHaveValue('0 9 * * *');
  });

  it('blocks create when the selected agent lacks USE', async () => {
    const createSchedule = vi.fn(async () => pausedSchedule());
    renderDrawer({
      scheduleServer: mockScheduleServer({ createSchedule }),
      permissions: {
        listPermissions: vi.fn(async (): Promise<ListPermissionsResponse> => ({
          data: { type: 'agent', permissions: { 'demo-agent': [] } },
        })),
      },
      initialAgentId: 'demo-agent',
    });

    fireEvent.change(await screen.findByLabelText('Name'), { target: { value: 'digest' } });
    fireEvent.change(screen.getByLabelText('Task'), { target: { value: 'summarize' } });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled());
    const form = screen.getByLabelText('Name').closest('form');
    if (form == null) throw new Error('Expected schedule form');
    fireEvent.submit(form);

    expect(createSchedule).not.toHaveBeenCalled();
  });

  it('creates a paused schedule, stays open on the test screen, and toasts', async () => {
    const createSchedule = vi.fn(async () => pausedSchedule());
    const onOpenChange = vi.fn();
    renderDrawer({
      scheduleServer: mockScheduleServer({ createSchedule }),
      onOpenChange,
      initialAgentId: 'demo-agent',
    });

    await saveCreateForm();

    await waitFor(() => {
      expect(createSchedule).toHaveBeenCalledWith(
        expect.objectContaining({
          agentId: 'demo-agent',
          name: 'digest',
          task: 'summarize',
          status: 'paused',
        }),
      );
    });
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(await screen.findByRole('heading', { name: 'Test Schedule' })).toBeInTheDocument();
    expect(screen.getByText('Schedule saved as paused')).toBeInTheDocument();
    expect(screen.getByText('Slack 1234')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Run Test' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Activate Schedule' })).toBeInTheDocument();
  });

  it('starts a test run from the test screen', async () => {
    const createScheduleRun = vi.fn(async () => ({
      id: 'run-1',
      scheduleId: 'new',
      name: 'manual-test',
      scheduledFor: '2024-06-01T12:00:00.000Z',
      status: 'triggered' as const,
      triggeredAt: '2024-06-01T12:00:01.000Z',
      triggeredBy: 'alice',
    }));
    renderDrawer({
      scheduleServer: mockScheduleServer({ createScheduleRun }),
      initialAgentId: 'demo-agent',
    });

    await saveCreateForm();
    fireEvent.click(await screen.findByRole('button', { name: 'Run Test' }));

    await waitFor(() => {
      expect(createScheduleRun).toHaveBeenCalledWith({ scheduleId: 'new' });
    });
    // The banner lands a render after the call resolves.
    expect(await screen.findByText('Test run started')).toBeInTheDocument();
    expect(screen.getByText('Manual test')).toBeInTheDocument();
  });

  it('edits a created schedule without creating a duplicate', async () => {
    const createSchedule = vi.fn(async () => pausedSchedule());
    const updateSchedule = vi.fn(async req =>
      pausedSchedule({
        id: req.id,
        name: req.name,
        task: req.task,
        cron: req.cron,
        timezone: req.timezone,
        status: req.status,
      }),
    );
    const track = vi.fn();
    renderDrawer({
      scheduleServer: mockScheduleServer({ createSchedule, updateSchedule }),
      initialAgentId: 'demo-agent',
      track,
    });

    await saveCreateForm();
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Configuration' }));
    fireEvent.change(await screen.findByLabelText('Name'), { target: { value: 'digest-v2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(updateSchedule).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'new',
          name: 'digest-v2',
          status: 'paused',
        }),
      );
    });
    expect(createSchedule).toHaveBeenCalledTimes(1);
    expect(track).toHaveBeenCalledWith(
      AnalyticsEvents.Schedule.EDITED,
      expect.objectContaining({ schedule_id: 'new', agent_id: 'demo-agent' }),
    );
    expect(await screen.findByRole('heading', { name: 'Test Schedule' })).toBeInTheDocument();
    expect(screen.getByText('digest-v2')).toBeInTheDocument();
  });

  it('connects an MCP and refreshes its status', async () => {
    const authenticateConnector = vi.fn(async () => ({ status: 'AUTHENTICATED' }));
    let authenticated = false;
    const getMcp = vi.fn(async () => [{ ...slackMcp, authenticated }]);
    renderDrawer({
      server: createMockAgentUIServer({
        searchAgents: vi.fn(async () => ({
          data: [
            {
              name: 'demo-agent',
              agentId: 'demo-agent',
              agentSpec: {
                model: { type: 'fixed' as const, name: 'openai/gpt-4.1' },
                mcpServers: [{ name: 'Slack 1234' }],
              },
            },
          ],
        })),
        getMcp,
        catalog: createMockCatalog({
          connectorCatalog: {
            getConnectorCatalog: async () => [],
            listConnectors: async () => [{ ...slackCatalogConnector, authenticated }],
            getConnector: async () => ({ ...slackCatalogConnector, authenticated }),
            getToolsByConnectorId: async () => [],
            createConnector: vi.fn(),
            updateConnector: vi.fn(),
            authenticateConnector,
            disconnectConnector: vi.fn(),
          },
        }),
      }),
      initialAgentId: 'demo-agent',
    });

    await saveCreateForm();
    const connect = await screen.findByRole('button', { name: 'Connect Slack 1234' });
    authenticated = true;
    fireEvent.click(connect);

    await waitFor(() => {
      expect(authenticateConnector).toHaveBeenCalled();
      expect(screen.getByText('Connected')).toBeInTheDocument();
    });
  });

  it('activates the schedule and closes the drawer', async () => {
    const updateSchedule = vi.fn(async req =>
      pausedSchedule({ ...req, status: 'active', lastRunAt: null, agentId: 'demo-agent', agentName: 'demo-agent' }),
    );
    const onOpenChange = vi.fn();
    const onSaved = vi.fn();
    renderDrawer({
      scheduleServer: mockScheduleServer({ updateSchedule }),
      onOpenChange,
      onSaved,
      initialAgentId: 'demo-agent',
    });

    await saveCreateForm();
    fireEvent.click(await screen.findByRole('button', { name: 'Activate Schedule' }));

    await waitFor(() => {
      expect(updateSchedule).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'new',
          status: 'active',
        }),
      );
    });
    expect(onSaved).toHaveBeenCalled();
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('closes after an external edit save', async () => {
    const updateSchedule = vi.fn(async req =>
      pausedSchedule({
        id: req.id,
        name: req.name,
        task: req.task,
        cron: req.cron,
        timezone: req.timezone,
        status: req.status,
      }),
    );
    const onOpenChange = vi.fn();
    renderDrawer({
      mode: 'edit',
      schedule: pausedSchedule({ status: 'active' }),
      scheduleServer: mockScheduleServer({ updateSchedule }),
      onOpenChange,
    });

    fireEvent.change(await screen.findByLabelText('Name'), { target: { value: 'renamed' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(updateSchedule).toHaveBeenCalledWith(expect.objectContaining({ name: 'renamed', status: 'active' }));
    });
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(screen.queryByRole('heading', { name: 'Test Schedule' })).not.toBeInTheDocument();
  });

  it('edits the task in full screen and saves the new text', async () => {
    const updateSchedule = vi.fn(async req =>
      pausedSchedule({ id: req.id, name: req.name, task: req.task, cron: req.cron, status: req.status }),
    );
    const onOpenChange = vi.fn();
    const track = vi.fn();
    renderDrawer({
      mode: 'edit',
      schedule: pausedSchedule({ status: 'active', task: 'summarize' }),
      scheduleServer: mockScheduleServer({ updateSchedule }),
      onOpenChange,
      track,
    });

    expect(screen.queryByLabelText('Task (full screen)')).not.toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'Edit task full screen' }));

    const fullScreenTask = await screen.findByLabelText('Task (full screen)');
    expect(fullScreenTask).toHaveValue('summarize');
    expect(track).toHaveBeenCalledWith(AnalyticsEvents.Schedule.TASK_FULL_SCREEN_OPENED, { agent_id: 'demo-agent' });

    fireEvent.change(fullScreenTask, { target: { value: 'summarize\nand post the digest' } });
    expect(screen.getByLabelText('Task')).toHaveValue('summarize\nand post the digest');

    fireEvent.click(screen.getByRole('button', { name: 'Exit full screen' }));
    await waitFor(() => {
      expect(screen.queryByLabelText('Task (full screen)')).not.toBeInTheDocument();
    });
    expect(onOpenChange).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(updateSchedule).toHaveBeenCalledWith(expect.objectContaining({ task: 'summarize\nand post the digest' }));
    });
  });

  it('prefills create from an agent id that differs from the name', async () => {
    const searchAgents = vi.fn(async (_opts: { query?: string; limit?: number; pageToken?: string } = {}) => ({
      data: [
        {
          name: 'Demo Bot',
          agentId: 'agt_demo',
          agentSpec: {
            model: { type: 'fixed' as const, name: 'openai/gpt-4.1' },
            mcpServers: [{ name: 'Slack 1234' }],
          },
        },
      ],
    }));
    renderDrawer({
      server: createMockAgentUIServer({
        searchAgents,
        getMcp: vi.fn(async () => [slackMcp]),
        catalog: createMockCatalog({
          connectorCatalog: {
            getConnectorCatalog: async () => [],
            listConnectors: async () => [slackCatalogConnector],
            getConnector: async () => slackCatalogConnector,
            getToolsByConnectorId: async () => [],
            createConnector: vi.fn(),
            updateConnector: vi.fn(),
            authenticateConnector: vi.fn(async () => ({ status: 'AUTHENTICATED' })),
            disconnectConnector: vi.fn(),
          },
        }),
      }),
      initialAgentId: 'agt_demo',
    });

    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: 'Agent' })).toHaveValue('Demo Bot');
    });
    expect(searchAgents).toHaveBeenCalledWith(expect.objectContaining({ limit: expect.any(Number) }));
    expect(searchAgents.mock.calls.some(call => call[0]?.query != null)).toBe(false);
  });

  it('does not let a slow prefill overwrite a later agent pick', async () => {
    let resolvePrefill: (value: unknown) => void = () => undefined;
    const prefillPromise = new Promise(resolve => {
      resolvePrefill = resolve;
    });
    const searchAgents = vi.fn(async ({ query }: { query?: string } = {}) => {
      if (query == null || query === '') {
        await prefillPromise;
        return {
          data: [
            {
              name: 'Prefill Bot',
              agentId: 'agt_prefill',
              agentSpec: { model: { type: 'fixed' as const, name: 'openai/gpt-4.1' }, mcpServers: [] },
            },
          ],
        };
      }
      return {
        data: [
          {
            name: 'Picked Bot',
            agentId: 'agt_picked',
            agentSpec: { model: { type: 'fixed' as const, name: 'openai/gpt-4.1' }, mcpServers: [] },
          },
        ],
      };
    });

    renderDrawer({
      server: createMockAgentUIServer({ searchAgents }),
      initialAgentId: 'agt_prefill',
    });

    const picker = await screen.findByRole('combobox', { name: 'Agent' });
    fireEvent.focus(picker);
    fireEvent.change(picker, { target: { value: 'Picked' } });
    await waitFor(() => expect(screen.getByRole('option', { name: 'Picked Bot' })).toBeInTheDocument());
    fireEvent.click(screen.getByRole('option', { name: 'Picked Bot' }));
    expect(picker).toHaveValue('Picked Bot');

    resolvePrefill(undefined);
    await waitFor(() => expect(searchAgents).toHaveBeenCalled());
    expect(picker).toHaveValue('Picked Bot');
  });
});
