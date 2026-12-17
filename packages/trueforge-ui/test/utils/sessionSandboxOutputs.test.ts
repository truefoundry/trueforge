import { describe, expect, it } from 'vitest';

import { sessionOutputFilesFromMessages } from '@/utils/sessionSandboxOutputs.js';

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

    expect(sessionOutputFilesFromMessages(messages)).toEqual([
      { name: 'report.csv', path: '/tmp/report.csv', turnId: 't2' },
      { name: 'notes.txt', path: '/tmp/notes.txt', turnId: 't2' },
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
