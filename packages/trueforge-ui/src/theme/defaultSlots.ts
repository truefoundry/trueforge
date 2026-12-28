import { lazy, type ComponentType } from 'react';
import { Accordion, AccordionDetails, AccordionSummary } from '../atoms/primitives/Accordion.js';

import { AgentStepsCard } from '../atoms/adapters/AgentStepsCardAdapter.js';
import { AskUserPrompt } from '../atoms/adapters/AskUserPromptAdapter.js';
import { ContextCompactionCard } from '../atoms/adapters/ContextCompactionCardAdapter.js';
import { McpAuthPrompt } from '../atoms/adapters/McpAuthPromptAdapter.js';
import { ReasoningCard } from '../atoms/adapters/ReasoningCardAdapter.js';
import { ThreadSwitchModelCard } from '../atoms/adapters/ThreadSwitchModelCardAdapter.js';

import { StepTree, StepTreeItem } from '../atoms/agent-chat/StepTree.js';
import { AgentCodeBlock } from '../atoms/agent-details/AgentCodeBlock.js';
import { AgentDetailsHeader } from '../atoms/agent-details/AgentDetailsHeader.js';
import { AgentDetailsPage } from '../atoms/agent-details/AgentDetailsPage.js';
import { AgentDetailsTabs } from '../atoms/agent-details/AgentDetailsTabs.js';
import { AgentDetailsUnavailable } from '../atoms/agent-details/AgentDetailsUnavailable.js';
import { AgentMetricCard } from '../atoms/agent-details/AgentMetricCard.js';
import { AgentMetricsTimeRangeFilter } from '../atoms/agent-details/AgentMetricsTimeRangeFilter.js';
import { AgentMetricStatistics, AgentMetricsView } from '../atoms/agent-details/AgentMetricsView.js';
import { AgentOverviewCard } from '../atoms/agent-details/AgentOverviewCard.js';
import { AgentOverviewChannelCard } from '../atoms/agent-details/AgentOverviewChannelCard.js';
import { AgentSessionDetailHeader } from '../atoms/agent-details/AgentSessionDetailHeader.js';
import { AgentSessionListRow } from '../atoms/agent-details/AgentSessionListRow.js';
import { AgentSessionMetricsStrip } from '../atoms/agent-details/AgentSessionMetricsStrip.js';
import { AgentSessionsFilters } from '../atoms/agent-details/AgentSessionsFilters.js';
import { AgentSessionTurnHeader } from '../atoms/agent-details/AgentSessionTurnHeader.js';
import { SessionsPage } from '../atoms/agent-details/SessionsPage.js';
import type {
  AgentCodeSnippetsProps,
  AgentMetricChartProps,
  AgentOverviewProps,
  AgentSessionEventTimelineChartProps,
  AgentSessionEventTimelineProps,
  AgentSessionsProps,
} from '../atoms/agent-details/types.js';
import { AgentLibraryChannelCell } from '../atoms/AgentLibraryChannelCell.js';
import { AgentLibraryUsageCells } from '../atoms/AgentLibraryUsage.js';
import { AgentSearchListPanel } from '../atoms/AgentSearchListPanel.js';
import { AgentLibraryRow, AgentsLibrary } from '../atoms/AgentsLibrary.js';
import { AgentsLibraryButton } from '../atoms/AgentsLibraryButton.js';
import { AgentUnsavedChangesStatus } from '../atoms/AgentUnsavedChangesStatus.js';
import { ApprovalNavBanner } from '../atoms/ApprovalNavBanner.js';
import type { ArtifactsPageProps } from '../atoms/artifacts/ArtifactsPage.js';
import { ComposerArtifactsPanel } from '../atoms/artifacts/ComposerArtifactsPanel.js';
import { PushArtifactResult } from '../atoms/artifacts/PushArtifactResult.js';
import { SessionArtifactsCard } from '../atoms/artifacts/SessionArtifactsCard.js';
import { SessionArtifactsDrawer } from '../atoms/artifacts/SessionArtifactsDrawer.js';
import { SessionArtifactsToggleButton } from '../atoms/artifacts/SessionArtifactsToggleButton.js';
import { ShareArtifactDialog } from '../atoms/artifacts/ShareArtifactDialog.js';
import { ArtifactsButton } from '../atoms/ArtifactsButton.js';
import { AssistantMessageBubble } from '../atoms/AssistantMessageBubble.js';
import { AttachmentCard } from '../atoms/AttachmentCard.js';
import { AttachmentPickerButton } from '../atoms/AttachmentPickerButton.js';
import { AttachmentPreviewDialog } from '../atoms/AttachmentPreviewDialog.js';
import { AutoAvailableCard } from '../atoms/autoAvailable/AutoAvailableCard.js';
import { ChannelFormDrawer } from '../atoms/channels/ChannelFormDrawer.js';
import { ChannelFormFields } from '../atoms/channels/ChannelFormFields.js';
import type { ChannelsPageProps } from '../atoms/channels/ChannelsPage.js';
import { ChannelStatusBadge } from '../atoms/channels/ChannelStatusBadge.js';
import { ChatFileDownload } from '../atoms/ChatFileDownload.js';
import { ChatHistorySearchButton } from '../atoms/ChatHistorySearchButton.js';
import { ClearChatButton } from '../atoms/ClearChatButton.js';
import { CodeEditor } from '../atoms/CodeEditor.js';
import { CodeModeCallsCard } from '../atoms/CodeModeCallsCard.js';
import { ComposerAssistantAgentsPicker } from '../atoms/ComposerAssistantAgentsPicker.js';
import { ComposerLeftSection, ComposerRightSection, ComposerSendButton } from '../atoms/ComposerSections.js';
import { ComposerShell } from '../atoms/ComposerShell.js';
import { AgentConfigEditors } from '../atoms/draft/AgentConfigEditors.js';
import { AgentConfigPanel, AgentConfigSection } from '../atoms/draft/AgentConfigPanel.js';
import { AgentCustomParametersEditor } from '../atoms/draft/AgentCustomParametersEditor.js';
import { AgentInstructionsDrawer } from '../atoms/draft/AgentInstructionsDrawer.js';
import { AgentMcpEditorContent } from '../atoms/draft/AgentMcpEditorContent.js';
import { AgentModelConfigModal } from '../atoms/draft/AgentModelConfigModal.js';
import { AgentModelEditorContent } from '../atoms/draft/AgentModelEditorContent.js';
import { AgentModelSettingsContent } from '../atoms/draft/AgentModelSettingsContent.js';
import { AgentResourceConfigModal } from '../atoms/draft/AgentResourceConfigModal.js';
import { AgentResourceEditorContent } from '../atoms/draft/AgentResourceEditorContent.js';
import { AgentRuntimeConfigDrawer } from '../atoms/draft/AgentRuntimeConfigDrawer.js';
import { AgentRuntimeConfigFields } from '../atoms/draft/AgentRuntimeConfigFields.js';
import { AgentRuntimeEditorContent } from '../atoms/draft/AgentRuntimeEditorContent.js';
import { AgentSkillsEditorContent } from '../atoms/draft/AgentSkillsEditorContent.js';
import { AgentSkillsHeaderActionSlot } from '../atoms/draft/AgentSkillsHeaderActionSlot.js';
import { AutoModelCandidatesPanel } from '../atoms/draft/AutoModelCandidatesPanel.js';
import { AutoModelRemovedWarning } from '../atoms/draft/AutoModelRemovedWarning.js';
import { DraftAgentConfigTrigger } from '../atoms/draft/DraftAgentConfigTrigger.js';
import { DraftCapabilitiesPanel } from '../atoms/draft/DraftCapabilitiesPanel.js';
import { CatalogRow, ConnectorConnectButton } from '../atoms/draft/DraftCatalogRow.js';
import { DraftComposerActionsMenu } from '../atoms/draft/DraftComposerActionsMenu.js';
import { DraftComposerLeftSection, DraftComposerRightSection } from '../atoms/draft/DraftComposerSections.js';
import { DraftCompositeSelector } from '../atoms/draft/DraftCompositeSelector.js';
import { DraftModelSelector } from '../atoms/draft/DraftModelSelector.js';
import { InstructionsFullScreenEditor } from '../atoms/draft/InstructionsFullScreenEditor.js';
import { InstructionsMarkdownEditor } from '../atoms/draft/InstructionsMarkdownEditor.js';
import type { EnvironmentsPageProps } from '../atoms/environments/EnvironmentsPage.js';
import { EnvironmentsButton } from '../atoms/EnvironmentsButton.js';
import { DelimitedTablePreview } from '../atoms/filePreview/DelimitedTablePreview.js';
import { DocxPreview } from '../atoms/filePreview/DocxPreview.js';
import { JsonPreview } from '../atoms/filePreview/JsonPreview.js';
import { MarkupPreview } from '../atoms/filePreview/MarkupPreview.js';
import { NotebookPreview } from '../atoms/filePreview/NotebookPreview.js';
import { SourceCodeView } from '../atoms/filePreview/SourceCodeView.js';
import { SpreadsheetPreview } from '../atoms/filePreview/SpreadsheetPreview.js';
import { TablePreview } from '../atoms/filePreview/TablePreview.js';
import { FilePreviewBody } from '../atoms/FilePreviewBody.js';
import { FilePreviewFolderBrowser } from '../atoms/FilePreviewFolderBrowser.js';
import { FilePreviewPanel } from '../atoms/FilePreviewPanel.js';
import { HistoryLoader } from '../atoms/HistoryLoader.js';
import { Markdown } from '../atoms/Markdown.js';
import { MarkdownTable } from '../atoms/MarkdownTable.js';
import { MermaidDiagram } from '../atoms/MermaidDiagram.js';
import { MessageActionBar } from '../atoms/MessageActionBar.js';
import { MessageCancelledBanner } from '../atoms/MessageCancelledBanner.js';
import { MessageErrorBanner } from '../atoms/MessageErrorBanner.js';
import { MessageIndicator } from '../atoms/MessageIndicator.js';
import { MessageTimestamp } from '../atoms/MessageTimestamp.js';
import { MonacoEditorCore } from '../atoms/MonacoEditorCore.js';
import { OnboardingConnectorRow } from '../atoms/onboarding/OnboardingConnectorRow.js';
import { OnboardingFrame } from '../atoms/onboarding/OnboardingFrame.js';
import { OnboardingOptionLabel } from '../atoms/onboarding/OnboardingOptionLabel.js';
import { OnboardingStepFooter } from '../atoms/onboarding/OnboardingStepFooter.js';
import { OnboardingStepper } from '../atoms/onboarding/OnboardingStepper.js';
import { OpenUiFenceBlock } from '../atoms/OpenUiFenceBlock.js';
import { PermissionGuard } from '../atoms/PermissionGuard.js';
import { ResetAgentBuilderButton } from '../atoms/ResetAgentBuilderButton.js';
import { ResumeUnavailable } from '../atoms/ResumeUnavailable.js';
import { SandboxArtifactDownload } from '../atoms/SandboxArtifactDownload.js';
import { SandboxToolCallCard } from '../atoms/SandboxToolCallCard.js';
import { SaveAgentButton } from '../atoms/SaveAgentButton.js';
import { SaveAgentForm } from '../atoms/SaveAgentForm.js';
import type { SchedulesPageProps } from '../atoms/schedules/SchedulesPage.js';
import { ScheduleTaskFullScreenEditor } from '../atoms/schedules/ScheduleTaskFullScreenEditor.js';
import { SchedulesButton } from '../atoms/SchedulesButton.js';
import { ScrollToBottomButton } from '../atoms/ScrollToBottomButton.js';
import { SelectAgentEmptyState } from '../atoms/SelectAgentEmptyState.js';
import { SessionsBrowserButton } from '../atoms/SessionsBrowserButton.js';
import { ShareChatButton } from '../atoms/ShareChatButton.js';
import { ShareSessionDialog } from '../atoms/ShareSessionDialog.js';
import { ShellActionsActionSlot } from '../atoms/ShellActionsActionSlot.js';
import { MessageListSkeleton } from '../atoms/Skeletons.js';
import { SubAgentCard } from '../atoms/SubAgentCard.js';
import { SyntaxHighlighter } from '../atoms/SyntaxHighlighter.js';
import {
  ThreadListEmptyState,
  ThreadListNewButton,
  ThreadListRowSkeleton,
  ThreadListShell,
} from '../atoms/ThreadListMisc.js';
import { ThreadListRow } from '../atoms/ThreadListRow.js';
import { MessageGroup, ThreadComposerAreaShell, ThreadRootShell, ThreadViewportShell } from '../atoms/ThreadShell.js';
import { Toast, ToastStack } from '../atoms/Toast.js';
import { ToolApprovalBar } from '../atoms/ToolApprovalBar.js';
import { ToolCallCard } from '../atoms/ToolCallCard.js';
import { ToolCallContentBlock } from '../atoms/ToolCallContentBlock.js';
import { ToolGroupCard } from '../atoms/ToolGroupCard.js';
import { UnsavedChangesIndicator } from '../atoms/UnsavedChangesIndicator.js';
import { UserAvatar } from '../atoms/UserAvatar.js';
import { UserMessageActionBar } from '../atoms/UserMessageActionBar.js';
import { UserMessageBubble } from '../atoms/UserMessageBubble.js';
import { UserMessageEdit } from '../atoms/UserMessageEdit.js';
import { WelcomeScreen } from '../atoms/WelcomeScreen.js';
import { AgentMetricsContainer } from '../containers/AgentMetricsContainer.js';
import { AgentSessionTimelineContainer } from '../containers/AgentSessionTimelineContainer.js';
import { OnboardingContainer } from '../containers/Onboarding/OnboardingContainer.js';
import { SessionArtifactsDrawerContainer } from '../containers/SessionArtifactsDrawerContainer.js';
import { BrandLogo } from './brand.js';
import type { AtomSlots } from './SlotsProvider.js';

