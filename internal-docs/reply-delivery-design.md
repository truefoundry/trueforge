# Agent Reply Delivery — cross-channel design

How an agent turn's output is delivered back to the user's channel. Supersedes the interim
placeholder→edit + char-trim in `consumer/messageHandler.ts`, which are Slack-shaped stopgaps.

## Why the current approach is wrong

- **Placeholder → `editMessage`** taints every reply with a permanent **"(edited)"** marker, and
  presumes the platform can edit — many can't (WhatsApp, SMS). It's a Slack-ism.
- **Character-boundary trimming/splitting** cuts through markdown (code fences, tables, lists),
  is arbitrary, and hard-codes one platform's byte limit. Also a Slack-ism.
- Both bake Slack's limits/semantics into the consumer. WhatsApp, Teams, Discord, Telegram differ on
  every axis (limit, formatting, editability, files, streaming), so this does not generalize.

## Principles

1. **The final reply is one clean, un-"edited" artifact.** Progress/acknowledgment is shown with a
   _separate_ affordance, never by editing a placeholder into the answer.
2. **Never cut content mid-structure.** Preserve formatting. Overflow is handled by first-class
   mechanisms (file/snippet/canvas, or semantic splitting), chosen per platform — never a raw byte cut.
3. **Model the reply once, render per channel.** A normalized, channel-agnostic reply object is
   rendered by a capability-aware, per-platform delivery strategy.
4. **Use each platform's best available affordance** for acknowledgment, formatting, long content, and
   (optionally) streaming — driven by a capability descriptor, not `if (slack)`.
5. **Delivery is idempotent.** A durable per-turn delivery record makes redelivery safe (no dup, no
   re-edit).

## The abstraction

- **`AgentReply`** (normalized, produced from the turn's terminal state; later also from its event
  stream): `{ markdown: string; attachments?: File[]; citations?: …; status?: 'ok'|'cancelled'|'error' }`.
- **`ChannelDelivery`** (one impl per platform), with a **capability descriptor** and three verbs:
  - `capabilities`: `{ maxChars, formatting, canEdit, canUploadFiles, canReact, canType, canStream }`.
  - `acknowledge(thread, sourceMessage)` → returns a handle to clear later (progress affordance).
  - `deliver(thread, reply)` → renders + posts the final reply per this platform's rules.
- **Lean on the Chat SDK adapter for primitives** (`postMessage`/`editMessage`/`addReaction`/
  `startTyping`/`files`/`stream`) — the _strategy_ (which affordance, overflow handling, streaming
  choice) is ours and lives in `ChannelDelivery`; it reads the capability descriptor.

## Strategy per concern

### Acknowledgment / "thinking" — no edited placeholder

Prefer, in order of availability, whichever leaves the final answer a single clean message:

1. **Reaction on the user's message** (👀 / ⏳), removed when the reply posts. No extra message, no
   edit. (Slack/Discord/Teams support reactions — adapter has `addReaction`/`removeReaction`.)
2. **Native typing/assistant status** (`startTyping` → Slack assistant `setStatus`; Teams typing).
3. **Last resort only:** a placeholder that is **deleted** (not edited) and the answer posted fresh.

Never edit a placeholder into the final answer.

### Final delivery + overflow — no trimming

- **Fits one message** (within `maxChars`, formatting intact) → post one message. Done.
- **Exceeds the limit:**
  - **Platforms with files** (Slack/Discord/Teams — Slack adapter has `files.uploadV2` + snippets):
    post a short preamble message + the **full content as a snippet/file** (or Slack canvas). This is
    the _best_ UX for long agent output (reports, code) — expandable, formatted, no length cap.
  - **Platforms without files** (WhatsApp/SMS): split on **semantic boundaries** (paragraph/section,
    never mid code-fence) into continuation messages.
- **Formatting**: render the reply's markdown to the platform's native format via the adapter
  (Slack mrkdwn / `markdown` blocks; WhatsApp limited; etc.). Pick `text` vs `markdown_text` vs blocks
  by content + limits — the delivery strategy owns this decision, not the caller.

### Streaming — optional, later, same interface

Where it improves perceived latency _and_ the platform streams cleanly (Slack `chat.startStream`,
Teams native DM), stream the turn's deltas into **one** message (no "edited" tag, stays under the
per-append limit, grows in place); overflow still spills to a file past message capacity. This is a
perceived-latency enhancement layered behind `ChannelDelivery.deliver`, not a correctness requirement.

### Idempotency

A durable per-turn delivery record (`turnId → delivered`), checked before delivering and set after, so
a NATS redelivery/crash doesn't double-post or re-edit. (Same store as the dedupe PR; regional under
gateway stickiness.)

## Per-channel capability matrix

Slack numbers verified from the API docs / adapter; others approximate — **confirm in a spike**.

| Channel  | Max message                                            | Formatting            | Edit | Files/snippets                           | Streaming                 | Reactions | Typing/status         |
| -------- | ------------------------------------------------------ | --------------------- | ---- | ---------------------------------------- | ------------------------- | --------- | --------------------- |
| Slack    | text ~40k / markdown_text 12k / section 3k / 50 blocks | mrkdwn + blocks       | yes  | yes (`files.uploadV2`, snippets, canvas) | native `chat.startStream` | yes       | assistant `setStatus` |
| Teams    | ~28k (approx)                                          | HTML / adaptive cards | yes  | yes                                      | native (DM)               | limited   | typing                |
| Discord  | 2000 (embeds ~4k)                                      | markdown              | yes  | yes (attachments)                        | post+edit                 | yes       | typing                |
| WhatsApp | ~4096                                                  | limited (b/i/mono)    | no   | yes (media/doc)                          | buffered                  | limited   | no                    |
| Telegram | ~4096                                                  | markdown / HTML       | yes  | yes                                      | draft / post+edit         | yes       | typing                |

## Implementation — shipped in one PR (G-PR 8)

Done in a single PR (not staged):

- **Delivery abstraction** — `src/channels/delivery/`: `ChannelDelivery` (`acknowledge` + `deliver`),
  `resolveChannelDelivery` registry, `isPermanentDeliveryError`. Consumer refactored to
  acknowledge → `awaitTurn` → deliver.
- **Slack delivery** — acknowledge = **assistant status** (`setStatus` "Thinking…", refreshed ~90s;
  safe no-op if unsupported); deliver = one clean message, **overflow → Markdown snippet**; no edits,
  no trimming.
- **Error classification** — `term()` permanent Slack `PlatformError`s
  (`msg_too_long`/`invalid_*`/`channel_not_found`/`not_in_channel`/`is_archived`/…); `nak()` transient
  (429, `internal_error`, `service_unavailable`, 5xx, network). Stops the poison loop.
- Removed the interim placeholder-edit + char-trim.

**Later (not in this PR):** idempotent delivery record (`turnId → delivered`, needs a writable store);
streaming strategy (Slack `chat.startStream`) behind the same interface; per-platform formatting +
semantic split for file-less platforms; additional channels implementing `ChannelDelivery`.

## Decisions

- **Acknowledgment = status style** (`setStatus` "Thinking…"), not a reaction and not an edited
  placeholder. Safe no-op where the platform lacks a status affordance.
- **Long content on Slack = snippet/file** (with a short preamble) above ~39k chars; canvas/multi-block
  can be revisited later.

## Open questions

1. **Idempotency store** — regional gateway Redis vs a new writable NATS-KV bucket (own PR).
2. **Status in plain channels** — confirm `setStatus` renders acceptably on a channel @mention (vs the
   assistant DM container); if not, decide the channel fallback (currently: no visible ack, safe no-op).
