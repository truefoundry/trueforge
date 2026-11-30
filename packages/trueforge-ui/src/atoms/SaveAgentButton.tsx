'use client';

import {
  useTrueForgeAdoptAgentSpec,
  useTrueForgeAgentSpec,
  useTrueForgeFlushAgentSpec,
} from '@truefoundry/trueforge-assistant-ui-runtime';
import { useRef, useState } from 'react';

import { useToasterOptional } from '../containers/ToasterContainer.js';
import { useCanCreateAgent } from '../hooks/useCanCreateAgent.js';
import { useSaveAgentVisible } from '../hooks/useChatChromeActionsVisible.js';
import { useResourcePermissions } from '../hooks/useResourcePermissions.js';
import { Icon } from '../icons/Icon.js';
import { useOptionalServer } from '../server/ServerContext.js';
import { useOptionalShellMode } from '../server/ShellModeContext.js';
import type { AgentSpec } from '../server/types.js';
import { useSlot } from '../theme/SlotsProvider.js';
import { getErrorMessage } from '../utils/getErrorMessage.js';
import { useOptionalAgentConfigInstructions } from './draft/AgentConfigInstructionsContext.js';
import { modelSelectionKey } from './draft/autoModel.js';
import { cloneAgentSpec } from './lib/cloneAgentSpec.js';
import { Button } from './primitives/Button.js';
import { SideDrawer } from './primitives/SideDrawer.js';

const NO_CREATE_AGENT_PERMISSION_MESSAGE = 'No permission to create agents';

type SaveIntent = 'create' | 'update';

export type SaveAgentButtonProps = {
  disabled?: boolean;
  className?: string;
  children?: string;
  /** Unsynced drawer instructions to overlay onto the latest runtime spec. */
  instructionsOverride?: string;
};

export function SaveAgentButton({
  disabled = false,
  className,
  children = 'Save Agent',
  instructionsOverride,
}: SaveAgentButtonProps) {
  return (
    <SaveAgentButtonContent disabled={disabled} className={className} instructionsOverride={instructionsOverride}>
      {children}
    </SaveAgentButtonContent>
  );
}

