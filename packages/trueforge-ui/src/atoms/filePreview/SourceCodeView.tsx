'use client';

import { useSlot } from '../../theme/SlotsProvider.js';

export type SourceCodeViewProps = {
  code: string;
  /** A Prism language id from file classification, or a Monaco id such as `html`. Unknown ids show as plain text. */
  language?: string | undefined;
};

// Classification names languages for Prism; Monaco spells some of them differently.
const MONACO_LANGUAGE: Record<string, string> = {
  markup: 'html',
  bash: 'shell',
  jsx: 'javascript',
  tsx: 'typescript',
  docker: 'dockerfile',
};

// Read-only Monaco gives code files VS Code's line numbers and fold arrows.
const SOURCE_EDITOR_OPTIONS = {
  readOnly: true,
  domReadOnly: true,
  lineNumbers: 'on',
  folding: true,
  showFoldingControls: 'always',
  renderLineHighlight: 'none',
  contextmenu: false,
};

/** Source text in a read-only code editor that fills its parent. */
export function SourceCodeView({ code, language }: SourceCodeViewProps) {
  const MonacoEditorCore = useSlot('MonacoEditorCore');
  const monacoLanguage = language == null ? 'plaintext' : (MONACO_LANGUAGE[language] ?? language);

  return <MonacoEditorCore value={code} language={monacoLanguage} height="100%" options={SOURCE_EDITOR_OPTIONS} />;
}

declare module '../../theme/SlotsProvider.js' {
  interface AtomSlots {
    SourceCodeView: typeof SourceCodeView;
  }
}
