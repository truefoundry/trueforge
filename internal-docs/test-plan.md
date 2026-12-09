Given the current state (two channels — `tf-chat` app `A0BEMTYJ5K2` and `tf-chat-2` app `A0BK1UHSZ5E`, both under tenant `truefoundry`), here's what actually exercises what we've built so far.

**Per-app identity and isolation** — the core multi-tenancy requirement. Mention bot 1 in its workspace, confirm it replies with its own identity (posted via its own bot token) and the log line shows `channelId=ch_example_slack`, `agentId=support-bot`. Do the same for bot 2, confirm `channelId=tf-chat-2`, `agentId=bot-2`, and that it never replies using bot 1's identity or vice versa. Fire messages at both roughly simultaneously if you can (two terminal windows, mention both back-to-back) — nothing should cross-talk, and you should see two separate "Slack auth completed" lines with different `botUserId`s.

**Mention → existing-thread routing**, per app. Mention the bot once in a thread → expect the "👋 got your mention" reply and `known=false` in the log for that first message. Reply again in the _same_ thread without mentioning it → expect "Still here — got your follow-up" and `known=true`. Reply in a different, never-mentioned thread without a mention → expect it silently ignored (no reply, log shows "not a mention/DM and thread not known — ignoring"). Do this independently on both apps to confirm one app's known-threads don't bleed into the other's (they're keyed by `tenant:channel.id:threadId`, so channel id alone should separate them even though both share tenant `truefoundry`).

**DM behavior** — worth specifically checking since it was never manually verified: DM the bot directly. First DM should hit `processNewMention` (marks the thread known), a follow-up DM should hit `processExistingThread`. Confirm both apps' DMs work independently.

**Self-message filtering** — since the bot's own replies land back in Slack as message events, confirm you don't get a reply-to-your-own-reply loop. You likely won't see it logged (that's a `debug`-level "ignoring own message" line, probably below your log level), but the absence of a loop is the real signal.

**Unknown/misrouted paths** — curl or hit the webhook URL with a made-up channel name (`.../truefoundry/v1/agent-channels/nope/webhook`) and confirm a 200 ack with no crash and an "unknown agent-channel" log line. Also try the right channel name under the wrong tenant path segment (`.../acme/v1/agent-channels/tf-chat/webhook`) — should also 200-ack-and-ignore, same as the tenant mismatch you hit earlier.

**Signature verification** — send a request to a valid channel URL with a tampered or missing Slack signature header; expect a 401, not a 200. This is the one path Slack itself won't exercise for you since it always signs correctly, so it's worth a manual curl.

**Restart-and-retest** — since the "known thread" tracking is currently an in-memory, process-local placeholder (not the real Redis store yet — that's Gateway PR 2), restarting the gateway wipes it. If you restart mid-test and reply in a thread that was "known" before, expect it to fall back to being ignored (not a bug — just the known current limitation, good to confirm you understand it rather than be surprised by it).

If any of these misbehave, paste me the log line (with the fixed error-serialization, we should get real messages/stacks now) and I'll dig in.
