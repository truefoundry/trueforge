'use client';

import { lazy, Suspense, useCallback, useEffect, useMemo, type ReactNode } from 'react';

import { useTrackAnalytics } from '@/analytics/AnalyticsProvider.js';
import { AnalyticsEvents } from '@/analytics/events.js';

import { useDraftCatalog } from '@/atoms/draft/DraftCatalogProvider.js';
import { auiButtonClass, shellSelectedClassName } from '@/atoms/lib/buttonClasses.js';
import { cn } from '@/atoms/lib/cn.js';
import { useCompactLayout } from '@/atoms/lib/CompactLayoutContext.js';
import { isMobileNavDrawerOpen } from '@/atoms/lib/isMobileNavDrawerOpen.js';
import { useIsMobile } from '@/atoms/lib/useIsMobile.js';
import { PageHeader } from '@/atoms/PageHeader.js';
import { Spinner } from '@/atoms/primitives/Spinner.js';
import { Icon } from '@/icons/Icon.js';
import { isEnvironmentsChromeEnabled, isSettingsSectionEnabled } from '@/server/serverChrome.js';
import {
  useOptionalCatalogServer,
  useOptionalConfigurationServer,
  useOptionalRefreshServerCapabilities,
  useOptionalSandboxEnvironmentServer,
  useServerCapabilities,
} from '@/server/ServerContext.js';
import { useShellMode, type SettingsSection } from '@/server/ShellModeContext.js';
import type { SettingsCapability } from '@/server/types.js';

// Section modules (and their list/catalog APIs) load only when that tab mounts.
const AppearanceSettings = lazy(() => import('./AppearanceSettings.js'));
const ModelSettings = lazy(() => import('./ModelSettings.js'));
const ConnectorSettings = lazy(() => import('./ConnectorSettings.js'));
const SkillSettings = lazy(() => import('./SkillSettings.js'));
const SandboxSettings = lazy(() => import('./SandboxSettings.js'));
const WebSearchSettings = lazy(() => import('./WebSearchSettings.js'));
const MemorySettings = lazy(() => import('./MemorySettings.js'));
const EnvironmentsPage = lazy(() =>
  import('../../atoms/environments/EnvironmentsPage.js').then(m => ({ default: m.EnvironmentsPage })),
);

type SettingsSectionItem = {
  id: SettingsSection;
  label: string;
  icon: 'type' | 'cpu' | 'plug' | 'lightbulb' | 'cube' | 'monitor' | 'searchGlobe' | 'brain';
  /** Client-only / non-settings-capability sections omit a capability and stay visible when mounted. */
  capability?: keyof SettingsCapability | undefined;
};

function SettingsSectionFallback() {
  return (
    <div className="flex flex-1 items-center justify-center py-8" role="status" aria-live="polite" aria-busy="true">
      <Spinner size={20} className="text-text-secondary" />
      <span className="sr-only">Loading</span>
    </div>
  );
}

