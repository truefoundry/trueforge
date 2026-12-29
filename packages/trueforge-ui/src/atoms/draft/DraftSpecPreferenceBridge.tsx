'use client';

import {
  fixedModelName,
  modelParams,
  useTrueForgeAgentSpec,
  useTrueForgeUpdateAgentSpec,
} from '@truefoundry/trueforge-assistant-ui-runtime';
import { useEffect, useRef } from 'react';

import {
  chatAutoModelDefaultPending,
  type DraftPreferenceKind,
  markChatAutoModelDefaulted,
  persistedArtifactsEnabled,
  persistedMemoryEnabled,
  persistedWebSearchEnabled,
  recoverMemoryAfterCapabilityAvailable,
  recoverWebSearchAfterCapabilityAvailable,
  withCapabilitiesMemory,
  withCapabilitiesSandbox,
  withCapabilitiesWebSearch,
} from '../../server/draftSpecPreferences.js';
import { useServerCapabilities } from '../../server/ServerContext.js';
import { useShellMode } from '../../server/ShellModeContext.js';
import type {
  AgentBuilderCapabilitiesResponse,
  AgentSkill,
  AgentSpec,
  ConnectorState,
  ModelSelection,
} from '../../server/types.js';
import { mountName } from '../lib/mountName.js';
import { AUTO_MODEL, AUTO_MODEL_PATCH, keepsAutoModel, modelSelectionKey } from './autoModel.js';
import { useDraftCatalog } from './DraftCatalogProvider.js';
import { hasReasoningEfforts, modelPatchWithReasoningEffort } from './reasoningEffort.js';
import { skillFamilyId } from './SkillVersionSelector.js';

function readDraftSandboxEnabled(spec: AgentSpec): boolean | undefined {
  if (spec.config === undefined) return undefined;
  // `sandbox` is draft runtime config and may be absent from AgentRuntimeConfig typings.
  const sandbox = Reflect.get(spec.config, 'sandbox');
  if (typeof sandbox !== 'object' || sandbox === null) return undefined;
  const enabled = Reflect.get(sandbox, 'enabled');
  return typeof enabled === 'boolean' ? enabled : undefined;
}

function filterMounts<T extends object>(
  mounts: T[] | undefined,
  availableNames: Set<string>,
  { matchFamily = false }: { matchFamily?: boolean } = {},
): T[] | undefined {
  if (mounts === undefined) return undefined;
  const filtered = mounts.filter(mount => {
    const name = mountName(mount);
    if (name === null) return false;
    if (availableNames.has(name)) return true;
    return matchFamily && availableNames.has(skillFamilyId(name));
  });
  return filtered.length === mounts.length ? mounts : filtered;
}

function skillAvailableKeys(skills: AgentSkill[]): Set<string> {
  const keys = new Set<string>();
  for (const skill of skills) {
    keys.add(skill.name);
    keys.add(skill.id);
    keys.add(skillFamilyId(skill.id));
  }
  return keys;
}

/** Chips render `name`. A post-turn mount stores the FQN there; swap in the catalog label. */
function labelSkillMounts(mounts: object[] | undefined, skills: readonly AgentSkill[]): object[] | undefined {
  if (mounts === undefined) return undefined;
  let changed = false;
  const next = mounts.map(mount => {
    const name = mountName(mount);
    const catalog = skills.find(skill => skill.id === name);
    if (catalog === undefined || name === catalog.name) return mount;
    changed = true;
    return { ...mount, id: catalog.id, name: catalog.name };
  });
  return changed ? next : mounts;
}

