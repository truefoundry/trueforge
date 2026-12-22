'use client';

import { useTrueForgeAgentSpec, useTrueForgeUpdateAgentSpec } from '@truefoundry/trueforge-assistant-ui-runtime';
import { useEffect, useMemo, useState } from 'react';

import { isSettingsSectionEnabled } from '../../server/serverChrome.js';
import { useOptionalCatalogServer, useServerCapabilities } from '../../server/ServerContext.js';
import { useOptionalShellMode } from '../../server/ShellModeContext.js';
import type { ConnectorState } from '../../server/types.js';
import { Checkbox } from '../primitives/Checkbox.js';
import { WEB_SEARCH_ONE_WAY_OFF_HINT, WEB_SEARCH_UNAVAILABLE_HINT, webSearchGate } from './agentCapabilities.js';
import {
  ARTIFACTS_BUILTIN_DESCRIPTION,
  ARTIFACTS_BUILTIN_TITLE,
  isTrueforgeEnabled,
  isWebSearchEnabled,
  TRUEFORGE_BUILTIN_DESCRIPTION,
  TRUEFORGE_BUILTIN_TITLE,
  WEB_SEARCH_BUILTIN_DESCRIPTION,
  WEB_SEARCH_BUILTIN_TITLE,
} from './draftBuiltInTools.js';
import { DraftCatalogEmptyState } from './DraftCatalogEmptyState.js';
import { useDraftCatalog } from './DraftCatalogProvider.js';
import {
  CatalogRow,
  CatalogSearchField,
  ConnectorConnectButton,
  isUnauthenticatedDcrConnector,
  RowNote,
  SectionHeading,
} from './DraftCatalogRow.js';
import type { DraftMount } from './draftMounts.js';
import { connectorsWithSelectedStubs } from './mcpConnectorStubs.js';

export type DraftConnectorsPanelProps = {
  selected: DraftMount[];
  onToggleConnector: (connector: ConnectorState) => void;
  /** Adds or removes every connector in `connectors` in one update. */
  onSetConnectorsSelected: (change: { connectors: ConnectorState[]; selected: boolean }) => void;
  /** Closes the enclosing menu before navigating to settings. */
  onClose: () => void;
};

