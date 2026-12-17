const THREAD_REF_PATTERN = /^slack:([^:]+):([^:]+):(.*)$/;

/** A Slack conversation thread: its workspace, channel, and parent message ts. */
interface SlackThread {
  teamId: string;
  channel: string;
  /** Empty for a DM outside a Slack thread, which is one thread. */
  threadTs: string;
}

/** `slack:<team>:<channel>:<thread_ts>`. */
export function slackThreadRef({ teamId, channel, threadTs }: SlackThread): string {
  return `slack:${teamId}:${channel}:${threadTs}`;
}

export function parseSlackThreadRef(threadRef: string): SlackThread {
  const match = THREAD_REF_PATTERN.exec(threadRef);
  const [teamId, channel, threadTs] = [match?.[1], match?.[2], match?.[3]];
  if (teamId === undefined || channel === undefined || threadTs === undefined) {
    throw new Error(`Not a Slack thread ref: ${threadRef}`);
  }
  return { teamId, channel, threadTs };
}
