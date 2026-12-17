'use client';

import { useId, useState } from 'react';

import { Icon } from '../../icons/Icon.js';
import type { AgentLibraryEntry } from '../../server/types.js';
import { useSlot } from '../../theme/SlotsProvider.js';
import { AgentSearchPicker } from '../AgentSearchPicker.js';
import { cn } from '../lib/cn.js';
import { auiInputClass } from '../lib/inputClasses.js';
import { Button } from '../primitives/Button.js';
import { PopoverSelect } from '../primitives/PopoverSelect.js';
import {
  WEEKDAY_OPTIONS,
  formatCadenceSummary,
  getTimezoneOptions,
  hasFiveCronFields,
  valuesToCron,
  type RecurrenceKind,
  type ScheduleFormValues,
} from './cadence.js';

export const RECURRENCE_OPTIONS: Array<{ value: RecurrenceKind; label: string }> = [
  { value: 'hourly', label: 'Hourly' },
  { value: 'daily', label: 'Daily' },
  { value: 'weekly', label: 'Weekly' },
  { value: 'custom', label: 'Custom' },
];

const HOUR_OPTIONS = Array.from({ length: 24 }, (_, hour) => ({
  value: String(hour),
  label: hour.toString().padStart(2, '0'),
}));
const MINUTE_OPTIONS = [0, 15, 30, 45].map(minute => ({
  value: String(minute),
  label: `:${minute.toString().padStart(2, '0')}`,
}));

export type ScheduleFormFieldsProps = {
  values: ScheduleFormValues;
  onChange: (next: ScheduleFormValues) => void;
  agentId: string;
  agentLabel: string;
  onAgentIdChange?: (agentId: string) => void;
  onAgentPicked?: (agent: AgentLibraryEntry) => void;
  agentPickerDisabled?: boolean;
  onBuildAgent?: () => void;
  onTaskFullScreenOpen?: () => void;
};

const TASK_PLACEHOLDER = "Summarise yesterday's harness runs and post the digest…";

