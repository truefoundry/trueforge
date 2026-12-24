// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { SourceCodeView } from '@/atoms/filePreview/SourceCodeView.js';

import { WithFakeMonaco } from '../../utils/fakeMonaco.js';

describe('SourceCodeView', () => {
  it('shows the code in a read-only editor with line numbers and folding', () => {
    render(<SourceCodeView code="print(1)" language="python" />, { wrapper: WithFakeMonaco });

    const editor = screen.getByTestId('monaco');
    expect(editor).toHaveTextContent('print(1)');
    expect(editor).toHaveAttribute('data-read-only', 'true');
    expect(editor).toHaveAttribute('data-line-numbers', 'on');
    expect(editor).toHaveAttribute('data-folding', 'true');
    expect(editor).toHaveAttribute('data-height', '100%');
  });

  it('renames Prism languages to their Monaco ids and keeps the rest', () => {
    const cases: [string | undefined, string][] = [
      ['markup', 'html'],
      ['bash', 'shell'],
      ['jsx', 'javascript'],
      ['tsx', 'typescript'],
      ['docker', 'dockerfile'],
      ['python', 'python'],
      ['json', 'json'],
      [undefined, 'plaintext'],
    ];
    for (const [language, expected] of cases) {
      const { unmount } = render(<SourceCodeView code="x" language={language} />, { wrapper: WithFakeMonaco });
      expect(screen.getByTestId('monaco')).toHaveAttribute('data-language', expected);
      unmount();
    }
  });
});