const AgentOverview: ComponentType<AgentOverviewProps> = lazy(() => import('../atoms/agent-details/AgentOverview.js'));
const AgentSessions: ComponentType<AgentSessionsProps> = lazy(async () => {
  const mod = await import('../atoms/agent-details/AgentSessions.js');
  return { default: mod.AgentSessions };
});
const AgentCodeSnippets: ComponentType<AgentCodeSnippetsProps> = lazy(
  () => import('../atoms/agent-details/AgentCodeSnippets.js'),
);
const SchedulesPage: ComponentType<SchedulesPageProps> = lazy(async () => {
  const mod = await import('../atoms/schedules/SchedulesPage.js');
  return { default: mod.SchedulesPage };
});
const ChannelsPage: ComponentType<ChannelsPageProps> = lazy(async () => {
  const mod = await import('../atoms/channels/ChannelsPage.js');
  return { default: mod.ChannelsPage };
});
const EnvironmentsPage: ComponentType<EnvironmentsPageProps> = lazy(async () => {
  const mod = await import('../atoms/environments/EnvironmentsPage.js');
  return { default: mod.EnvironmentsPage };
});
const ArtifactsPage: ComponentType<ArtifactsPageProps> = lazy(async () => {
  const mod = await import('../atoms/artifacts/ArtifactsPage.js');
  return { default: mod.ArtifactsPage };
});
const AgentSessionEventTimeline: ComponentType<AgentSessionEventTimelineProps> = lazy(async () => {
  const mod = await import('../atoms/agent-details/AgentSessionEventTimeline.js');
  return { default: mod.AgentSessionEventTimeline };
});
const AgentSessionEventTimelineChart: ComponentType<AgentSessionEventTimelineChartProps> = lazy(async () => {
  const mod = await import('../atoms/agent-details/AgentSessionEventTimelineChart.js');
  return { default: mod.AgentSessionEventTimelineChart };
});
const AgentMetricChart: ComponentType<AgentMetricChartProps> = lazy(async () => {
  const mod = await import('../atoms/agent-details/AgentMetricChart.js');
  return { default: mod.AgentMetricChart };
});

