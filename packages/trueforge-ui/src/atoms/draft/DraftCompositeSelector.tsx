'use client';

import { useTrueForgeAgentSpec, useTrueForgeUpdateAgentSpec } from '@truefoundry/trueforge-assistant-ui-runtime';
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { useTrackAnalytics } from '../../analytics/AnalyticsProvider.js';
import { AnalyticsEvents } from '../../analytics/events.js';
import { useServerCapabilities } from '../../server/ServerContext.js';
import type { AgentSkill, ConnectorState } from '../../server/types.js';
import { useSlot } from '../../theme/SlotsProvider.js';
import { useArtifactComposerAction } from '../artifacts/useArtifactComposerAction.js';
import { useCompactLayout } from '../lib/CompactLayoutContext.js';
import { themePortalRoot } from '../lib/themePortalRoot.js';
import { BottomSheet } from '../primitives/BottomSheet.js';
import { modelSelectionKey } from './autoModel.js';
import { enabledBuiltInTools } from './draftBuiltInTools.js';
import type { DraftComposerAction } from './DraftComposerActionsMenu.js';
import { DraftConnectorsPanel } from './DraftConnectorsPanel.js';
import { DraftEnvironmentPanel } from './DraftEnvironmentPanel.js';
import { draftMountsFromSpec, mergeDraftMcpMounts, type DraftMount } from './draftMounts.js';
import { DraftSelectionChips, type DraftSelectionChipPanel } from './DraftSelectionChips.js';
import { DraftSkillsPanel } from './DraftSkillsPanel.js';
import { skillFamilyId } from './SkillVersionSelector.js';

const SPEC_FLUSH_MS = 300;
const PANEL_GAP_PX = 4;
const VIEWPORT_PAD_PX = 8;

type OpenSurface = 'closed' | 'menu' | DraftSelectionChipPanel;
type ChipPanelPlacement = { top: number; left: number; side: 'top' | 'bottom' };

function resolveChipPanelPlacement({
  anchor,
  panelWidth,
  panelHeight,
  viewportWidth,
  viewportHeight,
}: {
  anchor: DOMRect;
  panelWidth: number;
  panelHeight: number;
  viewportWidth: number;
  viewportHeight: number;
}): ChipPanelPlacement {
  const spaceAbove = anchor.top - PANEL_GAP_PX - VIEWPORT_PAD_PX;
  const spaceBelow = viewportHeight - anchor.bottom - PANEL_GAP_PX - VIEWPORT_PAD_PX;
  const side = panelHeight > spaceAbove && spaceBelow > spaceAbove ? 'bottom' : 'top';
  const maxLeft = Math.max(VIEWPORT_PAD_PX, viewportWidth - VIEWPORT_PAD_PX - panelWidth);
  return {
    top: side === 'top' ? anchor.top - PANEL_GAP_PX : anchor.bottom + PANEL_GAP_PX,
    left: Math.min(Math.max(VIEWPORT_PAD_PX, anchor.left), maxLeft),
    side,
  };
}

export type DraftCompositeSelectorProps = {
  disabled?: boolean;
  onAttach?: () => void;
};

/**
 * Plus menu for the draft composer. Connector, skill, and environment edits go to a
 * local copy while the menu or a chip panel is open and flush to the agent spec on a debounce or on close.
 */