function SaveAgentButtonContent({
  disabled,
  className,
  children,
  instructionsOverride,
}: {
  disabled: boolean;
  className?: string;
  children: string;
  instructionsOverride?: string;
}) {
  const { agentSpec, draftSessionId } = useTrueForgeAgentSpec();
  const agentSpecRef = useRef(agentSpec);
  agentSpecRef.current = agentSpec;
  const flushAgentSpec = useTrueForgeFlushAgentSpec();
  const adoptAgentSpec = useTrueForgeAdoptAgentSpec();
  const builder = useOptionalServer();
  const shell = useOptionalShellMode();
  const toaster = useToasterOptional();
  const agentId = shell?.mode.status === 'active' ? shell.mode.agentId : undefined;
  const { allows } = useResourcePermissions({
    resourceType: 'agent',
    resourceIds: agentId == null ? [] : [agentId],
  });
  const canManageAgent = allows(agentId, 'MANAGE');
  const { canCreateAgent, loading: createAgentPermissionLoading } = useCanCreateAgent();
  const configInstructions = useOptionalAgentConfigInstructions();
  const SaveAgentForm = useSlot('SaveAgentForm');
  const PermissionGuard = useSlot('PermissionGuard');
  const visible = useSaveAgentVisible();
  const [open, setOpen] = useState(false);
  const [intent, setIntent] = useState<SaveIntent>('create');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [draftSpec, setDraftSpec] = useState<AgentSpec | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isUpdateMode = shell?.mode.status === 'active' && shell.mode.isMutable && shell.mode.agentId !== undefined;
  const canCreate = canCreateAgent && !createAgentPermissionLoading;
  const canTrigger = isUpdateMode ? canManageAgent : canCreate;

  const close = () => {
    if (saving) return;
    setOpen(false);
    setDescription('');
    setDraftSpec(null);
    setError(null);
  };

  const show = async () => {
    if (agentSpecRef.current === null || builder === null) return;
    if (isUpdateMode ? !canManageAgent : !canCreate) return;
    setError(null);
    configInstructions?.flush();
    await flushAgentSpec();
    const flushedAgentSpec = agentSpecRef.current;
    if (flushedAgentSpec === null) return;
    const instructionsDraft = instructionsOverride ?? configInstructions?.draft;
    const latestAgentSpec =
      instructionsDraft === undefined ? flushedAgentSpec : { ...flushedAgentSpec, instructions: instructionsDraft };
    const currentName = shell?.mode.status === 'active' ? (shell.mode.agentName ?? shell.mode.agentId ?? '') : '';
    setIntent(isUpdateMode ? 'update' : 'create');
    setName(currentName);
    setDescription(currentName && shell?.mode.status === 'active' ? (shell.mode.description ?? '') : '');
    setDraftSpec(cloneAgentSpec(latestAgentSpec));
    setOpen(true);
  };

  const save = async () => {
    if (builder === null || draftSpec === null) return;
    if (intent === 'update' ? !canManageAgent : !canCreate) return;
    const normalizedName = name.trim();
    if (!normalizedName || !modelSelectionKey(draftSpec.model).trim()) return;
    const normalizedDescription = description.trim();
    if (!normalizedDescription) return;
    setSaving(true);
    setError(null);
    try {
      const result = await builder.saveAgent({
        agentName: normalizedName,
        ...(normalizedDescription ? { description: normalizedDescription } : {}),
        agentSpec: draftSpec,
        intent,
        sessionId: draftSessionId,
      });
      adoptAgentSpec({ agentSpec: draftSpec, updatedAt: result.sessionUpdatedAt });
      shell?.bindMutableAgent({
        agentId: result.agentId ?? normalizedName,
        agentName: normalizedName,
        ...(normalizedDescription ? { description: normalizedDescription } : {}),
        agentSpec: draftSpec,
      });
      shell?.invalidateAgentsList();
      // Close before toasting so the stack is not remounted out of the open drawer.
      setOpen(false);
      setDescription('');
      setDraftSpec(null);
      const successTitle = intent === 'create' ? 'Agent created' : 'Agent updated';
      const successDescription =
        intent === 'create' ? `Created “${normalizedName}”.` : `Saved changes to “${normalizedName}”.`;
      window.setTimeout(() => {
        toaster?.showSuccess({ title: successTitle, description: successDescription });
      }, 0);
    } catch (caught) {
      setError(getErrorMessage(caught, 'Could not save agent'));
    } finally {
      setSaving(false);
    }
  };

  const triggerLabel = isUpdateMode && children === 'Save Agent' ? 'Update Agent' : children;

  if (!visible) return null;

  return (
    <>
      <PermissionGuard
        allowed={canTrigger}
        deniedMessage={isUpdateMode ? undefined : NO_CREATE_AGENT_PERMISSION_MESSAGE}
      >
        <Button.Primary
          type="button"
          size="large"
          disabled={disabled || builder === null || agentSpec === null}
          className={className}
          onClick={() => void show()}
        >
          <Icon name="save" className="size-3.5" />
          {triggerLabel}
        </Button.Primary>
      </PermissionGuard>

      <SideDrawer
        open={open}
        onOpenChange={next => !next && close()}
        title={intent === 'create' ? 'Save agent' : 'Update agent'}
        anchor="right"
        size="md"
        aria-label={intent === 'create' ? 'Save agent' : 'Update agent'}
      >
        {draftSpec ? (
          <SaveAgentForm
            intent={intent}
            name={name}
            description={description}
            spec={draftSpec}
            saving={saving}
            error={error}
            onNameChange={setName}
            onDescriptionChange={setDescription}
            onCancel={close}
            onSave={() => void save()}
          />
        ) : null}
      </SideDrawer>
    </>
  );
}

declare module '../theme/SlotsProvider.js' {
  interface AtomSlots {
    SaveAgentButton: typeof SaveAgentButton;
  }
}
