import type { SessionHandle, UserInputPolicy, UserMessage } from '@truefoundry/trueforge-core/agent-session';

/**
 * A turn triggered by an automation rather than a client: a schedule run or a message on the agent's channel.
 * The server starts it on its own, so no client is attached.
 */
export interface TriggeredTurn<TTransaction> {
  session: SessionHandle<TTransaction>;
  input: UserMessage[];
  /** `none` starts the session's first turn; `auto` continues its last turn, cancelling it if it is still running. */
  previous_turn_id: 'none' | 'auto';
  /** Recorded as the turn's user. */
  userRef: string;
  /** Set when nobody can be prompted, as in a channel. Omit to pause for the user. */
  userInputPolicy?: UserInputPolicy;
}
