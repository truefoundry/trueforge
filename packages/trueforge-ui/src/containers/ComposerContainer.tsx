'use client';

import { ComposerPrimitive, useAui, useAuiState } from '@assistant-ui/react';
import { useTrueForgeAgentSpec, useTrueForgeCancel } from '@truefoundry/trueforge-assistant-ui-runtime';
import { useEffect, useLayoutEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent } from 'react';

import { useTrackAnalytics } from '../analytics/AnalyticsProvider.js';
import { AnalyticsEvents } from '../analytics/events.js';
import { withSessionProps } from '../analytics/sessionProps.js';
import { isCatalogModelAvailable, keepsAutoModel, modelSelectionKey } from '../atoms/draft/autoModel.js';
import { DraftCatalogProvider, useDraftCatalog } from '../atoms/draft/DraftCatalogProvider.js';
import { newDraftCapabilityDefaultsPending } from '../atoms/draft/DraftSpecPreferenceBridge.js';
import { useResolveDraftSandboxEnvironment } from '../atoms/environments/useResolveDraftSandboxEnvironment.js';
import { PASTE_ATTACHMENT_MIN_CHARS, PASTED_TEXT_FILENAME_PREFIX } from '../constants/attachments.js';
import { useComposerBusyState } from '../hooks/useComposerBusyState.js';
import { useComposerPauseView } from '../hooks/useComposerPauseView.js';
import { useActiveSessionCanManage } from '../hooks/useResourcePermissions.js';
import { useServerCapabilities, useServerCapabilitiesSettled } from '../server/ServerContext.js';
import { useOptionalShellMode } from '../server/ShellModeContext.js';
import { SlotsProvider, useSlot, useSlotIsDefault } from '../theme/SlotsProvider.js';
import { takeComposerDraftHandoff } from '../utils/composerDraftHandoff.js';
import { partitionDroppedFiles } from '../utils/partitionDroppedFiles.js';
import { ApprovalNavContainer } from './ApprovalNavContainer.js';
import { AskUserContainer } from './AskUserContainer.js';
import { ComposerAttachmentsContainer } from './AttachmentsContainer.js';
import { ComposerAssistantAgentsPickerContainer } from './ComposerAssistantAgentsPickerContainer.js';
import { CustomActionContainer } from './CustomActionContainer.js';
import { McpAuthContainer } from './McpAuthContainer.js';
import { useToasterOptional } from './ToasterContainer.js';

export type ComposerContainerProps = {
  placeholder?: string;
};

export function canSubmitComposer({
  disabled,
  hasText,
  hasAttachments,
  requiresModel,
  hasModel,
  isBlocked = false,
}: {
  disabled: boolean;
  hasText: boolean;
  hasAttachments: boolean;
  requiresModel: boolean;
  hasModel: boolean;
  isBlocked?: boolean;
}): boolean {
  return !disabled && !isBlocked && (hasText || hasAttachments) && (!requiresModel || hasModel);
}

let pastedTextCount = 0;