// ponytail: primitives stay CSS/token-styled (not slots) — see docs/customization.md.
// import { Button } from "../atoms/primitives/Button.js";
// import { Dialog, Modal } from "../atoms/primitives/Dialog.js";
// import { IconButton } from "../atoms/primitives/IconButton.js";
// import { Skeleton } from "../atoms/primitives/Skeleton.js";
// import { LightTooltip } from "../atoms/primitives/Tooltip.js";
// import { Avatar, AvatarFallback, AvatarImage } from "../atoms/primitives/Avatar.js";

/** Default slot implementations. Feature atoms + chrome; primitives via theme/CSS. */
export const defaultSlots = {
  Accordion,
  AccordionSummary,
  AccordionDetails,
  BrandLogo,
  AgentSearchListPanel,
  ComposerAssistantAgentsPicker,
  ComposerShell,
  ComposerLeftSection,
  ComposerRightSection,
  ComposerSendButton,
  PermissionGuard,
  DraftComposerLeftSection,
  DraftComposerRightSection,
  DraftAgentConfigTrigger,
  DraftCapabilitiesPanel,
  DraftComposerActionsMenu,
  AgentCustomParametersEditor,
  AgentConfigEditors,
  AgentInstructionsDrawer,
  InstructionsFullScreenEditor,
  InstructionsMarkdownEditor,
  AgentModelEditorContent,
  AutoModelCandidatesPanel,
  AutoModelRemovedWarning,
  AgentModelSettingsContent,
  AgentMcpEditorContent,
  AgentModelConfigModal,
  AgentResourceEditorContent,
  AgentResourceConfigModal,
  AgentSkillsEditorContent,
  AgentSkillsHeaderActionSlot,
  AgentConfigPanel,
  AgentConfigSection,
  AgentRuntimeConfigFields,
  AgentRuntimeConfigDrawer,
  AgentRuntimeEditorContent,
  DraftCompositeSelector,
  CatalogRow,
  ConnectorConnectButton,
  DraftModelSelector,
  AssistantMessageBubble,
  UserMessageBubble,
  UserMessageEdit,
  UserMessageActionBar,
  MessageActionBar,
  MessageCancelledBanner,
  MessageErrorBanner,
  MessageIndicator,
  ResumeUnavailable,
  MessageTimestamp,
  Markdown,
  MarkdownTable,
  MermaidDiagram,
  SyntaxHighlighter,
  OpenUiFenceBlock,
  SandboxArtifactDownload,
  PushArtifactResult,
  ChatFileDownload,
  CodeModeCallsCard,
  FilePreviewPanel,
  FilePreviewBody,
  DelimitedTablePreview,
  TablePreview,
  JsonPreview,
  MarkupPreview,
  NotebookPreview,
  SourceCodeView,
  SpreadsheetPreview,
  DocxPreview,
  FilePreviewFolderBrowser,
  MonacoEditorCore,
  CodeEditor,
  WelcomeScreen,
  AutoAvailableCard,
  Onboarding: OnboardingContainer,
  OnboardingFrame,
  OnboardingStepper,
  OnboardingStepFooter,
  OnboardingOptionLabel,
  OnboardingConnectorRow,
  ToolCallCard,
  ToolCallContentBlock,
  ToolApprovalBar,
  ToolGroupCard,
  StepTree,
  StepTreeItem,
  SubAgentCard,
  SandboxToolCallCard,
  AgentStepsCard,
  ReasoningCard,
  ContextCompactionCard,
  ThreadSwitchModelCard,
  AskUserPrompt,
  McpAuthPrompt,
  AttachmentCard,
  AttachmentPreviewDialog,
  AttachmentPickerButton,
  ScrollToBottomButton,
  ThreadListRow,
  ChatHistorySearchButton,
  ThreadListNewButton,
  AgentsLibrary,
  AgentLibraryRow,
  AgentLibraryChannelCell,
  AgentLibraryUsageCells,
  AgentsLibraryButton,
  ApprovalNavBanner,
  SessionsBrowserButton,
  AgentDetailsPage,
  AgentDetailsHeader,
  AgentDetailsTabs,
  AgentDetailsUnavailable,
  AgentOverview,
  AgentOverviewCard,
  AgentOverviewChannelCard,
  AgentMetrics: AgentMetricsContainer,
  AgentMetricsView,
  AgentMetricsTimeRangeFilter,
  AgentMetricCard,
  AgentMetricStatistics,
  AgentMetricChart,
  AgentSessionDetailHeader,
  AgentSessionsFilters,
  SessionsPage,
  AgentSessionEventTimeline,
  AgentSessionEventTimelineChart,
  AgentSessionListRow,
  AgentSessionMetricsStrip,
  AgentSessionTimelineContainer,
  AgentSessionTurnHeader,
  AgentSessions,
  AgentCodeSnippets,
  AgentCodeBlock,
  SchedulesPage,
  ChannelsPage,
  ChannelStatusBadge,
  ChannelFormFields,
  ChannelFormDrawer,
  ScheduleTaskFullScreenEditor,
  SchedulesButton,
  EnvironmentsPage,
  EnvironmentsButton,
  ArtifactsPage,
  ArtifactsButton,
  ComposerArtifactsPanel,
  SessionArtifactsCard,
  SessionArtifactsDrawer,
  SessionArtifactsDrawerContainer,
  SessionArtifactsToggleButton,
  ShareArtifactDialog,
  SaveAgentButton,
  AgentUnsavedChangesStatus,
  SaveAgentForm,
  UnsavedChangesIndicator,
  SelectAgentEmptyState,
  ClearChatButton,
  ResetAgentBuilderButton,
  ShareChatButton,
  ShareSessionDialog,
  ThreadListRowSkeleton,
  ThreadListEmptyState,
  ThreadListShell,
  HistoryLoader,
  MessageListSkeleton,
  ThreadRootShell,
  ThreadViewportShell,
  ThreadComposerAreaShell,
  MessageGroup,
  Toast,
  ToastStack,
  ShellActionsActionSlot,
  UserAvatar,
} satisfies AtomSlots;
