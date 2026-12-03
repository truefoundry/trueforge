/**
 * Public event-name contract for hosts (e.g. PostHog). Keep names stable — renaming is a breaking change.
 */
export const AnalyticsEvents = {
  Message: {
    SENT: 'trueforge.agent.message_sent',
    CANCELLED: 'trueforge.agent.message_cancelled',
    COPIED: 'trueforge.agent.message_copied',
    EDIT_STARTED: 'trueforge.agent.message_edit_started',
    RETRIED: 'trueforge.agent.message_retried',
  },
  Attachment: {
    PICKED: 'trueforge.agent.attachment_picked',
  },
  Composer: {
    ASSISTANT_SELECTED: 'trueforge.composer.assistant_selected',
    AGENT_SELECTED: 'trueforge.composer.agent_selected',
    ADD_MENU_OPENED: 'trueforge.composer.add_menu_opened',
    ADD_MENU_ITEM_SELECTED: 'trueforge.composer.add_menu_item_selected',
  },

  Session: {
    NEW: 'trueforge.agent.session_new',
    SELECTED: 'trueforge.agent.session_selected',
    DELETED: 'trueforge.agent.session_deleted',
    RENAMED: 'trueforge.agent.session_renamed',
    HISTORY_SEARCH_OPENED: 'trueforge.agent.history_search_opened',
    SHARE_OPENED: 'trueforge.agent.session_share_opened',
    SHARE_LINK_COPIED: 'trueforge.agent.session_share_link_copied',
    SHARE_PERMISSION_CHANGED: 'trueforge.agent.session_share_permission_changed',
    SHARE_COLLABORATORS_INVITED: 'trueforge.agent.session_share_collaborators_invited',
    SHARE_COLLABORATOR_REMOVED: 'trueforge.agent.session_share_collaborator_removed',
  },
  Tool: {
    APPROVAL_RESOLVED: 'trueforge.agent.tool_approval_resolved',
  },
  AskUser: {
    SUBMITTED: 'trueforge.agent.ask_user_submitted',
  },
  Config: {
    OPENED: 'trueforge.agent.config_opened',
    RESET: 'trueforge.agent.config_reset',
  },
  Settings: {
    OPENED: 'trueforge.agent.settings_opened',
    CLOSED: 'trueforge.settings.closed',
    SECTION_CHANGED: 'trueforge.settings.section_changed',
    MODEL_PROVIDER_SAVED: 'trueforge.settings.model_provider_saved',
    MODEL_PROVIDER_DELETED: 'trueforge.settings.model_provider_deleted',
    CONNECTOR_SAVED: 'trueforge.settings.connector_saved',
    CONNECTOR_DISCONNECTED: 'trueforge.settings.connector_disconnected',
    CONNECTOR_DELETED: 'trueforge.settings.connector_deleted',
    SKILL_IMPORTED: 'trueforge.settings.skill_imported',
    SKILL_DELETED: 'trueforge.settings.skill_deleted',
    SANDBOX_PROVIDER_SAVED: 'trueforge.settings.sandbox_provider_saved',
    SANDBOX_PROVIDER_DELETED: 'trueforge.settings.sandbox_provider_deleted',
    WEB_SEARCH_PROVIDER_SAVED: 'trueforge.settings.web_search_provider_saved',
    WEB_SEARCH_TENANT_TOGGLED: 'trueforge.settings.web_search_tenant_toggled',
    MEMORY_TENANT_TOGGLED: 'trueforge.settings.memory_tenant_toggled',
    AUTO_MODE_TENANT_TOGGLED: 'trueforge.settings.auto_mode_tenant_toggled',
    AUTO_MODE_CANDIDATE_MODELS_SAVED: 'trueforge.settings.auto_mode_candidate_models_saved',
    MEMORY_PROVIDER_SAVED: 'trueforge.settings.memory_provider_saved',
    TYPEFACE_CHANGED: 'trueforge.settings.typeface_changed',
    TYPEFACE_RESET: 'trueforge.settings.typeface_reset',
  },
  Onboarding: {
    STEP_VIEWED: 'trueforge.onboarding.step_viewed',
    SKIPPED: 'trueforge.onboarding.skipped',
    COMPLETED: 'trueforge.onboarding.completed',
  },
  AutoPrompt: {
    SHOWN: 'trueforge.auto_prompt.shown',
    CONFIGURE_CLICKED: 'trueforge.auto_prompt.configure_clicked',
    DISMISSED: 'trueforge.auto_prompt.dismissed',
  },
  Library: {
    OPENED: 'trueforge.library.opened',
    CLOSED: 'trueforge.library.closed',
    AGENT_TRIED: 'trueforge.library.agent_tried',
    AGENT_EDITED: 'trueforge.library.agent_edited',
    AGENT_DETAILS_OPENED: 'trueforge.library.agent_details_opened',
    AGENT_SCHEDULES_OPENED: 'trueforge.library.agent_schedules_opened',
  },
  AgentDetails: {
    OPENED: 'trueforge.agent_details.opened',
    TAB_CHANGED: 'trueforge.agent_details.tab_changed',
  },
  SessionsBrowser: {
    OPENED: 'trueforge.sessions_browser.opened',
  },
  Schedule: {
    PAGE_OPENED: 'trueforge.schedule.page_opened',
    CREATED: 'trueforge.schedule.created',
    EDITED: 'trueforge.schedule.edited',
    DELETED: 'trueforge.schedule.deleted',
    TOGGLED: 'trueforge.schedule.toggled',
    RUN_NOW: 'trueforge.schedule.run_now',
    OPENED_FROM_SESSION: 'trueforge.schedule.opened_from_session',
    RUN_SESSION_OPENED: 'trueforge.schedule.run_session_opened',
  },
  Environment: {
    PAGE_OPENED: 'trueforge.environment.page_opened',
    CREATED: 'trueforge.environment.created',
    EDITED: 'trueforge.environment.edited',
    DELETED: 'trueforge.environment.deleted',
  },
  Artifact: {
    PAGE_OPENED: 'trueforge.artifact.page_opened',
    PREVIEW_OPENED: 'trueforge.artifact.preview_opened',
    DOWNLOADED: 'trueforge.artifact.downloaded',
    EDITED: 'trueforge.artifact.edited',
    SESSION_CARD_FOLDER_TOGGLED: 'trueforge.artifact.session_card_folder_toggled',
    SESSION_CARD_PREVIEW_OPENED: 'trueforge.artifact.session_card_preview_opened',
    SESSION_CARD_SHOW_MORE: 'trueforge.artifact.session_card_show_more',
    SESSION_CARD_TOGGLED: 'trueforge.artifact.session_card_toggled',
  },
  FilePreview: {
    RELOADED: 'trueforge.file_preview.reloaded',
    FOLDER_FILE_SELECTED: 'trueforge.file_preview.folder_file_selected',
  },
  Sdk: {
    HTTP_TIMEOUT: 'trueforge.sdk.http_timeout',
  },
} as const;
