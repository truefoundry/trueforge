import { describe, expect, it } from 'vitest';

import { resolveRoutesConfig } from '@/routing/paths.js';
import {
  isArtifactsChromeEnabled,
  isChannelsChromeEnabled,
  isEnvironmentsChromeEnabled,
  isMetricsChromeEnabled,
  isSchedulesChromeEnabled,
  isSessionsChromeEnabled,
  isSettingsChromeEnabled,
  toEffectiveRoutes,
} from '@/server/serverChrome.js';
import type { SettingsCapability } from '@/server/types.js';
import {
  createMockAgentMetricsServer,
  createMockAgentSessionsServer,
  createMockArtifactServer,
  createMockCatalog,
  createMockChannelServer,
  createMockSandboxEnvironmentServer,
  createMockScheduleServer,
} from './mockServer.js';
import { allSettingsSections } from './settingsCapabilityFixture.js';

describe('serverChrome', () => {
  const catalog = createMockCatalog();
  const sessions = createMockAgentSessionsServer();
  const schedules = createMockScheduleServer();
  const sandboxEnvironments = createMockSandboxEnvironmentServer();
  const artifacts = createMockArtifactServer();
  const metrics = createMockAgentMetricsServer();
  const routes = resolveRoutesConfig();

  it('isSettingsChromeEnabled requires a catalog and one open section', () => {
    expect(isSettingsChromeEnabled({ catalog: null, capabilities: null })).toBe(false);
    expect(
      isSettingsChromeEnabled({
        catalog,
        capabilities: { settings: allSettingsSections(true) },
      }),
    ).toBe(true);
    expect(
      isSettingsChromeEnabled({
        catalog,
        capabilities: { settings: allSettingsSections(false) },
      }),
    ).toBe(false);
  });

  it('isSettingsChromeEnabled keeps chrome when only Auto model routing is open', () => {
    expect(
      isSettingsChromeEnabled({
        catalog,
        capabilities: {
          settings: { ...allSettingsSections(false), autoModelRouting: { enabled: true, manageProviders: true } },
        },
      }),
    ).toBe(true);
  });

  it('isSettingsChromeEnabled keeps chrome when only Environments is enabled', () => {
    expect(
      isSettingsChromeEnabled({
        catalog,
        capabilities: {
          settings: allSettingsSections(false),
          sandbox: { environments: { enabled: true } },
        },
        sandboxEnvironments,
      }),
    ).toBe(true);
  });

  it('isSettingsChromeEnabled waits while capabilities are still loading', () => {
    expect(isSettingsChromeEnabled({ catalog, capabilities: null })).toBe(false);
    expect(isSettingsChromeEnabled({ catalog, capabilities: undefined })).toBe(false);
  });

  it('isSettingsChromeEnabled keeps chrome for sections the host never reported', () => {
    // Matches isSettingsSectionEnabled, which renders an unreported section.
    expect(isSettingsChromeEnabled({ catalog, capabilities: {} })).toBe(true);
    expect(isSettingsChromeEnabled({ catalog, capabilities: { settings: {} } })).toBe(true);
    expect(
      isSettingsChromeEnabled({
        catalog,
        capabilities: { settings: { modelProviders: { enabled: false, manageProviders: false } } },
      }),
    ).toBe(true);
  });

  it('isSettingsChromeEnabled tolerates the pre-sections capability shape', () => {
    // A host on the old flat `{ enabled, manageProviders }` reports no section,
    // so every section reads as unreported rather than closed.
    const legacy: SettingsCapability = JSON.parse('{"enabled":true,"manageProviders":true}');
    expect(isSettingsChromeEnabled({ catalog, capabilities: { settings: legacy } })).toBe(true);
  });

  it('gates sessions / schedules / channels / environments / metrics on port presence', () => {
    expect(isSessionsChromeEnabled({ sessions: null })).toBe(false);
    expect(isSessionsChromeEnabled({ sessions })).toBe(true);
    expect(isSchedulesChromeEnabled({ schedules: null })).toBe(false);
    expect(isSchedulesChromeEnabled({ schedules })).toBe(true);
    const channels = createMockChannelServer();
    expect(isChannelsChromeEnabled({ channels: null, capabilities: { channels: { enabled: true } } })).toBe(false);
    expect(isChannelsChromeEnabled({ channels, capabilities: { channels: { enabled: true } } })).toBe(true);
    expect(isChannelsChromeEnabled({ channels, capabilities: { channels: { enabled: false } } })).toBe(false);
    expect(isChannelsChromeEnabled({ channels, capabilities: {} })).toBe(false);
    expect(isChannelsChromeEnabled({ channels, capabilities: null })).toBe(false);
    expect(isEnvironmentsChromeEnabled({ sandboxEnvironments: null, capabilities: null })).toBe(false);
    expect(
      isEnvironmentsChromeEnabled({
        sandboxEnvironments,
        capabilities: { sandbox: { environments: { enabled: true } } },
      }),
    ).toBe(true);
    expect(isEnvironmentsChromeEnabled({ sandboxEnvironments, capabilities: null })).toBe(false);
    expect(
      isEnvironmentsChromeEnabled({
        sandboxEnvironments,
        capabilities: { sandbox: { environments: { enabled: false } } },
      }),
    ).toBe(false);
    expect(isArtifactsChromeEnabled({ artifacts: null, capabilities: null })).toBe(false);
    expect(isArtifactsChromeEnabled({ artifacts, capabilities: null })).toBe(false);
    expect(
      isArtifactsChromeEnabled({
        artifacts,
        capabilities: { artifacts: { status: 'enabled' } },
      }),
    ).toBe(true);
    expect(
      isArtifactsChromeEnabled({
        artifacts,
        capabilities: { artifacts: { status: 'not_supported' } },
      }),
    ).toBe(false);
    expect(isMetricsChromeEnabled({ metrics: null })).toBe(false);
    expect(isMetricsChromeEnabled({ metrics })).toBe(true);
  });

  it('toEffectiveRoutes nulls path-backed places when ports are missing', () => {
    const disabled = toEffectiveRoutes({
      routes,
      catalog: null,
      capabilities: null,
      sessions: null,
      schedules: null,
      sandboxEnvironments: null,
      artifacts: null,
    });
    expect(disabled.settings).toBeNull();
    expect(disabled.sessionsBrowser).toBeNull();
    expect(disabled.sharedSession).toBeNull();
    expect(disabled.libraryAgent).toBeNull();
    expect(disabled.schedules).toBeNull();
    expect(disabled.environments).toBeNull();
    expect(disabled.artifacts).toBeNull();
    expect(disabled.artifact).toBeNull();
    expect(disabled.sharedArtifact).toBeNull();
    expect(disabled.root).toBe('/');
    expect(disabled.library).toBe('/library');

    const enabled = toEffectiveRoutes({
      routes,
      catalog,
      capabilities: {
        settings: allSettingsSections(true),
        sandbox: { environments: { enabled: true } },
        artifacts: { status: 'enabled' },
      },
      sessions,
      schedules,
      sandboxEnvironments,
      artifacts,
    });
    expect(enabled.settings).toBe('/settings');
    expect(enabled.sessionsBrowser).toBe('/sessions');
    expect(enabled.sharedSession).toBe('/sessions/share/:sessionId');
    expect(enabled.libraryAgent).toBe('/library/:agentId');
    expect(enabled.schedules).toBe('/schedules');
    expect(enabled.environments).toBe('/environments');
    expect(enabled.artifacts).toBe('/artifacts');
    expect(enabled.artifact).toBe('/artifacts/:artifactRef');
    expect(enabled.sharedArtifact).toBe('/artifacts/share/:artifactRef');
  });
});