export function reconcileDraftSpecPreferences({
  agentSpec,
  models,
  skills,
  connectors,
  skillsEnabled,
  isAutoModelKept,
  replaceMissingModel,
}: {
  agentSpec: AgentSpec;
  models: ModelSelection[];
  skills: AgentSkill[];
  connectors: ConnectorState[];
  skillsEnabled: boolean | undefined;
  isAutoModelKept: boolean;
  /** False for a resumed chat: keep the saved model instead of rewriting it when the catalog no longer lists it. */
  replaceMissingModel?: boolean;
}): Partial<AgentSpec> {
  const update: Partial<AgentSpec> = {};
  const selectedModel = modelSelectionKey(agentSpec.model).trim();
  const modelAvailable =
    selectedModel === AUTO_MODEL ? isAutoModelKept : models.some(model => model.name === selectedModel);
  if (replaceMissingModel !== false && !modelAvailable) {
    const fallback = models[0];
    if (fallback !== undefined) {
      update.model = modelPatchWithReasoningEffort(
        fallback.name,
        modelParams(agentSpec.model),
        fallback.properties.reasoningEfforts,
      );
    }
  }

  const nextMcpServers = filterMounts(agentSpec.mcpServers, new Set(connectors.map(connector => connector.name)));
  if (nextMcpServers !== agentSpec.mcpServers) {
    update.mcpServers = nextMcpServers;
  }

  if (skillsEnabled === false) {
    // Only clear when there is something to clear — a fresh `[]` each call would
    // fail reference equality and loop `updateAgentSpec` forever.
    if (agentSpec.skills !== undefined && agentSpec.skills.length > 0) {
      update.skills = [];
    }
  } else {
    const nextSkills = labelSkillMounts(
      filterMounts(agentSpec.skills, skillAvailableKeys(skills), { matchFamily: true }),
      skills,
    );
    if (nextSkills !== agentSpec.skills) {
      update.skills = nextSkills;
    }
  }

  return update;
}

export function reconcileDraftSandbox({
  agentSpec,
  sandboxEnabled,
  artifactsStatus,
  artifactsExplicitOff = false,
  editsStoredSpec = false,
  kind = 'agent',
}: {
  agentSpec: AgentSpec;
  sandboxEnabled: boolean | null | undefined;
  artifactsStatus?: NonNullable<AgentBuilderCapabilitiesResponse['data']['artifacts']>['status'] | undefined;
  /** User turned Artifacts off in New Chat. Not set when Artifacts were off only because no sandbox was available. */
  artifactsExplicitOff?: boolean;
  /** An existing chat keeps its stored artifacts value as-is; only its sandbox follows capabilities. */
  editsStoredSpec?: boolean;
  kind?: DraftPreferenceKind;
}): Partial<AgentSpec> {
  if (kind === 'chat') {
    if (sandboxEnabled == null) return {};
    const current = readDraftSandboxEnabled(agentSpec);
    const sandboxInSync = sandboxEnabled ? current === true : current !== true;
    // When a New Chat has a sandbox and the tenant supports artifacts, we turn them on unless the user opted out.
    const wantArtifacts = sandboxEnabled && artifactsStatus === 'enabled' && !artifactsExplicitOff;
    const artifactsInSync = editsStoredSpec || (agentSpec.config?.artifacts?.enabled === true) === wantArtifacts;
    if (sandboxInSync && artifactsInSync) return {};
    return {
      config: {
        ...agentSpec.config,
        ...(sandboxInSync ? {} : { sandbox: { ...agentSpec.config?.sandbox, enabled: sandboxEnabled } }),
        ...(editsStoredSpec ? {} : { artifacts: { enabled: wantArtifacts } }),
      },
    };
  }

  const nextSpec = withCapabilitiesSandbox(agentSpec, sandboxEnabled);
  return nextSpec === agentSpec ? {} : { config: nextSpec.config };
}

export function reconcileDraftWebSearch({
  agentSpec,
  webSearchEnabled,
  previousWebSearchEnabled,
  explicitOff = false,
  kind = 'agent',
}: {
  agentSpec: AgentSpec;
  webSearchEnabled: boolean | null | undefined;
  previousWebSearchEnabled?: boolean | null | undefined;
  explicitOff?: boolean;
  kind?: DraftPreferenceKind;
}): Partial<AgentSpec> {
  const recovered = recoverWebSearchAfterCapabilityAvailable({
    spec: agentSpec,
    previousWebSearchEnabled,
    webSearchEnabled,
    explicitOff,
    kind,
  });
  const nextSpec = withCapabilitiesWebSearch({ spec: recovered, webSearchEnabled, kind });
  return nextSpec === agentSpec ? {} : { config: nextSpec.config };
}