const TruefoundrySettingsBuilder = ({ headerStart }: { headerStart?: ReactNode } = {}) => {
  const { settingsOpen, settingsSection: section, setSettingsOpen } = useShellMode();
  const catalog = useOptionalCatalogServer();
  const configuration = useOptionalConfigurationServer();
  const sandboxEnvironmentServer = useOptionalSandboxEnvironmentServer();
  const capabilities = useServerCapabilities();
  const settings = capabilities?.settings;
  // The Models tab also hosts the tenant Auto switch, which the catalog capability does not gate.
  const hasAutoModelRouting = capabilities != null && capabilities.autoModelRouting.status !== 'not_supported';
  const refreshServerCapabilities = useOptionalRefreshServerCapabilities();
  const track = useTrackAnalytics();
  const { refresh: refreshDraftCatalog } = useDraftCatalog();
  // dock/widget panels are ~mobile width even on a wide viewport — keep Settings stacked.
  // SidebarLayout mobile is not under CompactLayoutProvider, so treat it the same.
  const compactLayout = useCompactLayout();
  const isMobile = useIsMobile();
  const compact = compactLayout || isMobile;
  const hasSkills = catalog?.skillCatalog != null;
  const hasSandbox = catalog?.sandboxCatalog != null;
  const hasEnvironments = isEnvironmentsChromeEnabled({
    sandboxEnvironments: sandboxEnvironmentServer,
    capabilities,
  });
  // The tab also hosts the tenant switch, so a catalog with no web-search provider
  // list still shows it whenever the host wires the configuration port.
  const hasWebSearch = catalog?.webSearchCatalog != null || configuration != null;
  const hasMemory = catalog?.memoryCatalog != null || configuration != null;

  const closeSettings = useCallback(() => {
    track(AnalyticsEvents.Settings.CLOSED, { section });
    setSettingsOpen(false);
  }, [section, setSettingsOpen, track]);

  // Refresh catalogs whenever settings are closed or navigated away from.
  useEffect(() => {
    if (!settingsOpen) return;
    return () => {
      refreshDraftCatalog();
      refreshServerCapabilities?.();
    };
  }, [settingsOpen, refreshDraftCatalog, refreshServerCapabilities]);

  useEffect(() => {
    if (!settingsOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      // Let the mobile nav drawer consume Escape when it is open on top.
      if (isMobileNavDrawerOpen()) return;
      event.stopImmediatePropagation();
      closeSettings();
    };
    // Capture so layout Escape handlers (sessions drawer / widget) do not also fire.
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [closeSettings, settingsOpen]);

  const sections = useMemo<SettingsSectionItem[]>(() => {
    // Models opens for provider management, or for the Auto switch when the caller may change it.
    const modelsOpen =
      isSettingsSectionEnabled({ settings, section: 'modelProviders' }) ||
      (hasAutoModelRouting && isSettingsSectionEnabled({ settings, section: 'autoModelRouting' }));
    const mounted: SettingsSectionItem[] = [
      { id: 'connectors', label: 'Connectors', icon: 'plug', capability: 'mcpServers' },
    ];
    if (modelsOpen) {
      mounted.unshift({ id: 'models', label: 'Models', icon: 'cpu' });
    }
    if (hasSkills) {
      mounted.push({ id: 'skills', label: 'Skills', icon: 'lightbulb', capability: 'skills' });
    }
    if (hasSandbox) {
      mounted.push({ id: 'sandbox', label: 'Sandbox providers', icon: 'cube', capability: 'sandboxProviders' });
    }
    if (hasEnvironments) {
      mounted.push({ id: 'environments', label: 'Environments', icon: 'monitor' });
    }
    if (hasWebSearch) {
      mounted.push({ id: 'web-search', label: 'Web search', icon: 'searchGlobe', capability: 'webSearch' });
    }
    if (hasMemory) {
      mounted.push({ id: 'memory', label: 'Memory', icon: 'brain', capability: 'memoryProviders' });
    }
    // Appearance is local chrome (typeface) — always available when Settings is open.
    mounted.push({ id: 'appearance', label: 'Appearance', icon: 'type' });
    return mounted.filter(
      item => item.capability == null || isSettingsSectionEnabled({ settings, section: item.capability }),
    );
  }, [hasAutoModelRouting, hasSkills, hasSandbox, hasEnvironments, hasWebSearch, hasMemory, settings]);

  // A section the caller may not open (or the host never mounted) hands over to the first it may.
  const activeSection = sections.find(item => item.id === section);
  useEffect(() => {
    const fallback = sections[0];
    if (activeSection !== undefined || fallback === undefined) return;
    setSettingsOpen(settingsOpen, fallback.id);
  }, [activeSection, sections, settingsOpen, setSettingsOpen]);

  if (!settingsOpen || !catalog) return null;

  return (
    <div className="flex h-full min-h-0 w-full min-w-0 flex-col overflow-x-hidden bg-card-bg">
      <PageHeader
        title="Settings"
        start={
          headerStart ?? (
            <button
              type="button"
              aria-label="Back"
              title="Back"
              className={auiButtonClass({ variant: 'ghost', size: 'icon' })}
              onClick={closeSettings}
            >
              <Icon name="arrow-left" />
            </button>
          )
        }
      />

      <div className={cn('flex min-h-0 min-w-0 flex-1 flex-col', !compact && 'md:flex-row')}>
        <nav
          aria-label="Settings sections"
          className={cn(
            'flex w-full min-w-0 gap-1 border-b border-border bg-card-bg p-2',
            compact
              ? 'overflow-x-auto'
              : 'justify-center md:w-48 md:flex-col md:justify-start md:border-b-0 md:border-r',
          )}
        >
          {sections.map(item => (
            <button
              key={item.id}
              type="button"
              aria-current={section === item.id ? 'page' : undefined}
              {...(compact ? { title: item.label } : {})}
              className={cn(
                'flex min-h-9 cursor-pointer items-center gap-2 rounded-md px-2 text-sm font-medium transition-colors',
                'focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-focus-ring',
                // Narrow panels cannot fit fixed-width tabs, so tabs split the row instead.
                compact ? 'min-w-0 flex-1 justify-center gap-1.5 px-1.5' : 'shrink-0',
                section === item.id
                  ? // Same fill + gradient stroke as an active chat-history row.
                    shellSelectedClassName
                  : 'text-text-secondary hover:bg-ghost-button-hover/60 hover:text-text-primary',
              )}
              onClick={() => {
                track(AnalyticsEvents.Settings.SECTION_CHANGED, { section: item.id });
                setSettingsOpen(true, item.id);
              }}
            >
              <Icon name={item.icon} className="h-4 w-4 shrink-0" />
              {compact ? <span className="truncate">{item.label}</span> : item.label}
            </button>
          ))}
        </nav>

        <section
          className={cn(
            'flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden bg-card-bg',
            // Models grows with its content; the section scrolls so the bar sits on the pane edge.
            activeSection?.id === 'models' ? 'overflow-y-auto' : 'h-full overflow-y-hidden',
            activeSection?.id === 'environments' ? 'p-0' : 'px-4 py-4 sm:px-6',
          )}
        >
          <div
            className={cn(
              'mx-auto flex w-full min-w-0 flex-col',
              activeSection?.id === 'models' ? 'min-h-0' : 'h-full min-h-0',
              activeSection?.id === 'environments' ? 'max-w-none' : 'max-w-210',
            )}
          >
            <Suspense fallback={<SettingsSectionFallback />}>
              {activeSection?.id === 'models' ? <ModelSettings /> : null}
              {activeSection?.id === 'connectors' ? <ConnectorSettings /> : null}
              {activeSection?.id === 'skills' ? <SkillSettings /> : null}
              {activeSection?.id === 'sandbox' ? <SandboxSettings /> : null}
              {activeSection?.id === 'environments' ? <EnvironmentsPage embedded /> : null}
              {activeSection?.id === 'web-search' ? <WebSearchSettings /> : null}
              {activeSection?.id === 'memory' ? <MemorySettings /> : null}
              {activeSection?.id === 'appearance' ? <AppearanceSettings /> : null}
            </Suspense>
          </div>
        </section>
      </div>
    </div>
  );
};

export default TruefoundrySettingsBuilder;