export function DraftCompositeSelector({ disabled, onAttach }: DraftCompositeSelectorProps) {
  const DraftComposerActionsMenu = useSlot('DraftComposerActionsMenu');
  const capabilities = useServerCapabilities();
  const track = useTrackAnalytics();
  const artifactAction = useArtifactComposerAction();
  const compact = useCompactLayout();
  const { agentSpec } = useTrueForgeAgentSpec();
  const updateAgentSpec = useTrueForgeUpdateAgentSpec();
  const [openSurface, setOpenSurface] = useState<OpenSurface>('closed');
  const [localMcp, setLocalMcp] = useState<DraftMount[]>([]);
  const [localSkills, setLocalSkills] = useState<DraftMount[]>([]);
  const [chipPanelPos, setChipPanelPos] = useState<ChipPanelPlacement | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const chipPanelRef = useRef<HTMLDivElement>(null);
  const lastChipTriggerRef = useRef<HTMLButtonElement | null>(null);
  const focusedChipPanelRef = useRef<DraftSelectionChipPanel | null>(null);
  const chipPanelId = useId();
  const dirtyRef = useRef(false);
  const flushTimerRef = useRef<number | null>(null);
  const localMcpRef = useRef(localMcp);
  const localSkillsRef = useRef(localSkills);
  localMcpRef.current = localMcp;
  localSkillsRef.current = localSkills;
  const specMcpServersRef = useRef(agentSpec?.mcpServers);
  specMcpServersRef.current = agentSpec?.mcpServers;

  const environmentsCapabilityEnabled = capabilities?.sandbox?.environments?.enabled === true;
  const hasValidModel = Boolean(agentSpec && modelSelectionKey(agentSpec.model).trim());
  const isAnyOpen = openSurface !== 'closed';
  const activeChipPanel: DraftSelectionChipPanel | null =
    openSurface === 'connectors' || openSurface === 'skills' ? openSurface : null;
  const activeChipPanelRef = useRef<DraftSelectionChipPanel | null>(activeChipPanel);
  activeChipPanelRef.current = activeChipPanel;
  const specMcp = useMemo(() => draftMountsFromSpec(agentSpec?.mcpServers), [agentSpec?.mcpServers]);
  const specSkills = useMemo(() => draftMountsFromSpec(agentSpec?.skills), [agentSpec?.skills]);
  const builtIns = useMemo(
    () => enabledBuiltInTools({ config: agentSpec?.config, capabilities }),
    [agentSpec?.config, capabilities],
  );
  const selectedMcp = isAnyOpen ? localMcp : specMcp;
  const selectedSkills = isAnyOpen ? localSkills : specSkills;

  const clearFlushTimer = useCallback(() => {
    if (flushTimerRef.current != null) {
      window.clearTimeout(flushTimerRef.current);
      flushTimerRef.current = null;
    }
  }, []);

  const flushSpec = useCallback(() => {
    clearFlushTimer();
    if (!dirtyRef.current) return;
    dirtyRef.current = false;
    updateAgentSpec?.({
      mcpServers: mergeDraftMcpMounts(localMcpRef.current, specMcpServersRef.current ?? []),
      skills: localSkillsRef.current,
    });
  }, [clearFlushTimer, updateAgentSpec]);

  const scheduleFlush = useCallback(() => {
    clearFlushTimer();
    flushTimerRef.current = window.setTimeout(() => {
      flushTimerRef.current = null;
      flushSpec();
    }, SPEC_FLUSH_MS);
  }, [clearFlushTimer, flushSpec]);

  const closeMenu = useCallback(() => {
    flushSpec();
    setOpenSurface('closed');
  }, [flushSpec]);

  // Seed local copies only on the closed -> open transition so switching between
  // panels does not overwrite an in-flight toggle before the spec reflects it.
  const prepareSurfaceOpen = () => {
    if (openSurface === 'closed') {
      setLocalMcp(specMcp);
      setLocalSkills(specSkills);
      dirtyRef.current = false;
      clearFlushTimer();
      return;
    }
    flushSpec();
  };

  const handleOpenChange = (next: boolean) => {
    if (!next) {
      if (openSurface === 'menu') closeMenu();
      return;
    }
    // Clear the active chip-panel ref synchronously so focus moving into the opening menu
    // cannot be treated as an outside focusin by the outgoing chip panel listener.
    activeChipPanelRef.current = null;
    prepareSurfaceOpen();
    setOpenSurface('menu');
    track(AnalyticsEvents.Composer.ADD_MENU_OPENED);
  };

  const handleChipClick = ({ panel, trigger }: { panel: DraftSelectionChipPanel; trigger: HTMLButtonElement }) => {
    if (disabled || !hasValidModel) return;
    lastChipTriggerRef.current = trigger;
    if (openSurface === panel) {
      closeMenu();
      return;
    }
    // On browsers that do not focus buttons on click, park focus on the persistent panel shell
    // before replacing the focused search field so unmounting it does not drop focus outside.
    if (activeChipPanel != null && chipPanelRef.current?.contains(document.activeElement)) {
      chipPanelRef.current.focus();
    }
    prepareSurfaceOpen();
    setOpenSurface(panel);
    track(AnalyticsEvents.Composer.SELECTION_CHIP_CLICKED, { panel });
  };

  const handleChipSheetOpenChange = (next: boolean) => {
    if (!next) closeMenu();
  };

  useEffect(() => {
    if (isAnyOpen && (!hasValidModel || disabled)) closeMenu();
  }, [disabled, hasValidModel, isAnyOpen, closeMenu]);

  const desktopChipPanelOpen = !compact && activeChipPanel != null;
  const desktopChipPanelMounted = desktopChipPanelOpen && chipPanelPos != null;

  useLayoutEffect(() => {
    if (!desktopChipPanelOpen) {
      setChipPanelPos(null);
      return;
    }
    const update = () => {
      const anchorEl = rootRef.current;
      if (anchorEl == null) return;
      const panelEl = chipPanelRef.current;
      const next = resolveChipPanelPlacement({
        anchor: anchorEl.getBoundingClientRect(),
        panelWidth: panelEl?.offsetWidth ?? 0,
        panelHeight: panelEl?.offsetHeight ?? 0,
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
      });
      setChipPanelPos(prev =>
        prev != null && prev.top === next.top && prev.left === next.left && prev.side === next.side ? prev : next,
      );
    };
    update();
    window.addEventListener('scroll', update, true);
    window.addEventListener('resize', update);
    const panelEl = chipPanelRef.current;
    const observer = panelEl != null && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(update) : null;
    if (panelEl != null) observer?.observe(panelEl);
    return () => {
      window.removeEventListener('scroll', update, true);
      window.removeEventListener('resize', update);
      observer?.disconnect();
    };
  }, [desktopChipPanelOpen, desktopChipPanelMounted, activeChipPanel]);

  // Focus the search field once when a chip panel opens or switches so keyboard users
  // can filter right away without scroll/resize measurements stealing focus later.
  useEffect(() => {
    if (!desktopChipPanelOpen) {
      focusedChipPanelRef.current = null;
      return;
    }
    if (chipPanelPos == null || focusedChipPanelRef.current === activeChipPanel) return;
    const firstInput = chipPanelRef.current?.querySelector<HTMLElement>('input:not([disabled])');
    (firstInput ?? chipPanelRef.current)?.focus();
    focusedChipPanelRef.current = activeChipPanel;
  }, [desktopChipPanelOpen, chipPanelPos, activeChipPanel]);

  useEffect(() => {
    if (!desktopChipPanelOpen) return;
    const handleMouseDown = (event: MouseEvent) => {
      if (activeChipPanelRef.current == null) return;
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (rootRef.current?.contains(target) || chipPanelRef.current?.contains(target)) return;
      closeMenu();
    };
    const handleFocusIn = (event: FocusEvent) => {
      if (activeChipPanelRef.current == null) return;
      const target = event.target;
      if (!(target instanceof Node)) return;
      // Removing a focused control inside the panel falls back to body; outside clicks use mousedown.
      if (target === document.body || target === document.documentElement) return;
      if (rootRef.current?.contains(target) || chipPanelRef.current?.contains(target)) return;
      closeMenu();
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (activeChipPanelRef.current == null) return;
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      closeMenu();
      const trigger = lastChipTriggerRef.current;
      if (trigger?.isConnected) {
        trigger.focus();
      } else {
        rootRef.current?.querySelector<HTMLElement>('button:not([disabled])')?.focus();
      }
    };
    document.addEventListener('mousedown', handleMouseDown);
    document.addEventListener('focusin', handleFocusIn);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleMouseDown);
      document.removeEventListener('focusin', handleFocusIn);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [desktopChipPanelOpen, closeMenu]);

  // When the composer unmounts mid-debounce, flush instead of dropping the last toggles.
  const flushSpecRef = useRef(flushSpec);
  flushSpecRef.current = flushSpec;
  useEffect(() => () => flushSpecRef.current(), []);

  const toggleConnector = (connector: ConnectorState) => {
    setLocalMcp(prev =>
      prev.some(m => m.id === connector.id)
        ? prev.filter(m => m.id !== connector.id)
        : [...prev, { id: connector.id, name: connector.name }],
    );
    dirtyRef.current = true;
    scheduleFlush();
  };

  const setConnectorsSelected = ({ connectors, selected }: { connectors: ConnectorState[]; selected: boolean }) => {
    const ids = new Set(connectors.map(connector => connector.id));
    setLocalMcp(previous =>
      selected
        ? [
            ...previous,
            ...connectors
              .filter(connector => !previous.some(mount => mount.id === connector.id))
              .map(connector => ({ id: connector.id, name: connector.name })),
          ]
        : previous.filter(mount => !ids.has(mount.id)),
    );
    track(AnalyticsEvents.Composer.CONNECTORS_SELECT_ALL, { selected, count: connectors.length });
    dirtyRef.current = true;
    scheduleFlush();
  };

  const toggleSkill = (skill: AgentSkill) => {
    const family = skillFamilyId(skill.id);
    const adding = !localSkillsRef.current.some(item => skillFamilyId(item.id) === family);
    setLocalSkills(previous =>
      previous.some(item => skillFamilyId(item.id) === family)
        ? previous.filter(item => skillFamilyId(item.id) !== family)
        : [...previous, { id: skill.id, name: skill.name }],
    );
    if (adding && capabilities?.sandbox.enabled === true) {
      updateAgentSpec?.({
        config: {
          ...agentSpec?.config,
          sandbox: { ...agentSpec?.config?.sandbox, enabled: true },
        },
      });
    }
    dirtyRef.current = true;
    scheduleFlush();
  };

  const setSkillsSelected = ({ skills, selected }: { skills: AgentSkill[]; selected: boolean }) => {
    const families = new Set(skills.map(skill => skillFamilyId(skill.id)));
    setLocalSkills(previous =>
      selected
        ? [
            ...previous,
            ...skills
              .filter(skill => !previous.some(item => skillFamilyId(item.id) === skillFamilyId(skill.id)))
              .map(skill => ({ id: skill.id, name: skill.name })),
          ]
        : previous.filter(item => !families.has(skillFamilyId(item.id))),
    );
    if (selected && skills.length > 0 && capabilities?.sandbox.enabled === true) {
      updateAgentSpec?.({
        config: {
          ...agentSpec?.config,
          sandbox: { ...agentSpec?.config?.sandbox, enabled: true },
        },
      });
    }
    track(AnalyticsEvents.Composer.SKILLS_SELECT_ALL, { selected, count: skills.length });
    dirtyRef.current = true;
    scheduleFlush();
  };

  const trackMenuItem = (item: string) => {
    track(AnalyticsEvents.Composer.ADD_MENU_ITEM_SELECTED, { item });
  };

  const connectorsPanel = (
    <DraftConnectorsPanel
      selected={selectedMcp}
      onToggleConnector={toggleConnector}
      onSetConnectorsSelected={setConnectorsSelected}
      onClose={closeMenu}
    />
  );

  const skillsPanel = (
    <DraftSkillsPanel
      selected={selectedSkills}
      onToggleSkill={toggleSkill}
      onSetSkillsSelected={setSkillsSelected}
      onClose={closeMenu}
    />
  );

  const menuActions: DraftComposerAction[] = [
    ...(onAttach === undefined
      ? []
      : [
          {
            id: 'attach',
            label: 'Add Files or photos',
            icon: 'paperclip',
            onSelect: () => {
              trackMenuItem('attach');
              onAttach();
            },
          },
        ]),
    ...(artifactAction == null ? [] : [artifactAction]),
    ...(hasValidModel
      ? [
          {
            id: 'connectors',
            label: 'Connectors',
            icon: 'plug',
            onSelect: () => trackMenuItem('connectors'),
            submenu: connectorsPanel,
          },
          {
            id: 'skills',
            label: 'Skills',
            icon: 'scroll-text',
            onSelect: () => trackMenuItem('skills'),
            submenu: skillsPanel,
          },
          ...(environmentsCapabilityEnabled
            ? [
                {
                  id: 'environments',
                  label: 'Environment',
                  icon: 'monitor',
                  onSelect: () => trackMenuItem('environments'),
                  submenu: <DraftEnvironmentPanel onClose={closeMenu} />,
                },
              ]
            : []),
        ]
      : []),
  ];

  const activeChipPanelLabel = activeChipPanel === 'connectors' ? 'Connectors' : 'Skills';
  const activeChipPanelBody =
    activeChipPanel === 'connectors' ? connectorsPanel : activeChipPanel === 'skills' ? skillsPanel : null;

  const chipPanelOverlay =
    activeChipPanelBody == null ? null : compact ? (
      <BottomSheet id={chipPanelId} open onOpenChange={handleChipSheetOpenChange} aria-label={activeChipPanelLabel}>
        <div className="flex min-h-0 flex-1 flex-col overflow-x-hidden overflow-y-auto">{activeChipPanelBody}</div>
      </BottomSheet>
    ) : chipPanelPos != null ? (
      createPortal(
        <div
          ref={chipPanelRef}
          id={chipPanelId}
          role="menu"
          aria-label={activeChipPanelLabel}
          tabIndex={-1}
          style={{
            top: chipPanelPos.top,
            left: chipPanelPos.left,
            transform: chipPanelPos.side === 'top' ? 'translateY(-100%)' : undefined,
          }}
          className="aui-popup-enter fixed z-[200] flex max-h-[min(20.5rem,calc(100vh-1rem))] w-[21rem] max-w-[min(21rem,calc(100vw-2rem))] flex-col overflow-hidden rounded-md border border-border bg-card-bg text-text-primary shadow-md"
          onMouseDown={event => event.stopPropagation()}
        >
          {activeChipPanelBody}
        </div>,
        themePortalRoot(rootRef.current),
      )
    ) : null;

  return (
    <div ref={rootRef} className="flex min-w-0 items-center gap-1.5">
      <DraftComposerActionsMenu
        actions={menuActions}
        disabled={disabled}
        open={openSurface === 'menu'}
        onOpenChange={handleOpenChange}
      />
      <DraftSelectionChips
        builtIns={builtIns}
        connectors={selectedMcp}
        skills={selectedSkills}
        disabled={disabled || !hasValidModel}
        activePanel={activeChipPanel}
        panelId={chipPanelId}
        panelHasPopup={compact ? 'dialog' : 'menu'}
        onChipClick={handleChipClick}
      />
      {chipPanelOverlay}
    </div>
  );
}

declare module '../../theme/SlotsProvider.js' {
  interface AtomSlots {
    DraftCompositeSelector: typeof DraftCompositeSelector;
  }
}
