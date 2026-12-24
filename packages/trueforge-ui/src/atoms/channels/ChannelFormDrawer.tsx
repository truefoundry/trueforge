'use client';

import { useEffect, useState, type FormEvent } from 'react';

import { useTrackAnalytics } from '../../analytics/AnalyticsProvider.js';
import { AnalyticsEvents } from '../../analytics/events.js';
import { Icon } from '../../icons/Icon.js';
import { useChannelServer } from '../../server/ServerContext.js';
import { SLACK_CHANNEL_TYPE, type Channel, type ChannelManifest } from '../../server/types.js';
import { useSlot } from '../../theme/SlotsProvider.js';
import { getErrorMessage } from '../../utils/getErrorMessage.js';
import { Button } from '../primitives/Button.js';
import { SideDrawer } from '../primitives/SideDrawer.js';
import { defaultChannelFormValues, type ChannelFormValues } from './ChannelFormFields.js';

export type ChannelFormDrawerProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mode: 'create' | 'edit';
  agentId: string;
  agentName: string;
  channel?: Channel;
  onSaved?: () => void;
};

function valuesFromChannel(channel: Channel): ChannelFormValues {
  return {
    teamId: channel.manifest.teamId,
    appId: channel.manifest.appId,
    // Secrets stay empty on edit so a partial rewrite cannot be sent as "keep".
    signingSecret: '',
    botToken: '',
    continuesConversation: channel.manifest.continuesConversation ?? true,
    selfSubscribe: channel.manifest.selfSubscribe ?? false,
    status: channel.status,
  };
}

function secretForSave({ typed, stored, mode }: { typed: string; stored: string; mode: 'create' | 'edit' }): string {
  if (mode === 'edit' && typed.trim() === '') return stored;
  return typed;
}

function manifestFromForm({
  values,
  channel,
  mode,
}: {
  values: ChannelFormValues;
  channel?: Channel;
  mode: 'create' | 'edit';
}): ChannelManifest {
  return {
    type: SLACK_CHANNEL_TYPE,
    appId: values.appId.trim(),
    teamId: values.teamId.trim(),
    signingSecret: secretForSave({
      typed: values.signingSecret,
      stored: channel?.manifest.signingSecret ?? '',
      mode,
    }),
    botToken: secretForSave({
      typed: values.botToken,
      stored: channel?.manifest.botToken ?? '',
      mode,
    }),
    continuesConversation: values.continuesConversation,
    selfSubscribe: values.selfSubscribe,
  };
}

function canSubmitForm({ values, mode }: { values: ChannelFormValues; mode: 'create' | 'edit' }): boolean {
  if (values.teamId.trim() === '' || values.appId.trim() === '') return false;
  if (mode === 'create' && (values.signingSecret.trim() === '' || values.botToken.trim() === '')) return false;
  return true;
}

export function ChannelFormDrawer({
  open,
  onOpenChange,
  mode,
  agentId,
  agentName,
  channel,
  onSaved,
}: ChannelFormDrawerProps) {
  const channelServer = useChannelServer();
  const ChannelFormFields = useSlot('ChannelFormFields');
  const track = useTrackAnalytics();
  const [form, setForm] = useState<ChannelFormValues>(defaultChannelFormValues);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isEdit = mode === 'edit' && channel != null;

  useEffect(() => {
    if (!open) {
      setForm(defaultChannelFormValues());
      setError(null);
      setSaving(false);
      return;
    }
    setForm(isEdit && channel != null ? valuesFromChannel(channel) : defaultChannelFormValues());
    setError(null);
  }, [channel, isEdit, open]);

  const handleSave = async (event: FormEvent) => {
    event.preventDefault();
    if (!canSubmitForm({ values: form, mode })) return;
    setSaving(true);
    setError(null);
    try {
      const manifest = manifestFromForm({ values: form, channel, mode });
      if (isEdit && channel != null) {
        const saved = await channelServer.updateChannel({
          id: channel.id,
          manifest,
          status: form.status,
        });
        track(AnalyticsEvents.Channel.EDITED, { channel_id: saved.id, agent_id: saved.agentId });
      } else {
        const saved = await channelServer.createChannel({
          agentId,
          manifest,
          status: form.status,
        });
        track(AnalyticsEvents.Channel.CREATED, { channel_id: saved.id, agent_id: saved.agentId });
      }
      onSaved?.();
      onOpenChange(false);
    } catch (caught) {
      setError(getErrorMessage(caught, 'Could not save the chat channel.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <SideDrawer
      open={open}
      onOpenChange={onOpenChange}
      title={isEdit ? 'Edit Chat Channel' : 'New Chat Channel'}
      anchor="right"
      size="lg"
      headerIcon={
        <span className="text-primary-button-bg inline-flex size-8 shrink-0 items-center justify-center">
          <Icon name="radio" className="size-5" />
        </span>
      }
      footer={
        <div className="flex flex-col gap-2">
          {error != null ? (
            <p role="alert" className="text-failure-bg text-sm">
              {error}
            </p>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button.Secondary type="button" onClick={() => onOpenChange(false)} disabled={saving}>
              Cancel
            </Button.Secondary>
            <Button.Primary
              type="submit"
              form="channel-form"
              disabled={!canSubmitForm({ values: form, mode }) || saving}
            >
              Save
            </Button.Primary>
          </div>
        </div>
      }
    >
      <form id="channel-form" className="flex flex-col gap-4 px-5 py-4" onSubmit={event => void handleSave(event)}>
        <ChannelFormFields
          values={form}
          onChange={setForm}
          mode={mode}
          agentName={agentName}
          {...(channelServer.slackWebhookUrl == null ? {} : { webhookUrl: channelServer.slackWebhookUrl })}
        />
      </form>
    </SideDrawer>
  );
}

declare module '../../theme/SlotsProvider.js' {
  interface AtomSlots {
    ChannelFormDrawer: typeof ChannelFormDrawer;
  }
}