function ComposerBody({
  placeholder,
  connectedToBanner = false,
  sendBlockedReason,
}: {
  placeholder: string;
  /** Flatten top radius/border so pause chrome sits flush above. */
  connectedToBanner?: boolean;
  sendBlockedReason?: string;
}) {
  const ComposerShell = useSlot('ComposerShell');
  const aui = useAui();
  const shell = useOptionalShellMode();
  useLayoutEffect(() => {
    // This happens when Assistant / a saved agent is selected and the runtime remounts with an empty composer.
    const text = takeComposerDraftHandoff();
    if (text != null) aui.composer().setText(text);
  }, [aui]);
  const track = useTrackAnalytics();
  const sessionId = useAuiState(s => s.threadListItem.remoteId);
  const hasText = useAuiState(s => s.composer.text.trim().length > 0);
  const attachmentCount = useAuiState(s => s.composer.attachments.length);
  const hasAttachments = attachmentCount > 0;
  const hasContent = hasText || hasAttachments;
  const { agentSpec } = useTrueForgeAgentSpec();
  // Named (immutable) agents use a server-side model; only draft/mutable composers pick one here.
  const requiresModel = shell == null || (shell.mode.status === 'active' && shell.mode.isMutable);
  const hasModel = Boolean(agentSpec && modelSelectionKey(agentSpec.model).trim());
  const { isBusy, send, resetBusy } = useComposerBusyState();
  const canManageSession = useActiveSessionCanManage();
  const cancel = useTrueForgeCancel();
  const toaster = useToasterOptional();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isCancelling, setIsCancelling] = useState(false);
  const cancellingRef = useRef(false);
  // Running/pause no longer lock the input — only session permissions do.
  const disabled = !canManageSession;
  const canSubmit = canSubmitComposer({
    disabled,
    hasText,
    hasAttachments,
    requiresModel,
    hasModel,
    isBlocked: sendBlockedReason != null,
  });
  const shellAgent =
    shell?.mode.status === 'active' ? { agentId: shell.mode.agentId, agentName: shell.mode.agentName } : {};
  const submit = () => {
    if (!canSubmit) return;
    // Do not cancelSession here; sendTurn detaches the prior client stream.
    track(
      AnalyticsEvents.Message.SENT,
      withSessionProps(
        {
          has_text: hasText,
          has_attachments: hasAttachments,
          attachment_count: attachmentCount,
          requires_model: requiresModel,
          model: agentSpec ? modelSelectionKey(agentSpec.model) : undefined,
        },
        { sessionId, ...shellAgent },
      ),
    );
    send(() => aui.composer().send());
  };

  // assistant-ui blocks Enter while the thread is running without queue support.
  // Intercept before the primitive handler so Send can supersede a running turn.
  const onInputKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
    if (!canSubmit) return;
    event.preventDefault();
    submit();
  };

  // When a huge text is pasted, we stage it as a text/plain attachment so the textarea stays usable.
  const onInputPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    if (event.clipboardData.files.length > 0) return;
    const text = event.clipboardData.getData('text/plain');
    if (text.length <= PASTE_ATTACHMENT_MIN_CHARS) return;
    event.preventDefault();
    pastedTextCount += 1;
    const file = new File([text], `${PASTED_TEXT_FILENAME_PREFIX}${String(pastedTextCount)}.txt`, {
      type: 'text/plain',
    });
    void aui
      .composer()
      .addAttachment(file)
      .catch((error: unknown) => {
        toaster?.showError(error);
      });
  };

  return (
    <>
      <input
        ref={fileInputRef}
        type="file"
        multiple
        hidden
        onChange={event => {
          const files = event.target.files;
          if (files) {
            track(
              AnalyticsEvents.Attachment.PICKED,
              withSessionProps({ file_count: files.length }, { sessionId, ...shellAgent }),
            );
            for (const file of files) {
              void aui
                .composer()
                .addAttachment(file)
                .catch((error: unknown) => {
                  toaster?.showError(error);
                });
            }
          }
          event.target.value = '';
        }}
      />
      <ComposerPrimitive.AttachmentDropzone
        disabled={disabled}
        data-slot="aui_composer-attachment-dropzone"
        className="w-full rounded-[0.75rem] transition-[box-shadow] data-[dragging=true]:ring-focus-ring/20 data-[dragging=true]:ring-3"
        onDropCapture={event => {
          if (disabled) return;
          const dataTransfer = event.dataTransfer;
          if (dataTransfer == null) return;
          const { files, rejectedDirectoryCount } = partitionDroppedFiles(dataTransfer);
          if (rejectedDirectoryCount > 0) {
            toaster?.showError(new Error('Folders cannot be attached. Attach individual files instead.'));
          }
          // Do not preventDefault: the primitive clears drag state and adds files;
          // trueForgeAttachmentAdapter rejects directory File objects.
          if (files.length === 0) return;
          track(
            AnalyticsEvents.Attachment.PICKED,
            withSessionProps({ file_count: files.length }, { sessionId, ...shellAgent }),
          );
        }}
      >
        <ComposerPrimitive.Root
          data-slot="aui_composer-root"
          className="w-full"
          onSubmit={event => {
            // Suppresses the primitive's own send so submits route through the busy-state wrapper.
            event.preventDefault();
            submit();
          }}
        >
          <ComposerShell
            className={
              connectedToBanner
                ? // Banner owns the top accent; composer keeps its normal chrome without a shared blue frame.
                  'rounded-t-none border-t-0 focus-within:ring-0'
                : undefined
            }
            attachments={<ComposerAttachmentsContainer />}
            input={
              <ComposerPrimitive.Input
                data-slot="aui_composer-input"
                placeholder={placeholder}
                disabled={disabled}
                submitMode="enter"
                onKeyDown={onInputKeyDown}
                onPaste={onInputPaste}
                aria-label="Message input"
                className="text-text-primary placeholder:text-text-secondary/80 max-h-[10lh] min-h-10 w-full resize-none overflow-y-auto rounded-lg border-none bg-transparent px-1 py-1 text-base leading-normal shadow-none outline-none disabled:cursor-not-allowed"
              />
            }
            disabled={disabled}
            canSubmit={canSubmit}
            hasContent={hasContent}
            isRunning={isBusy}
            isCancelling={isCancelling}
            blockedReason={sendBlockedReason}
            onSubmit={submit}
            onCancel={
              canManageSession
                ? () => {
                    if (cancellingRef.current) return;
                    cancellingRef.current = true;
                    setIsCancelling(true);
                    track(AnalyticsEvents.Message.CANCELLED, withSessionProps(undefined, { sessionId, ...shellAgent }));
                    resetBusy();
                    void cancel()
                      .catch(() => undefined)
                      .finally(() => {
                        cancellingRef.current = false;
                        setIsCancelling(false);
                      });
                  }
                : undefined
            }
            onAttach={canManageSession ? () => fileInputRef.current?.click() : undefined}
          />
        </ComposerPrimitive.Root>
      </ComposerPrimitive.AttachmentDropzone>
    </>
  );
}