export function DraftConnectorsPanel({
  selected,
  onToggleConnector,
  onSetConnectorsSelected,
  onClose,
}: DraftConnectorsPanelProps) {
  const { connectors, connectorLogos, loading, ensureLoaded, refreshConnectors } = useDraftCatalog();
  const capabilities = useServerCapabilities();
  const settingsCatalog = useOptionalCatalogServer();
  const shell = useOptionalShellMode();
  const { agentSpec } = useTrueForgeAgentSpec();
  const updateAgentSpec = useTrueForgeUpdateAgentSpec();
  const [query, setQuery] = useState('');
  // The panel mounts on open, so this snapshot keeps rows from jumping between sections mid-session.
  const [pinnedMcpIds] = useState(() => new Set(selected.map(m => m.id)));
  const selectedMcpIds = useMemo(() => new Set(selected.map(m => m.id)), [selected]);

  useEffect(() => {
    ensureLoaded();
  }, [ensureLoaded]);

  const webSearchDisabledReason = capabilities?.webSearch?.reason ?? WEB_SEARCH_UNAVAILABLE_HINT;
  const webSearchEnabled = isWebSearchEnabled({ config: agentSpec?.config, capabilities });
  // A chat that already searches the web keeps it until the user turns it off; only
  // turning it back on needs the capability.
  const { locked: webSearchLocked, offIsFinal: webSearchOffIsFinal } = webSearchGate({
    capabilities,
    enabled: webSearchEnabled,
  });
  const canToggleWebSearch = !webSearchLocked;
  const trueforgeEnabled = isTrueforgeEnabled(agentSpec?.config);
  const canConfigureConnectors =
    isSettingsSectionEnabled({ settings: capabilities?.settings, section: 'mcpServers' }) &&
    settingsCatalog?.connectorCatalog != null;

  const toggleWebSearch = () => {
    if (!canToggleWebSearch || agentSpec == null) return;
    const nextEnabled = !webSearchEnabled;
    const nextSpec = {
      ...agentSpec,
      config: { ...agentSpec.config, webSearch: { enabled: nextEnabled } },
    };
    updateAgentSpec?.({ config: nextSpec.config });
    // Flush seed immediately — New Chat can run before the preference bridge effect.
    shell?.rememberDraftSpec(nextSpec, 'chat');
  };

  // Artifacts live in the sandbox, so a chat without one has nothing to toggle.
  const artifactsAvailable =
    capabilities?.artifacts?.status === 'enabled' && agentSpec?.config?.sandbox?.enabled === true;
  const artifactsEnabled = agentSpec?.config?.artifacts?.enabled === true;
  const toggleArtifacts = () => {
    if (agentSpec == null) return;
    const nextSpec = {
      ...agentSpec,
      config: { ...agentSpec.config, artifacts: { enabled: !artifactsEnabled } },
    };
    updateAgentSpec?.({ config: nextSpec.config });
    // Flush seed immediately — the sandbox reconcile reads the stored choice and would undo the toggle.
    shell?.rememberDraftSpec(nextSpec, 'chat');
  };

  const toggleTrueforge = () => {
    if (agentSpec == null) return;
    const nextSpec = {
      ...agentSpec,
      config: { ...agentSpec.config, trueforge: { enabled: !trueforgeEnabled } },
    };
    updateAgentSpec?.({ config: nextSpec.config });
    // Flush seed immediately — New Chat can run before the preference bridge effect.
    shell?.rememberDraftSpec(nextSpec, 'chat');
  };

  const needle = query.trim().toLowerCase();
  const matchesBuiltinQuery = (title: string, description: string) =>
    !needle || title.toLowerCase().includes(needle) || description.toLowerCase().includes(needle);
  const showWebSearchBuiltin = matchesBuiltinQuery(WEB_SEARCH_BUILTIN_TITLE, WEB_SEARCH_BUILTIN_DESCRIPTION);
  const showTrueforgeBuiltin = matchesBuiltinQuery(TRUEFORGE_BUILTIN_TITLE, TRUEFORGE_BUILTIN_DESCRIPTION);
  const showArtifactsBuiltin =
    artifactsAvailable && matchesBuiltinQuery(ARTIFACTS_BUILTIN_TITLE, ARTIFACTS_BUILTIN_DESCRIPTION);

  const catalogConnectors = useMemo(
    () => connectorsWithSelectedStubs({ connectors, selected }),
    [connectors, selected],
  );
  const filteredConnectors = useMemo(() => {
    const matches = needle
      ? catalogConnectors.filter(
          c => c.name.toLowerCase().includes(needle) || (c.description?.toLowerCase().includes(needle) ?? false),
        )
      : catalogConnectors;
    return [...matches].sort(
      (left, right) => Number(isUnauthenticatedDcrConnector(left)) - Number(isUnauthenticatedDcrConnector(right)),
    );
  }, [catalogConnectors, needle]);
  const pinnedSelectedConnectors = filteredConnectors.filter(c => pinnedMcpIds.has(c.id));
  const pinnedAvailableConnectors = filteredConnectors.filter(c => !pinnedMcpIds.has(c.id));
  // A connector that still needs its OAuth connect step cannot be mounted yet, so Select all skips it.
  // Deselect all still clears one that is already mounted, for example after its OAuth expired.
  const bulkSelectableConnectors = filteredConnectors.filter(c => !isUnauthenticatedDcrConnector(c));
  const selectedFilteredConnectors = filteredConnectors.filter(c => selectedMcpIds.has(c.id));
  const showBulkAction = bulkSelectableConnectors.length > 0 || selectedFilteredConnectors.length > 0;
  const allBulkSelected = showBulkAction && bulkSelectableConnectors.every(c => selectedMcpIds.has(c.id));
  const someSelected = selectedFilteredConnectors.length > 0;
  // The header reads checked only when every visible row is checked. Rows that need Connect stay unchecked after Select all.
  const allVisibleSelected =
    filteredConnectors.length > 0 && selectedFilteredConnectors.length === filteredConnectors.length;

  const handleSelectAll = () => {
    onSetConnectorsSelected(
      allBulkSelected
        ? { connectors: selectedFilteredConnectors, selected: false }
        : { connectors: bulkSelectableConnectors, selected: true },
    );
  };

  const openSettings = () => {
    onClose();
    shell?.setSettingsOpen(true, 'connectors');
  };

  const renderConnector = (connector: ConnectorState) => (
    <CatalogRow
      key={connector.id}
      title={connector.name}
      logo={connectorLogos[connector.name]}
      fallbackIcon="mcp-server"
      checked={selectedMcpIds.has(connector.id)}
      action={
        isUnauthenticatedDcrConnector(connector) ? (
          <ConnectorConnectButton connector={connector} onConnected={refreshConnectors} />
        ) : undefined
      }
      onToggle={() => onToggleConnector(connector)}
    />
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col px-3 py-4">
      <CatalogSearchField value={query} onChange={setQuery} placeholder="Search connectors..." />
      {showBulkAction ? (
        <button
          type="button"
          role="menuitemcheckbox"
          aria-label="Select all connectors"
          aria-checked={allVisibleSelected ? true : someSelected ? 'mixed' : false}
          className="hover:bg-ghost-button-hover border-border mb-1 flex w-full cursor-pointer items-center gap-2 rounded-md border-b px-2 py-2 text-left"
          onClick={handleSelectAll}
        >
          <span className="text-text-primary flex-1 text-sm font-medium">Select all connectors</span>
          <span className="text-text-secondary text-xs">
            {selectedFilteredConnectors.length} of {filteredConnectors.length} selected
          </span>
          <Checkbox checked={allVisibleSelected} indeterminate={someSelected && !allVisibleSelected} />
        </button>
      ) : null}
      <div className="min-h-0 flex-1 overflow-y-auto">
        {showTrueforgeBuiltin || showWebSearchBuiltin || showArtifactsBuiltin ? (
          <>
            <SectionHeading label="Built-in" />
            {showTrueforgeBuiltin ? (
              <CatalogRow
                title={TRUEFORGE_BUILTIN_TITLE}
                description={TRUEFORGE_BUILTIN_DESCRIPTION}
                fallbackIcon="bot"
                checked={trueforgeEnabled}
                onToggle={toggleTrueforge}
              />
            ) : null}
            {showWebSearchBuiltin ? (
              <>
                <CatalogRow
                  title={WEB_SEARCH_BUILTIN_TITLE}
                  description={WEB_SEARCH_BUILTIN_DESCRIPTION}
                  fallbackIcon="searchGlobe"
                  checked={webSearchEnabled}
                  disabled={!canToggleWebSearch}
                  disabledReason={webSearchDisabledReason}
                  onToggle={toggleWebSearch}
                />
                {canToggleWebSearch ? null : <RowNote>{webSearchDisabledReason}</RowNote>}
                {webSearchOffIsFinal ? <RowNote icon="info">{WEB_SEARCH_ONE_WAY_OFF_HINT}</RowNote> : null}
              </>
            ) : null}
            {showArtifactsBuiltin ? (
              <CatalogRow
                title={ARTIFACTS_BUILTIN_TITLE}
                description={ARTIFACTS_BUILTIN_DESCRIPTION}
                fallbackIcon="gallery-horizontal-end"
                checked={artifactsEnabled}
                onToggle={toggleArtifacts}
              />
            ) : null}
          </>
        ) : null}
        {pinnedSelectedConnectors.length > 0 ? (
          <>
            <SectionHeading label="Selected" count={pinnedSelectedConnectors.length} />
            {pinnedSelectedConnectors.map(renderConnector)}
          </>
        ) : null}
        {pinnedAvailableConnectors.length > 0 ? (
          <>
            <SectionHeading label="Available" count={pinnedAvailableConnectors.length} />
            {pinnedAvailableConnectors.map(renderConnector)}
          </>
        ) : null}
        {filteredConnectors.length === 0 && connectors.length > 0 && !showWebSearchBuiltin ? (
          <DraftCatalogEmptyState loading={loading} emptyLabel="No connectors" settingsTarget="Connectors" />
        ) : null}
        {connectors.length === 0 ? (
          <DraftCatalogEmptyState
            loading={loading}
            emptyLabel="No connectors"
            settingsTarget="Connectors"
            onOpenSettings={shell && canConfigureConnectors ? openSettings : undefined}
          />
        ) : null}
      </div>
    </div>
  );
}