/**
 * When the shell mounts before capabilities resolve, a new draft still holds the pre-capability seed.
 * Send stays blocked while the bridge has web search, artifacts, memory, or Auto left to apply, so the
 * first createSession does not freeze that seed. It calls the bridge's reconcilers with the same inputs.
 */
export function newDraftCapabilityDefaultsPending({
  agentSpec,
  capabilities,
  capabilitiesSettled,
  preferenceKind,
  previousWebSearchEnabled,
  previousMemoryEnabled,
}: {
  agentSpec: AgentSpec | null | undefined;
  capabilities: AgentBuilderCapabilitiesResponse['data'] | null;
  capabilitiesSettled: boolean;
  preferenceKind: DraftPreferenceKind;
  /** When web search returns from unavailable, the draft may hold a leftover off the bridge will recover. */
  previousWebSearchEnabled?: boolean | null | undefined;
  /** When memory returns from unavailable, the draft may hold a leftover off the bridge will recover. */
  previousMemoryEnabled?: boolean | null | undefined;
}): boolean {
  if (!capabilitiesSettled) return true;
  if (capabilities == null || agentSpec == null) return false;

  const sandboxUpdate = reconcileDraftSandbox({
    agentSpec,
    sandboxEnabled: capabilities.sandbox.enabled,
    artifactsStatus: capabilities.artifacts?.status,
    artifactsExplicitOff: persistedArtifactsEnabled() === false,
    kind: preferenceKind,
  });
  if (Object.keys(sandboxUpdate).length > 0) return true;

  const webSearchUpdate = reconcileDraftWebSearch({
    agentSpec,
    webSearchEnabled: capabilities.webSearch?.enabled,
    previousWebSearchEnabled,
    explicitOff: persistedWebSearchEnabled(preferenceKind) === false,
    kind: preferenceKind,
  });
  if (Object.keys(webSearchUpdate).length > 0) return true;

  // Same inputs as the bridge's memory effect: only New Agent has a stored memory choice to honor.
  const memoryUpdate = reconcileDraftMemory({
    agentSpec,
    memoryEnabled: capabilities.memory?.enabled ?? false,
    previousMemoryEnabled,
    explicitOff: preferenceKind === 'agent' && persistedMemoryEnabled() === false,
  });
  if (Object.keys(memoryUpdate).length > 0) return true;

  return (
    preferenceKind === 'chat' &&
    capabilities.autoModelRouting.status === 'enabled' &&
    chatAutoModelDefaultPending() &&
    agentSpec.model.type !== 'auto'
  );
}

/**
 * Available → default on when absent; an explicit toggle is kept, and an off left over from an
 * outage is recovered (see `recoverMemoryAfterCapabilityAvailable`). Unavailable memory that is on
 * is cleared so save can't 422 while the Memory row is hidden.
 */
export function reconcileDraftMemory({
  agentSpec,
  memoryEnabled,
  previousMemoryEnabled,
  explicitOff = false,
}: {
  agentSpec: AgentSpec;
  memoryEnabled: boolean | null | undefined;
  previousMemoryEnabled?: boolean | null | undefined;
  explicitOff?: boolean;
}): Partial<AgentSpec> {
  const recovered = recoverMemoryAfterCapabilityAvailable({
    spec: agentSpec,
    previousMemoryEnabled,
    memoryEnabled,
    explicitOff,
  });
  const nextSpec = withCapabilitiesMemory({ spec: recovered, memoryEnabled });
  return nextSpec === agentSpec ? {} : { config: nextSpec.config };
}

/**
 * Mirrors plain-draft composer choices into the shell seed and removes catalog
 * entries that disappeared since those choices were stored.
 * New Chat and New Agent keep separate seeds; chat persists only the web-search,
 * TrueForge, and artifacts toggles among runtime config fields.
 */