function MutableDraftComposer({
  placeholder,
  connectedToBanner = false,
}: {
  placeholder: string;
  connectedToBanner?: boolean;
}) {
  const { pending: sandboxPending } = useResolveDraftSandboxEnvironment();
  const { agentSpec, draftSessionId } = useTrueForgeAgentSpec();
  const { models, loaded, loading, modelsSettled } = useDraftCatalog();
  const capabilities = useServerCapabilities();
  const capabilitiesSettled = useServerCapabilitiesSettled();
  const shell = useOptionalShellMode();
  const preferenceKind =
    shell?.mode.status === 'active' && shell.mode.isMutable && shell.mode.isCreateAgent ? 'agent' : 'chat';
  const boundAgentId = shell?.mode.status === 'active' ? shell.mode.agentId : undefined;
  const webSearchEnabled = capabilities?.webSearch?.enabled;
  // Capabilities omit memory when no provider is configured, which means unavailable.
  const memoryEnabled = capabilities == null ? undefined : (capabilities.memory?.enabled ?? false);
  const previousWebSearchEnabledRef = useRef(webSearchEnabled);
  const previousMemoryEnabledRef = useRef(memoryEnabled);
  const previousWebSearchEnabled = previousWebSearchEnabledRef.current;
  const previousMemoryEnabled = previousMemoryEnabledRef.current;
  useEffect(() => {
    previousWebSearchEnabledRef.current = webSearchEnabled;
    previousMemoryEnabledRef.current = memoryEnabled;
  }, [webSearchEnabled, memoryEnabled]);
  const modelKey = agentSpec ? modelSelectionKey(agentSpec.model).trim() : '';
  const hasModel = modelKey.length > 0;
  // A saved chat can still name a model the catalog dropped. Send stays off until the user picks one,
  // instead of rewriting the spec (and PATCHing the session) on open.
  const modelUnavailable =
    modelsSettled &&
    models.length > 0 &&
    hasModel &&
    !isCatalogModelAvailable({
      modelKey,
      models,
      isAutoModelKept: keepsAutoModel(capabilities),
    });
  // When a new draft is created before capabilities land, its first createSession would freeze the
  // pre-capability seed, so send waits. A saved chat or bound agent keeps its stored values and never waits.
  const editsStoredSpec = preferenceKind === 'chat' ? draftSessionId != null : boundAgentId != null;
  const capabilityDefaultsPending =
    !editsStoredSpec &&
    shell?.pendingSessionId == null &&
    newDraftCapabilityDefaultsPending({
      agentSpec,
      capabilities,
      capabilitiesSettled,
      preferenceKind,
      previousWebSearchEnabled,
      previousMemoryEnabled,
    });
  const sendBlockedReason =
    !hasModel && (!loaded || loading)
      ? 'Loading models…'
      : modelUnavailable
        ? 'Select an available model'
        : capabilityDefaultsPending
          ? 'Loading capabilities…'
          : sandboxPending
            ? 'Loading environment…'
            : undefined;

  return (
    <ComposerBody
      placeholder={placeholder}
      connectedToBanner={connectedToBanner}
      sendBlockedReason={sendBlockedReason}
    />
  );
}

