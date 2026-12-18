import { describe, expect, it } from 'vitest';

import { sessionOutputFilesFromMessages } from '@/utils/sessionSandboxOutputs.js';

describe('sessionOutputFilesFromMessages', () => {
  it('collects sandbox_artifacts files from assistant messages and dedupes by path', () => {
    const messages = [
      {
        role: 'user',
        parts: [{ type: 'text', text: 'make a file' }],
      },
      {
        role: 'assistant',
        parts: [
          {
            type: 'text',
            text: ['Ready:', '', '```sandbox_artifacts', '[report.csv](/tmp/report.csv)', '```'].join('\n'),
          },
        ],
      },
      {
        role: 'assistant',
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
      { name: 'report.csv', path: '/tmp/report.csv' },
      { name: 'notes.txt', path: '/tmp/notes.txt' },
    ]);
  });

  it('puts files from newer messages above older ones', () => {
    const messages = [
      {
        role: 'assistant',
        parts: [
          {
            type: 'text',
            text: ['```sandbox_artifacts', '[old.html](/tmp/old.html)', '```'].join('\n'),
          },
        ],
      },
      {
        role: 'assistant',
        parts: [
          {
            type: 'text',
            text: ['```sandbox_artifacts', '[new.html](/tmp/new.html)', '```'].join('\n'),
          },
        ],
      },
    ];

    expect(sessionOutputFilesFromMessages(messages)).toEqual([
      { name: 'new.html', path: '/tmp/new.html' },
      { name: 'old.html', path: '/tmp/old.html' },
    ]);
  });

  it('returns an empty list when there are no sandbox fences', () => {
    expect(sessionOutputFilesFromMessages([{ role: 'assistant', parts: [{ type: 'text', text: 'hello' }] }])).toEqual(
      [],
    );
  });
});
