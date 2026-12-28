/** Below this many messages the full list stays mounted, so short chats keep plain DOM and animations. */
export const VIRTUALIZE_MESSAGE_THRESHOLD = 20;

export function shouldVirtualizeMessages(messageCount: number): boolean {
  return messageCount >= VIRTUALIZE_MESSAGE_THRESHOLD;
}

/** A replay mounts a runtime per turn, so it is windowed once its turns hold as many messages as a long chat. */
export function shouldVirtualizeTurns(turns: readonly { messages: readonly unknown[] }[]): boolean {
  if (turns.length <= 1) return false;
  return shouldVirtualizeMessages(turns.reduce((total, turn) => total + turn.messages.length, 0));
}
