'use client';

import { useEffect, useMemo, useState } from 'react';

import { isSettingsSectionEnabled } from '../../server/serverChrome.js';
import { useOptionalCatalogServer, useServerCapabilities } from '../../server/ServerContext.js';
import { useOptionalShellMode, type SettingsSection } from '../../server/ShellModeContext.js';
import type { AgentSkill } from '../../server/types.js';
import { DraftCatalogEmptyState } from './DraftCatalogEmptyState.js';
import { useDraftCatalog } from './DraftCatalogProvider.js';
import { CatalogRow, CatalogSearchField, RowNote, SectionHeading, type CatalogBulkToggle } from './DraftCatalogRow.js';
import type { DraftMount } from './draftMounts.js';
import { skillFamilyId, skillRepoName } from './SkillVersionSelector.js';

export type DraftSkillsPanelProps = {
  selected: DraftMount[];
  onToggleSkill: (skill: AgentSkill) => void;
  /** Adds or removes every skill in `skills` in one update. */
  onSetSkillsSelected: (change: { skills: AgentSkill[]; selected: boolean }) => void;
  /** Closes the enclosing menu before navigating to settings. */
  onClose: () => void;
};

export function DraftSkillsPanel({ selected, onToggleSkill, onSetSkillsSelected, onClose }: DraftSkillsPanelProps) {
  const { skills, loading, ensureLoaded } = useDraftCatalog();
  const capabilities = useServerCapabilities();
  const settingsCatalog = useOptionalCatalogServer();
  const shell = useOptionalShellMode();
  const [query, setQuery] = useState('');
  // Snapped on mount, same as the connectors panel, so toggles don't reorder rows mid-session.
  const [pinnedSkillIds] = useState(() => new Set(selected.map(m => skillFamilyId(m.id))));

  useEffect(() => {
    ensureLoaded();
  }, [ensureLoaded]);

  const skillsDisabled = capabilities?.skill.enabled !== true;
  const skillsDisabledReason = capabilities?.skill.reason;
  const needsSandbox = capabilities?.sandbox.enabled === false;
  const settings = capabilities?.settings;
  const canConfigureSkills =
    isSettingsSectionEnabled({ settings, section: 'skills' }) && settingsCatalog?.skillCatalog != null;
  const canConfigureSandbox =
    isSettingsSectionEnabled({ settings, section: 'sandboxProviders' }) && settingsCatalog?.sandboxCatalog != null;

  const needle = query.trim().toLowerCase();
  const filteredSkills = useMemo(() => {
    if (!needle) return skills;
    return skills.filter(
      skill =>
        skill.name.toLowerCase().includes(needle) ||
        (skillRepoName(skill)?.toLowerCase().includes(needle) ?? false) ||
        (skill.description?.toLowerCase().includes(needle) ?? false),
    );
  }, [skills, needle]);
  const pinnedSelectedSkills = filteredSkills.filter(s => pinnedSkillIds.has(skillFamilyId(s.id)));
  const pinnedAvailableSkills = filteredSkills.filter(s => !pinnedSkillIds.has(skillFamilyId(s.id)));

  const selectedFamilyIds = new Set(selected.map(m => skillFamilyId(m.id)));
  const selectedFilteredSkills = filteredSkills.filter(s => selectedFamilyIds.has(skillFamilyId(s.id)));
  // A disabled catalog cannot add skills, but already-mounted ones can still be cleared.
  const bulkSelectableSkills = skillsDisabled ? [] : filteredSkills;
  // Until capabilities load, `skillsDisabled` only means "unknown", so Select all stays hidden rather than clearing mounts.
  const showBulkAction = capabilities != null && (bulkSelectableSkills.length > 0 || selectedFilteredSkills.length > 0);
  const allSelected = filteredSkills.length > 0 && selectedFilteredSkills.length === filteredSkills.length;
  const someSelected = selectedFilteredSkills.length > 0;

  // With nothing addable (skills disabled), every addable skill is vacuously selected, so the click clears mounted ones.
  const deselecting = someSelected && bulkSelectableSkills.every(s => selectedFamilyIds.has(skillFamilyId(s.id)));

  const handleSelectAll = () => {
    onSetSkillsSelected(
      deselecting
        ? { skills: selectedFilteredSkills, selected: false }
        : { skills: bulkSelectableSkills, selected: true },
    );
  };

  const bulkToggle: CatalogBulkToggle | undefined = showBulkAction
    ? {
        label: 'Select all skills',
        checked: allSelected,
        indeterminate: someSelected && !allSelected,
        onToggle: handleSelectAll,
      }
    : undefined;

  const openSettings = (section: SettingsSection) => {
    onClose();
    shell?.setSettingsOpen(true, section);
  };

  const renderSkill = (skill: AgentSkill) => {
    const selectedMount = selected.find(mount => skillFamilyId(mount.id) === skillFamilyId(skill.id));
    const repoName = skillRepoName(skill);
    return (
      <CatalogRow
        key={skill.id}
        title={skill.name}
        description={skill.description}
        badge={
          repoName === undefined ? undefined : (
            <span className="bg-primary-button-bg/10 text-primary-button-bg shrink-0 rounded-full px-1.5 py-0.5 text-[0.625rem]">
              {repoName}
            </span>
          )
        }
        checked={selectedMount !== undefined}
        disabled={skillsDisabled && selectedMount === undefined}
        onToggle={() => onToggleSkill(skill)}
      />
    );
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col px-3 py-4">
      <CatalogSearchField value={query} onChange={setQuery} placeholder="Search skills..." />
      {skillsDisabled && skillsDisabledReason ? <RowNote>{skillsDisabledReason}</RowNote> : null}
      <div className="min-h-0 flex-1 overflow-y-auto">
        {pinnedSelectedSkills.length > 0 ? (
          <>
            <SectionHeading
              label="Selected"
              count={pinnedSelectedSkills.length}
              bulkToggle={pinnedAvailableSkills.length === 0 ? bulkToggle : undefined}
            />
            {pinnedSelectedSkills.map(renderSkill)}
          </>
        ) : null}
        {pinnedAvailableSkills.length > 0 ? (
          <>
            <SectionHeading label="Available" count={pinnedAvailableSkills.length} bulkToggle={bulkToggle} />
            {pinnedAvailableSkills.map(renderSkill)}
          </>
        ) : null}
        {filteredSkills.length === 0 ? (
          <DraftCatalogEmptyState
            loading={loading}
            emptyLabel="No skills"
            settingsTarget={needsSandbox ? 'a Sandbox' : 'Skills'}
            onOpenSettings={
              skills.length === 0 && shell && (needsSandbox ? canConfigureSandbox : canConfigureSkills)
                ? () => openSettings(needsSandbox ? 'sandbox' : 'skills')
                : undefined
            }
          />
        ) : null}
      </div>
    </div>
  );
}
