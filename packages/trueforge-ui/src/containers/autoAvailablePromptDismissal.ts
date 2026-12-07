const STORAGE_KEY = 'aui-auto-available-prompt-dismissed';

export function readAutoAvailablePromptDismissed(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function writeAutoAvailablePromptDismissed(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, '1');
  } catch {
    // When storage is blocked (private mode), the in-memory dismissal still hides it for this page load.
  }
}