function ComposerWithOptionalDraft({
  placeholder,
  connectedToBanner = false,
}: {
  placeholder: string;
  connectedToBanner?: boolean;
}) {
  const shell = useOptionalShellMode();
  const parentLeftSection = useSlot('ComposerLeftSection');
  const parentRightSection = useSlot('ComposerRightSection');
  const usesDefaultLeftSection = useSlotIsDefault('ComposerLeftSection');
  const usesDefaultRightSection = useSlotIsDefault('ComposerRightSection');
  const DraftComposerLeftSection = useSlot('DraftComposerLeftSection');
  const DraftComposerRightSection = useSlot('DraftComposerRightSection');
  const canMutateSpec = shell?.mode.status === 'active' && shell.mode.isMutable;

  if (canMutateSpec) {
    return (
      <DraftCatalogProvider>
        <SlotsProvider
          overrides={{
            ComposerLeftSection: usesDefaultLeftSection ? DraftComposerLeftSection : parentLeftSection,
            ComposerRightSection: usesDefaultRightSection ? DraftComposerRightSection : parentRightSection,
          }}
        >
          <MutableDraftComposer placeholder={placeholder} connectedToBanner={connectedToBanner} />
        </SlotsProvider>
      </DraftCatalogProvider>
    );
  }

  return <ComposerBody placeholder={placeholder} connectedToBanner={connectedToBanner} />;
}

function ComposerWithAssistantPicker({
  placeholder,
  connectedToBanner = false,
}: {
  placeholder: string;
  connectedToBanner?: boolean;
}) {
  return (
    <div className="flex w-full flex-col gap-2">
      <ComposerAssistantAgentsPickerContainer />
      <ComposerWithOptionalDraft placeholder={placeholder} connectedToBanner={connectedToBanner} />
    </div>
  );
}

export function ComposerContainer({
  placeholder = 'Ask anything... (Shift+Enter for new line)',
}: ComposerContainerProps) {
  const pauseView = useComposerPauseView();
  const canManageSession = useActiveSessionCanManage();

  const pauseChrome =
    pauseView.kind === 'mcp' ? (
      <McpAuthContainer disabled={!canManageSession} />
    ) : pauseView.kind === 'custom' ? (
      <CustomActionContainer disabled={!canManageSession} />
    ) : pauseView.kind === 'ask-user' ? (
      <AskUserContainer disabled={!canManageSession} />
    ) : pauseView.kind === 'approval' ? (
      <ApprovalNavContainer />
    ) : null;

  if (pauseChrome == null) {
    return <ComposerWithAssistantPicker placeholder={placeholder} />;
  }

  // Pause stacks stay flush against the composer shell — do not insert the
  // Assistant/Agents picker between chrome and input (breaks connectedToBanner / -mt offsets).
  if (pauseView.kind === 'approval') {
    return (
      <div data-slot="aui_composer-pause" data-pause-kind={pauseView.kind} className="flex w-full flex-col">
        {pauseChrome}
        <ComposerWithOptionalDraft placeholder={placeholder} connectedToBanner />
      </div>
    );
  }

  if (pauseView.kind === 'mcp') {
    return (
      <div data-slot="aui_composer-pause" data-pause-kind={pauseView.kind} className="relative flex w-full flex-col">
        <div className="pb-2">{pauseChrome}</div>
        <div className="relative z-10 -mt-3">
          <ComposerWithOptionalDraft placeholder={placeholder} />
        </div>
      </div>
    );
  }

  return (
    <div data-slot="aui_composer-pause" data-pause-kind={pauseView.kind} className="flex w-full flex-col">
      {pauseChrome}
      <div className="relative z-10 -mt-1">
        <ComposerWithOptionalDraft placeholder={placeholder} />
      </div>
    </div>
  );
}
