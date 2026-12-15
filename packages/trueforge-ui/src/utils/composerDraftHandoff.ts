/** Text kept across a chat remount so switching Assistant / a saved agent keeps the typed draft. */
let pendingComposerDraft: string | undefined;

export function stashComposerDraftHandoff(text: string): void {
  pendingComposerDraft = text;
}

export function takeComposerDraftHandoff(): string | undefined {
  const text = pendingComposerDraft;
  pendingComposerDraft = undefined;
  return text;
}
