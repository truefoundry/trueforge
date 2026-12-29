'use client';

import { useId, useState } from 'react';

import { Icon } from '../../icons/Icon.js';
import { auiInputClass } from '../lib/inputClasses.js';
import { Alert } from '../primitives/Alert.js';
import { Button } from '../primitives/Button.js';
import { Switch } from '../primitives/Switch.js';
import { Tooltip } from '../primitives/Tooltip.js';
import { SLACK_APPS_URL, slackAppManifest } from './slackAppManifest.js';

export type ChannelFormValues = {
  teamId: string;
  appId: string;
  signingSecret: string;
  botToken: string;
  continuesConversation: boolean;
  selfSubscribe: boolean;
  status: 'active' | 'paused';
};

export type ChannelFormFieldsProps = {
  values: ChannelFormValues;
  onChange: (next: ChannelFormValues) => void;
  mode: 'create' | 'edit';
  webhookUrl?: string;
  agentName?: string;
};

const APP_OPTIONS = [
  { id: 'slack', label: 'Slack', icon: 'slack', available: true },
  { id: 'teams', label: 'Teams', icon: 'microsoft-teams', available: false },
  { id: 'other', label: 'Other', icon: 'radio', available: false },
] as const;

const KEEP_SECRET_PLACEHOLDER = 'Leave blank to keep the current secret';
const SIGNING_SECRET_HINT = 'Find this in the Slack app under Basic Information → App Credentials → Signing Secret.';
const BOT_TOKEN_HINT =
  'Find this in the Slack app under OAuth & Permissions. The Bot User OAuth Token starts with xoxb-.';
const KEEP_REPLYING_HINT = 'After the bot is mentioned in a thread, keep replying there without another mention.';
const SELF_SUBSCRIBE_LABEL = 'Can follow up on threads';
const SELF_SUBSCRIBE_HINT =
  'Example: from your session, you ask the agent to post the release notes in #releases. With this on, the agent follows that thread, so anyone can reply and the agent picks it up, with no @mention needed. It answers questions and corrections aimed at it. Requires "Keep replying in threads".';
const SELF_SUBSCRIBE_REACH_NOTE = 'Anyone who can see the channel can reply and start a conversation with the agent.';
// This happens when "Keep replying in threads" is off: replies without an @mention are ignored, so the note must not promise them.
const SELF_SUBSCRIBE_MENTION_ONLY_NOTE =
  'Replies without an @mention are ignored while "Keep replying in threads" is off. Anyone who can see the channel can still @mention the agent in these threads.';

function secretPlaceholder({ mode, createLabel }: { mode: 'create' | 'edit'; createLabel: string }): string {
  return mode === 'edit' ? KEEP_SECRET_PLACEHOLDER : createLabel;
}

function FieldInfoHint({ label, description }: { label: string; description: string }) {
  return (
    <Tooltip content={description} side="top" dismissOnClick={false} className="max-w-xs whitespace-normal text-left">
      <button
        type="button"
        className="inline-flex size-3.5 shrink-0 items-center justify-center text-text-secondary cursor-pointer"
        aria-label={`About ${label}`}
        aria-description={description}
      >
        <Icon name="info" className="size-3.5" aria-hidden />
      </button>
    </Tooltip>
  );
}

export function defaultChannelFormValues(): ChannelFormValues {
  return {
    teamId: '',
    appId: '',
    signingSecret: '',
    botToken: '',
    continuesConversation: true,
    selfSubscribe: false,
    status: 'active',
  };
}

