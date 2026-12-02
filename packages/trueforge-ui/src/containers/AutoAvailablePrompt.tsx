'use client';

import { useCallback, useEffect, useState } from 'react';

import { useTrackAnalytics } from '../analytics/AnalyticsProvider.js';
import { AnalyticsEvents } from '../analytics/events.js';
import { useServerCapabilities, useServerCapabilitiesSettled } from '../server/ServerContext.js';
import { useOptionalShellMode } from '../server/ShellModeContext.js';
import { useSlot } from '../theme/SlotsProvider.js';
import { readAutoAvailablePromptDismissed, writeAutoAvailablePromptDismissed } from './autoAvailablePromptDismissal.js';

/**
 * When Auto is switched off for the tenant, admins get a one-time nudge to set it up.
 * The web search settings flag mirrors the admin role in every deployment mode, so it stands in for admin
 * and non-admins never see the prompt.
 */
export function AutoAvailablePrompt() {
  const AutoAvailableCard = useSlot('AutoAvailableCard');
  const shell = useOptionalShellMode();
  const capabilities = useServerCapabilities();
  const settled = useServerCapabilitiesSettled();
  const track = useTrackAnalytics();
  const [dismissed, setDismissed] = useState(readAutoAvailablePromptDismissed);

  const open =
    settled &&
    !dismissed &&
    shell != null &&
    capabilities?.settings?.modelProviders?.enabled === true &&
    capabilities.auto.status === 'disabled';

  useEffect(() => {
    if (open) track(AnalyticsEvents.AutoPrompt.SHOWN);
  }, [open, track]);

  const setSettingsOpen = shell?.setSettingsOpen;
  const close = useCallback(() => {
    writeAutoAvailablePromptDismissed();
    setDismissed(true);
  }, []);

  const handleConfigure = useCallback(() => {
    track(AnalyticsEvents.AutoPrompt.CONFIGURE_CLICKED);
    close();
    setSettingsOpen?.(true, 'models');
  }, [close, setSettingsOpen, track]);

  const handleDismiss = useCallback(() => {
    track(AnalyticsEvents.AutoPrompt.DISMISSED);
    close();
  }, [close, track]);

  if (!open) return null;
  return <AutoAvailableCard onConfigure={handleConfigure} onDismiss={handleDismiss} />;
}
