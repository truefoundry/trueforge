// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { NotebookPreview } from '@/atoms/filePreview/NotebookPreview.js';

import { WithFakeMonaco } from '../../utils/fakeMonaco.js';

function notebookText(cells: unknown[], metadata: unknown = { language_info: { name: 'python' } }) {
  return JSON.stringify({ nbformat: 4, nbformat_minor: 5, metadata, cells });
}

describe('NotebookPreview', () => {
  it('renders markdown cells, code cells and stream outputs in order', () => {
    render(
      <NotebookPreview
        text={notebookText([
          { cell_type: 'markdown', source: ['# Analysis\n', 'Findings below'] },
          {
            cell_type: 'code',
            execution_count: 1,
            source: 'total = 1 + 2',
            outputs: [{ output_type: 'stream', name: 'stdout', text: ['3\n'] }],
          },
        ])}
      />,
    );

    expect(screen.getByText('Analysis')).toBeInTheDocument();
    expect(document.body.textContent).toContain('total = 1 + 2');
    expect(screen.getByText('3')).toBeInTheDocument();
  });

  it('strips terminal colors from error output', () => {
    render(
      <NotebookPreview
        text={notebookText([
          {
            cell_type: 'code',
            source: 'boom()',
            outputs: [
              {
                output_type: 'error',
                ename: 'NameError',
                evalue: "name 'boom' is not defined",
                traceback: ['\u001b[0;31mNameError\u001b[0m: name boom is not defined'],
              },
            ],
          },
        ])}
      />,
    );

    expect(screen.getByText('NameError: name boom is not defined')).toBeInTheDocument();
    expect(document.body.textContent).not.toContain('[0;31m');
  });

  it('shows png output as a data uri image', () => {
    render(
      <NotebookPreview
        text={notebookText([
          {
            cell_type: 'code',
            source: 'plot()',
            outputs: [{ output_type: 'display_data', data: { 'image/png': 'iVBORw0KGgo=', 'text/plain': '<Figure>' } }],
          },
        ])}
      />,
    );

    expect(screen.getByRole('img', { name: 'Notebook output' })).toHaveAttribute(
      'src',
      'data:image/png;base64,iVBORw0KGgo=',
    );
  });

  it('keeps script bearing html output in a script-free sandbox, never in the page', () => {
    const html = '<div id="out">table</div><script>window.top.document.title = "pwned"</script>';
    render(
      <NotebookPreview
        text={notebookText([
          {
            cell_type: 'code',
            source: 'show()',
            outputs: [{ output_type: 'execute_result', data: { 'text/html': html } }],
          },
        ])}
      />,
    );

    const frame = screen.getByTitle('Notebook output');
    expect(frame.tagName).toBe('IFRAME');
    expect(frame).toHaveAttribute('sandbox', '');
    expect(frame.getAttribute('srcdoc')).toContain(html);
    expect(document.getElementById('out')).toBeNull();
    expect(document.querySelector('script')).toBeNull();
  });

  it('caps the rendered cells and says how many were left out', () => {
    const cells = Array.from({ length: 105 }, (_, index) => ({ cell_type: 'raw', source: `cell ${index}` }));
    render(<NotebookPreview text={notebookText(cells)} />);

    expect(screen.getByText('Showing the first 100 of 105 cells.')).toBeInTheDocument();
    expect(screen.getByText('cell 99')).toBeInTheDocument();
    expect(screen.queryByText('cell 100')).not.toBeInTheDocument();
  });

  it('cuts very long output text', () => {
    render(
      <NotebookPreview
        text={notebookText([
          {
            cell_type: 'code',
            source: 'big()',
            outputs: [{ output_type: 'stream', name: 'stdout', text: 'x'.repeat(25_000) }],
          },
        ])}
      />,
    );

    expect(document.body.textContent).toContain('output cut at 20,000 characters');
  });

  it('shows a notebook it cannot render as json text', () => {
    render(<NotebookPreview text={'{"nbformat":3,"worksheets":[]}'} />, { wrapper: WithFakeMonaco });

    expect(screen.getByTestId('monaco').textContent).toContain('"worksheets"');
    expect(screen.queryByTitle('Notebook output')).not.toBeInTheDocument();
  });

  it('shows text that is not json as raw text', () => {
    render(<NotebookPreview text="not a notebook" />, { wrapper: WithFakeMonaco });

    expect(screen.getByTestId('monaco')).toHaveTextContent('not a notebook');
  });
});