export function ChannelFormFields({ values, onChange, mode, webhookUrl, agentName }: ChannelFormFieldsProps) {
  const teamIdField = useId();
  const appIdField = useId();
  const signingSecretField = useId();
  const botTokenField = useId();
  const continuesField = useId();
  const selfSubscribeField = useId();
  const webhookField = useId();
  const [copied, setCopied] = useState(false);
  const [manifestCopied, setManifestCopied] = useState(false);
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

  const handleCopyManifest = () => {
    void navigator.clipboard.writeText(slackAppManifest({ webhookUrl, agentName })).then(() => {
      setManifestCopied(true);
      window.setTimeout(() => setManifestCopied(false), 2000);
    });
  };

  const handleOpenSlack = () => {
    window.open(SLACK_APPS_URL, '_blank', 'noopener,noreferrer');
  };

  return (
    <div className="flex flex-col gap-4">
      <section className="flex flex-col gap-2.5" aria-label="Choose an app">
        <h4 className="text-sm font-semibold text-text-primary">Choose an app</h4>
        <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Choose an app">
          {APP_OPTIONS.map(option => (
            <button
              key={option.id}
              type="button"
              role="radio"
              aria-checked={option.available}
              disabled={!option.available}
              className={
                option.available
                  ? 'flex h-11 items-center gap-2 rounded-md border border-primary-button-bg bg-primary-button-bg/10 px-3 text-left text-sm font-medium text-text-primary'
                  : 'flex h-11 items-center gap-2 rounded-md border border-border bg-secondary-bg px-3 text-left opacity-60'
              }
            >
              <Icon name={option.icon} className="size-4 shrink-0" />
              <span className="flex min-w-0 flex-col">
                <span className="text-sm font-medium text-text-primary">{option.label}</span>
                {option.available ? null : <span className="text-text-secondary text-[0.6875rem]">Coming soon</span>}
              </span>
            </button>
          ))}
        </div>
      </section>

      {mode === 'create' ? (
        <div className="flex items-start gap-2.5 rounded-[0.625rem] border border-primary-button-bg bg-primary-button-bg/5 p-3">
          <Icon name="info" className="text-primary-button-bg mt-0.5 size-4 shrink-0" />
          <div className="text-text-primary flex min-w-0 flex-1 flex-col text-xs">
            <p>
              <span className="font-semibold">Create the Slack app from our manifest.</span> It sets every permission
              and event the agent needs, so you don’t have to pick scopes by hand.
            </p>
            <ol className="list-decimal pt-2 pl-4">
              <li>
                Go to api.slack.com/apps → <strong>Create New App</strong> → <strong>From a manifest</strong>.
              </li>
              <li className="pt-1">
                Pick your workspace, paste the manifest, create it, then click <strong>Install to Workspace</strong>.
              </li>
            </ol>

            {webhookUrl != null && webhookUrl !== '' ? (
              <div className="flex flex-col gap-1 pt-3">
                <label
                  className="text-[0.6875rem] font-semibold tracking-wider text-text-secondary uppercase"
                  htmlFor={webhookField}
                >
                  Slack Request URL
                </label>
                <div className="flex items-center gap-1.5">
                  <input
                    id={webhookField}
                    className="h-8 min-w-0 flex-1 cursor-text truncate rounded-md border border-input-border bg-input-box-bg px-2.5 font-mono text-xs text-text-primary outline-none"
                    value={webhookUrl}
                    readOnly
                  />
                  <button
                    type="button"
                    className="inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md border border-input-border bg-input-box-bg text-text-secondary hover:bg-ghost-button-hover hover:text-text-primary"
                    title={copied ? 'Copied' : 'Copy'}
                    aria-label={copied ? 'Copied' : 'Copy Slack Request URL'}
                    onClick={handleCopyWebhook}
                  >
                    <Icon name={copied ? 'check' : 'copy'} className="size-3.5" />
                  </button>
                </div>
              </div>
            ) : null}
            <div className="flex gap-1.5 pt-2">
              <Button.Secondary type="button" size="small" onClick={handleCopyManifest}>
                <Icon name={manifestCopied ? 'check' : 'copy'} className="size-3" />
                {manifestCopied ? 'Copied' : 'Copy manifest'}
              </Button.Secondary>
              <Button.Secondary type="button" size="small" onClick={handleOpenSlack}>
                Open Slack
                <Icon name="external-link" className="size-3" />
              </Button.Secondary>
            </div>
          </div>
        </div>
      ) : null}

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

      <label className="flex flex-col gap-1.5 text-sm" htmlFor={appIdField}>
        <span className="font-medium text-text-primary">App ID</span>
        <input
          id={appIdField}
          className={auiInputClass('h-9')}
          value={values.appId}
          placeholder="A07ABC12345"
          onChange={event => set('appId', event.target.value)}
          autoComplete="off"
        />
      </label>

      <div className="flex flex-col gap-1.5 text-sm">
        <div className="flex items-center gap-1.5">
          <label className="font-medium text-text-primary" htmlFor={signingSecretField}>
            Signing secret
          </label>
          <FieldInfoHint label="Signing secret" description={SIGNING_SECRET_HINT} />
        </div>
        <input
          id={signingSecretField}
          type="password"
          className={auiInputClass('h-9')}
          value={values.signingSecret}
          placeholder={secretPlaceholder({ mode, createLabel: 'Slack signing secret' })}
          onChange={event => set('signingSecret', event.target.value)}
          autoComplete="new-password"
        />
      </div>

      <div className="flex flex-col gap-1.5 text-sm">
        <div className="flex items-center gap-1.5">
          <label className="font-medium text-text-primary" htmlFor={botTokenField}>
            Bot token
          </label>
          <FieldInfoHint label="Bot token" description={BOT_TOKEN_HINT} />
        </div>
        <input
          id={botTokenField}
          type="password"
          className={auiInputClass('h-9')}
          value={values.botToken}
          placeholder={secretPlaceholder({ mode, createLabel: 'xoxb-…' })}
          onChange={event => set('botToken', event.target.value)}
          autoComplete="new-password"
        />
      </div>

      <label className="flex flex-col gap-1.5 text-sm" htmlFor={teamIdField}>
        <span className="font-medium text-text-primary">Workspace ID</span>
        <input
          id={teamIdField}
          className={auiInputClass('h-9')}
          value={values.teamId}
          placeholder="T07ABC12345"
          onChange={event => set('teamId', event.target.value)}
          autoComplete="off"
        />
      </label>

      <div className="flex items-center justify-between gap-3 rounded-md border border-border bg-secondary-bg/40 p-3">
        <div className="flex min-w-0 items-center gap-1.5">
          <label className="text-sm font-medium text-text-primary" htmlFor={continuesField}>
            Keep replying in threads
          </label>
          <FieldInfoHint label="Keep replying in threads" description={KEEP_REPLYING_HINT} />
        </div>
        <Switch
          id={continuesField}
          checked={values.continuesConversation}
          onCheckedChange={checked => set('continuesConversation', checked)}
          aria-label="Keep replying in threads"
        />
      </div>

      <div className="flex flex-col gap-2 rounded-md border border-border bg-secondary-bg/40 p-3">
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-1.5">
            <label className="text-sm font-medium text-text-primary" htmlFor={selfSubscribeField}>
              {SELF_SUBSCRIBE_LABEL}
            </label>
            <FieldInfoHint label={SELF_SUBSCRIBE_LABEL} description={SELF_SUBSCRIBE_HINT} />
          </div>
          <Switch
            id={selfSubscribeField}
            checked={values.selfSubscribe}
            onCheckedChange={checked => set('selfSubscribe', checked)}
            aria-label={SELF_SUBSCRIBE_LABEL}
          />
        </div>
        {values.selfSubscribe ? (
          <Alert>
            <ul className="list-disc space-y-0.5 pl-4">
              <li>{values.continuesConversation ? SELF_SUBSCRIBE_REACH_NOTE : SELF_SUBSCRIBE_MENTION_ONLY_NOTE}</li>
              <li>
                The agent continues the session that posted, so its replies may include details from that session.
              </li>
              <li>Turning this off later doesn’t affect threads that were already started.</li>
            </ul>
          </Alert>
        ) : null}
      </div>
    </div>
  );
}

declare module '../../theme/SlotsProvider.js' {
  interface AtomSlots {
    ChannelFormFields: typeof ChannelFormFields;
  }
}
