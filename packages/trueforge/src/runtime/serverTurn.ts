import type { SessionHandle, UserMessage } from '@truefoundry/trueforge-core/agent-session';

/** A turn the server starts on its own, for a schedule run or a channel message. */
export interface ServerTurn<TTransaction> {
  session: SessionHandle<TTransaction>;
  input: UserMessage[];
  /** `none` starts the session's first turn; `auto` continues its last turn, cancelling it if it is still running. */
  previous_turn_id: 'none' | 'auto';
  /** Recorded as the turn's user. */
  userRef: string;
}
