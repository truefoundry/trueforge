import { describe, expect, it } from 'vitest';

import type { SessionEventItem } from '@/server/types.js';
import { MAIN_THREAD_ID } from '@/utils/sessionEventTimeline.js';
import { sessionOutputFilesFromEvents, sessionOutputFilesFromMessages } from '@/utils/sessionSandboxOutputs.js';

describe('sessionOutputFilesFromMessages', () => {
  it('collects sandbox_artifacts files from assistant messages and dedupes by path', () => {
    const messages = [
      {
        role: 'user',
        id: 't1-user',
        parts: [{ type: 'text', text: 'make a file' }],
      },
      {
        role: 'assistant',
        id: 't1-assistant',
        metadata: { custom: { turnId: 't1' } },
        parts: [
          {
            type: 'text',
            text: ['Ready:', '', '```sandbox_artifacts', '[report.csv](/tmp/report.csv)', '```'].join('\n'),
          },
        ],
      },
      {
        role: 'assistant',
        id: 't2-assistant',
        metadata: { custom: { turnId: 't2' } },
        parts: [
          {
            type: 'text',
            text: [
              'Updated:',
              '',
              '```sandbox_artifacts',
              '[report.csv](/tmp/report.csv)',
              '[notes.txt](/tmp/notes.txt)',
              '```',
            ].join('\n'),
          },
        ],
      },
    ];

    // Later message wins for order; files keep their fence order within that message.
    expect(sessionOutputFilesFromMessages(messages)).toEqual([
      { name: 'report.csv', path: '/tmp/report.csv', turnId: 't2' },
      { name: 'notes.txt', path: '/tmp/notes.txt', turnId: 't2' },
    ]);
  });

  it('puts files from newer messages above older ones', () => {
    const messages = [
      {
        role: 'assistant',
        id: 't1-assistant',
        metadata: { custom: { turnId: 't1' } },
        parts: [
          {
            type: 'text',
            text: ['```sandbox_artifacts', '[old.html](/tmp/old.html)', '```'].join('\n'),
          },
        ],
      },
      {
        role: 'assistant',
        id: 't2-assistant',
        metadata: { custom: { turnId: 't2' } },
        parts: [
          {
            type: 'text',
            text: ['```sandbox_artifacts', '[new.html](/tmp/new.html)', '```'].join('\n'),
          },
        ],
      },
    ];

    expect(sessionOutputFilesFromMessages(messages)).toEqual([
      { name: 'new.html', path: '/tmp/new.html', turnId: 't2' },
      { name: 'old.html', path: '/tmp/old.html', turnId: 't1' },
    ]);
  });

  it('returns an empty list when there are no sandbox fences', () => {
    expect(
      sessionOutputFilesFromMessages([
        { role: 'assistant', id: 't1-assistant', parts: [{ type: 'text', text: 'hello' }] },
      ]),
    ).toEqual([]);
  });
});

describe('sessionOutputFilesFromEvents', () => {
  it('collects sandbox_artifacts from root-thread model.message events, newest first', () => {
    const events: SessionEventItem[] = [
      {
        turnId: 't1',
        event: {
          type: 'model.message',
          id: 'm1',
          threadId: MAIN_THREAD_ID,
          createdAt: '2024-01-01T00:00:00.000Z',
          content: ['```sandbox_artifacts', '[old.csv](/tmp/old.csv)', '```'].join('\n'),
        },
      },
      {
        turnId: 't2',
        event: {
          type: 'model.message',
          id: 'm2',
          threadId: MAIN_THREAD_ID,
          createdAt: '2024-01-01T00:01:00.000Z',
          content: [{ type: 'text', text: ['```sandbox_artifacts', '[new.csv](/tmp/new.csv)', '```'].join('\n') }],
        },
      },
      {
        turnId: 't3',
        event: {
          type: 'model.message',
          id: 'm3',
          threadId: 'worker',
          createdAt: '2024-01-01T00:02:00.000Z',
          content: ['```sandbox_artifacts', '[skip.csv](/tmp/skip.csv)', '```'].join('\n'),
        },
      },
    ];

    expect(sessionOutputFilesFromEvents(events)).toEqual([
      { name: 'new.csv', path: '/tmp/new.csv', turnId: 't2' },
      { name: 'old.csv', path: '/tmp/old.csv', turnId: 't1' },
    ]);
  });
});
