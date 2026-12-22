'use client';

import { useId, useState } from 'react';

import { Icon } from '../../icons/Icon.js';
import { auiInputClass } from '../lib/inputClasses.js';
import { Switch } from '../primitives/Switch.js';

export type ChannelFormValues = {
  teamId: string;
  appId: string;
  signingSecret: string;
  botToken: string;
  continuesConversation: boolean;
  status: 'active' | 'paused';
};

export type ChannelFormFieldsProps = {
  values: ChannelFormValues;
  onChange: (next: ChannelFormValues) => void;
  mode: 'create' | 'edit';
  webhookUrl?: string;
};

const KEEP_SECRET_PLACEHOLDER = 'Leave blank to keep the current secret';

function secretPlaceholder({ mode, createLabel }: { mode: 'create' | 'edit'; createLabel: string }): string {
  return mode === 'edit' ? KEEP_SECRET_PLACEHOLDER : createLabel;
}

export function defaultChannelFormValues(): ChannelFormValues {
  return {
    teamId: '',
    appId: '',
    signingSecret: '',
    botToken: '',
    continuesConversation: true,
    status: 'active',
  };
}

export function ChannelFormFields({ values, onChange, mode, webhookUrl }: ChannelFormFieldsProps) {
  const teamIdField = useId();
  const appIdField = useId();
  const signingSecretField = useId();
  const botTokenField = useId();
  const continuesField = useId();
  const webhookField = useId();
  const [copied, setCopied] = useState(false);
  const live = values.status === 'active';

  const set = <K extends keyof ChannelFormValues>(key: K, value: ChannelFormValues[K]) => {
    onChange({ ...values, [key]: value });
  };

  const handleCopyWebhook = () => {
    if (webhookUrl == null || webhookUrl === '') return;
    void navigator.clipboard.writeText(webhookUrl).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    });
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-start justify-between gap-3 rounded-lg border border-border bg-secondary-bg px-3 py-2.5">
        <p className="text-sm text-text-primary">
          {live
            ? 'Live. Messages to the bot reach this agent.'
            : 'Paused. Messages to the bot are ignored until you turn it on.'}
        </p>
        <Switch
          checked={live}
          onCheckedChange={checked => set('status', checked ? 'active' : 'paused')}
          aria-label={live ? 'Pause chat channel' : 'Resume chat channel'}
        />
      </div>

      <label className="flex flex-col gap-1.5 text-sm" htmlFor={teamIdField}>
        <span className="font-medium text-text-primary">Workspace ID</span>
        <input
          id={teamIdField}
          className={auiInputClass('h-9')}
          value={values.teamId}
          onChange={event => set('teamId', event.target.value)}
          autoComplete="off"
        />
      </label>

      <label className="flex flex-col gap-1.5 text-sm" htmlFor={appIdField}>
        <span className="font-medium text-text-primary">App ID</span>
        <input
          id={appIdField}
          className={auiInputClass('h-9')}
          value={values.appId}
          onChange={event => set('appId', event.target.value)}
          autoComplete="off"
        />
      </label>

      <label className="flex flex-col gap-1.5 text-sm" htmlFor={signingSecretField}>
        <span className="font-medium text-text-primary">Signing secret</span>
        <input
          id={signingSecretField}
          type="password"
          className={auiInputClass('h-9')}
          value={values.signingSecret}
          placeholder={secretPlaceholder({ mode, createLabel: 'Slack signing secret' })}
          onChange={event => set('signingSecret', event.target.value)}
          autoComplete="new-password"
        />
      </label>

      <label className="flex flex-col gap-1.5 text-sm" htmlFor={botTokenField}>
        <span className="font-medium text-text-primary">Bot token</span>
        <input
          id={botTokenField}
          type="password"
          className={auiInputClass('h-9')}
          value={values.botToken}
          placeholder={secretPlaceholder({ mode, createLabel: 'xoxb-…' })}
          onChange={event => set('botToken', event.target.value)}
          autoComplete="new-password"
        />
      </label>

      {webhookUrl != null && webhookUrl !== '' ? (
        <div className="flex flex-col gap-1.5">
          <label className="text-sm font-medium text-text-primary" htmlFor={webhookField}>
            Slack Request URL
          </label>
          <div className="flex h-9 items-center overflow-hidden rounded-md border border-input-border bg-input-box-bg">
            <input
              id={webhookField}
              className="h-full min-w-0 flex-1 cursor-text bg-transparent px-3 text-sm text-text-primary outline-none"
              value={webhookUrl}
              readOnly
            />
            <button
              type="button"
              className="inline-flex h-full shrink-0 cursor-pointer items-center justify-center border-l border-input-border px-2.5 text-text-secondary hover:bg-ghost-button-hover hover:text-text-primary"
              title={copied ? 'Copied' : 'Copy'}
              aria-label={copied ? 'Copied' : 'Copy Slack Request URL'}
              onClick={handleCopyWebhook}
            >
              <Icon name={copied ? 'check' : 'copy'} className="size-3.5" />
            </button>
          </div>
          <p className="text-xs text-text-secondary">Paste this into the Slack app Event Subscriptions Request URL.</p>
        </div>
      ) : null}

      <div className="flex items-center justify-between gap-3">
        <label className="text-sm font-medium text-text-primary" htmlFor={continuesField}>
          Keep replying in threads
        </label>
        <Switch
          id={continuesField}
          checked={values.continuesConversation}
          onCheckedChange={checked => set('continuesConversation', checked)}
          aria-label="Keep replying in threads"
        />
      </div>
    </div>
  );
}

declare module '../../theme/SlotsProvider.js' {
  interface AtomSlots {
    ChannelFormFields: typeof ChannelFormFields;
  }
}