export function ScheduleFormFields({
  values,
  onChange,
  agentId,
  agentLabel,
  onAgentIdChange,
  onAgentPicked,
  agentPickerDisabled = false,
  onBuildAgent,
  onTaskFullScreenOpen,
}: ScheduleFormFieldsProps) {
  const ScheduleTaskFullScreenEditor = useSlot('ScheduleTaskFullScreenEditor');
  const taskFieldId = useId();
  const [taskFullScreen, setTaskFullScreen] = useState(false);
  const cron = valuesToCron(values);
  const cadence = formatCadenceSummary({ cron, timezone: values.timezone });
  const timezoneOptions = getTimezoneOptions(values.timezone);

  const set = <K extends keyof ScheduleFormValues>(key: K, value: ScheduleFormValues[K]) => {
    onChange({ ...values, [key]: value });
  };

  const selectRecurrence = (recurrence: RecurrenceKind) => {
    // Seed the custom input from the current selection so it is a starting point, not a blank box.
    const customCron = recurrence === 'custom' && values.recurrence !== 'custom' ? cron : values.customCron;
    onChange({ ...values, recurrence, customCron });
  };

  const handleTaskChange = (task: string) => set('task', task);

  const handleOpenTaskFullScreen = () => {
    setTaskFullScreen(true);
    onTaskFullScreenOpen?.();
  };

  const handleCloseTaskFullScreen = () => setTaskFullScreen(false);

  const toggleWeekday = (day: number) => {
    const has = values.weekdays.includes(day);
    const weekdays = has ? values.weekdays.filter(d => d !== day) : [...values.weekdays, day];
    onChange({ ...values, weekdays: weekdays.length > 0 ? weekdays : [day] });
  };

  return (
    <div className="flex flex-col gap-4 px-5 py-4">
      <div className="block">
        <span className="mb-1.5 block text-sm font-medium">Agent</span>
        <AgentSearchPicker
          aria-label="Agent"
          placeholder="Search agent"
          value={agentId}
          selectedLabel={agentLabel}
          onValueChange={value => onAgentIdChange?.(value)}
          onAgentPicked={onAgentPicked}
          disabled={agentPickerDisabled || onAgentIdChange == null}
          onBuildAgent={onBuildAgent}
        />
      </div>

      <label className="block">
        <span className="mb-1.5 block text-sm font-medium">Name</span>
        <input
          value={values.name}
          onChange={e => set('name', e.target.value)}
          placeholder="harness-daily-digest"
          className={auiInputClass('h-8')}
          required
        />
      </label>

      <div className="block">
        <div className="mb-1.5 flex items-center justify-between gap-3">
          <label htmlFor={taskFieldId} className="text-sm font-medium">
            Task
          </label>
          <Button.Ghost
            type="button"
            size="icon"
            aria-label="Edit task full screen"
            title="Full screen"
            className="size-7 shrink-0"
            onClick={handleOpenTaskFullScreen}
          >
            <Icon name="expand" className="size-4" />
          </Button.Ghost>
        </div>
        <textarea
          id={taskFieldId}
          value={values.task}
          onChange={e => set('task', e.target.value)}
          rows={3}
          placeholder={TASK_PLACEHOLDER}
          className={auiInputClass('resize-y py-2')}
          required
        />
        <ScheduleTaskFullScreenEditor
          open={taskFullScreen}
          value={values.task}
          onChange={handleTaskChange}
          onClose={handleCloseTaskFullScreen}
          placeholder={TASK_PLACEHOLDER}
        />
      </div>

      <fieldset>
        <legend className="mb-1.5 text-sm font-medium">Frequency</legend>
        <div className="rounded-t-lg border border-border p-4">
          <div className="flex flex-col gap-4">
            <div className="grid grid-cols-4 gap-1 rounded-lg border border-border bg-primary-bg p-1">
              {RECURRENCE_OPTIONS.map(opt => {
                const selected = values.recurrence === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    className={cn(
                      'rounded-md border px-2 py-2 text-sm font-medium transition-colors',
                      selected
                        ? 'border-primary-button-bg/40 bg-primary-button-bg/10 font-semibold text-primary-button-bg'
                        : 'border-transparent text-text-secondary hover:bg-ghost-button-hover',
                    )}
                    aria-pressed={selected}
                    onClick={() => selectRecurrence(opt.value)}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>

            {values.recurrence === 'custom' ? (
              <div className="block">
                <span className="mb-1.5 block text-sm font-medium">Cron expression</span>
                <input
                  aria-label="Cron expression"
                  value={values.customCron}
                  onChange={e => set('customCron', e.target.value)}
                  placeholder="0 */4 * * *"
                  spellCheck={false}
                  aria-invalid={!hasFiveCronFields(values.customCron)}
                  className={cn(auiInputClass('h-8'), 'font-mono')}
                />
                <span className="mt-1 block text-xs text-text-secondary">
                  minute hour day-of-month month day-of-week. Runs must be at least 1 hour apart.
                </span>
                {!hasFiveCronFields(values.customCron) ? (
                  <span className="mt-1 block text-xs text-failure-bg">Enter exactly 5 space-separated fields.</span>
                ) : null}
              </div>
            ) : null}

            {values.recurrence === 'weekly' ? (
              <fieldset>
                <legend className="mb-2 text-sm font-medium">Days</legend>
                <div className="flex gap-2">
                  {WEEKDAY_OPTIONS.map(day => {
                    const selected = values.weekdays.includes(day.value);
                    return (
                      <button
                        key={day.value}
                        type="button"
                        className={cn(
                          'min-w-0 flex-1 rounded-md border px-3 py-2 text-[0.8125rem] font-medium',
                          selected
                            ? 'border-primary-button-bg/40 bg-primary-button-bg/10 font-semibold text-primary-button-bg'
                            : 'border-border text-text-secondary hover:bg-ghost-button-hover',
                        )}
                        aria-pressed={selected}
                        onClick={() => toggleWeekday(day.value)}
                      >
                        {day.label}
                      </button>
                    );
                  })}
                </div>
              </fieldset>
            ) : null}

            <div className="flex gap-4">
              {values.recurrence === 'daily' || values.recurrence === 'weekly' ? (
                <div className="min-w-0 flex-1">
                  <span className="mb-1.5 block text-sm font-medium">Hour</span>
                  <PopoverSelect
                    aria-label="Hour"
                    value={String(values.hour)}
                    options={HOUR_OPTIONS}
                    onValueChange={value => set('hour', Number(value))}
                  />
                </div>
              ) : null}
              {values.recurrence !== 'custom' ? (
                <div className="min-w-0 flex-1">
                  <span className="mb-1.5 block text-sm font-medium">Minute</span>
                  <PopoverSelect
                    aria-label="Minute"
                    value={String(values.minute)}
                    options={MINUTE_OPTIONS}
                    onValueChange={value => set('minute', Number(value))}
                  />
                </div>
              ) : null}
              <div className="min-w-0 flex-1">
                <span className="mb-1.5 block text-sm font-medium">Timezone</span>
                <PopoverSelect
                  aria-label="Timezone"
                  value={values.timezone}
                  options={timezoneOptions}
                  onValueChange={value => set('timezone', value)}
                  menuClassName="w-full min-w-0"
                />
              </div>
            </div>
          </div>
        </div>
        <div className="rounded-b-lg border border-t-0 border-border bg-primary-button-bg/10 px-4 py-3">
          <div className="flex items-center gap-2">
            <Icon name="clock" className="size-4 shrink-0 text-primary-button-bg" />
            <span className="shrink-0 text-xs font-medium text-text-secondary">Schedule</span>
            <p className="min-w-0 flex-1 truncate text-sm text-text-primary">{cadence || '—'}</p>
            <code className="shrink-0 whitespace-nowrap font-mono text-[0.8125rem] font-bold text-text-secondary">
              {cron || '—'}
            </code>
          </div>
        </div>
      </fieldset>
    </div>
  );
}