export function DraftSpecPreferenceBridge() {
  const { mode, pendingSessionId, rememberDraftSpec } = useShellMode();
  const { agentSpec, draftSessionId, isSpecLoading } = useTrueForgeAgentSpec();
  const updateAgentSpec = useTrueForgeUpdateAgentSpec();
  const capabilities = useServerCapabilities();
  const sandboxEnabled = capabilities?.sandbox.enabled;
  const artifactsStatus = capabilities?.artifacts?.status;
  const webSearchEnabled = capabilities?.webSearch?.enabled;
  // Capabilities omit memory when no provider is configured, which means unavailable.
  const memoryEnabled = capabilities == null ? undefined : (capabilities.memory?.enabled ?? false);
  const isAutoModelKept = keepsAutoModel(capabilities);
  const prevWebSearchEnabledRef = useRef(webSearchEnabled);
  const prevMemoryEnabledRef = useRef(memoryEnabled);
  const { models, skills, connectors, loaded, error, ensureLoaded } = useDraftCatalog();
  const isMutableDraft = mode.status === 'active' && mode.isMutable && pendingSessionId == null;
  const boundAgentId = mode.status === 'active' ? mode.agentId : undefined;
  const isPlainDraft = isMutableDraft && boundAgentId == null;
  // While a history session's stored spec is loading, agentSpec is still the New Chat
  // seed — do not reconcile/PATCH that seed onto the resumed session.
  const canReconcileLiveSpec = !isSpecLoading;
  const preferenceKind = mode.status === 'active' && mode.isMutable && mode.isCreateAgent ? 'agent' : 'chat';
  // An existing chat or a saved agent keeps the web search it was stored with, matching
  // the server: the tenant switch gates turning web search on, not keeping it on.
  const editsStoredSpec = preferenceKind === 'chat' ? draftSessionId != null : boundAgentId != null;
  const previousModelNameRef = useRef<string | null>(null);
  // When storage can't persist the marker, this stops the switch from re-forcing Auto over later picks.
  const autoModelDefaultAppliedRef = useRef(false);
  useEffect(() => {
    if (isPlainDraft) ensureLoaded();
  }, [ensureLoaded, isPlainDraft]);

  useEffect(() => {
    if (!isMutableDraft) {
      previousModelNameRef.current = null;
      return;
    }
    const selected = models.find(model => model.name === (agentSpec && fixedModelName(agentSpec.model)));
    if (agentSpec == null || selected === undefined) return;
    const previousName = previousModelNameRef.current;
    previousModelNameRef.current = selected.name;
    // Clear a sticky effort only when the selection changes onto a model with no efforts.
    // An effort set while staying on the current model is explicit.
    if (!canReconcileLiveSpec || updateAgentSpec == null) return;
    if (previousName === null || previousName === selected.name) return;
    if (
      hasReasoningEfforts(selected.properties.reasoningEfforts) ||
      modelParams(agentSpec.model)?.reasoningEffort === undefined
    ) {
      return;
    }
    updateAgentSpec({
      model: modelPatchWithReasoningEffort(selected.name, modelParams(agentSpec.model), undefined),
    });
  }, [agentSpec, canReconcileLiveSpec, isMutableDraft, models, updateAgentSpec]);

  useEffect(() => {
    if (isPlainDraft && canReconcileLiveSpec && agentSpec != null) {
      rememberDraftSpec(agentSpec, preferenceKind, { editsStoredSpec });
    }
  }, [agentSpec, canReconcileLiveSpec, editsStoredSpec, isPlainDraft, preferenceKind, rememberDraftSpec]);

  useEffect(() => {
    // New Chat mirrors capabilities onto the live draft; New Agent only disables when unavailable.
    if (!isPlainDraft || !canReconcileLiveSpec || agentSpec == null || updateAgentSpec == null) return;
    const update = reconcileDraftSandbox({
      agentSpec,
      sandboxEnabled,
      artifactsStatus,
      artifactsExplicitOff: persistedArtifactsEnabled() === false,
      editsStoredSpec,
      kind: preferenceKind,
    });
    if (Object.keys(update).length > 0) {
      updateAgentSpec(update);
    }
  }, [
    agentSpec,
    artifactsStatus,
    canReconcileLiveSpec,
    editsStoredSpec,
    isPlainDraft,
    preferenceKind,
    sandboxEnabled,
    updateAgentSpec,
  ]);

  useEffect(() => {
    const previousMemoryEnabled = prevMemoryEnabledRef.current;
    prevMemoryEnabledRef.current = memoryEnabled;
    // Apply to New Chat and New Agent drafts, never to a stored spec.
    if (!isMutableDraft || editsStoredSpec || !canReconcileLiveSpec || agentSpec == null || updateAgentSpec == null) {
      return;
    }
    const update = reconcileDraftMemory({
      agentSpec,
      memoryEnabled,
      previousMemoryEnabled,
      explicitOff: preferenceKind === 'agent' && persistedMemoryEnabled() === false,
    });
    if (Object.keys(update).length > 0) {
      updateAgentSpec(update);
    }
  }, [
    agentSpec,
    canReconcileLiveSpec,
    editsStoredSpec,
    isMutableDraft,
    memoryEnabled,
    preferenceKind,
    updateAgentSpec,
  ]);

  useEffect(() => {
    // Apply to New Chat / New Agent drafts, never to a spec that is already stored.
    // Available → default on when absent; unavailable → force off. Explicit toggles are preserved.
    // Force-off recovery is only for plain drafts, and only when no choice was stored.
    const previousWebSearchEnabled = prevWebSearchEnabledRef.current;
    prevWebSearchEnabledRef.current = webSearchEnabled;
    if (!isMutableDraft || editsStoredSpec || !canReconcileLiveSpec || agentSpec == null || updateAgentSpec == null) {
      return;
    }
    const update = reconcileDraftWebSearch({
      agentSpec,
      webSearchEnabled,
      previousWebSearchEnabled: isPlainDraft ? previousWebSearchEnabled : undefined,
      explicitOff: isPlainDraft && persistedWebSearchEnabled(preferenceKind) === false,
      kind: preferenceKind,
    });
    if (Object.keys(update).length > 0) {
      updateAgentSpec(update);
    }
  }, [
    agentSpec,
    canReconcileLiveSpec,
    editsStoredSpec,
    isMutableDraft,
    isPlainDraft,
    preferenceKind,
    webSearchEnabled,
    updateAgentSpec,
  ]);

  useEffect(() => {
    // One-time: the first time Auto is enabled for this user, switch the New Chat draft to it.
    if (!isPlainDraft || preferenceKind !== 'chat' || editsStoredSpec) return;
    if (!canReconcileLiveSpec || agentSpec == null || updateAgentSpec == null) return;
    if (capabilities?.autoModelRouting.status !== 'enabled' || autoModelDefaultAppliedRef.current) return;
    if (!chatAutoModelDefaultPending()) return;
    autoModelDefaultAppliedRef.current = true;
    markChatAutoModelDefaulted(agentSpec);
    if (agentSpec.model.type !== 'auto') {
      updateAgentSpec({ model: AUTO_MODEL_PATCH });
    }
  }, [
    agentSpec,
    canReconcileLiveSpec,
    capabilities?.autoModelRouting.status,
    editsStoredSpec,
    isPlainDraft,
    preferenceKind,
    updateAgentSpec,
  ]);

  useEffect(() => {
    if (
      !isPlainDraft ||
      !canReconcileLiveSpec ||
      agentSpec == null ||
      updateAgentSpec == null ||
      !loaded ||
      error != null
    ) {
      return;
    }

    const update = reconcileDraftSpecPreferences({
      agentSpec,
      models,
      skills,
      connectors,
      skillsEnabled: capabilities?.skill.enabled,
      isAutoModelKept,
      // Opening a saved chat must not PATCH a new model onto it. New Chat still fills a missing name.
      replaceMissingModel: !(preferenceKind === 'chat' && draftSessionId != null),
    });
    if (Object.keys(update).length > 0) {
      updateAgentSpec(update);
    }
  }, [
    agentSpec,
    canReconcileLiveSpec,
    capabilities?.skill.enabled,
    connectors,
    draftSessionId,
    error,
    isPlainDraft,
    isAutoModelKept,
    loaded,
    models,
    preferenceKind,
    skills,
    updateAgentSpec,
  ]);

  return null;
}
