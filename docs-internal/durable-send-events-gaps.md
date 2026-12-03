# Durable send-event inbox gaps

Status: implementation plan for gaps deferred by `turn-runtime-executor.md`.
Companion to `turn-runtime-redesign.md` §4.4 / Phase 7 and `turn-tickets.md` TF-OWN-15 / TF-OWN-10.

The in-memory executor already has the seam: `orchestrator.send()` validates → `yield`s the accepted batch → enqueues into `pendingTurnEvents` only on resume; `execute()` drains and applies. Durability at that seam was explicitly deferred. This doc plans **only** persist-on-accept and mark-consumed-on-apply for tip HITL send events.

Explicitly **out of scope** here (keep deferred):

- Offload / rebuild of a paused turn, keepalive TTL, ownership CAS / steal.
- `commitTurnTransition` / `active_executor_id` fencing of progress writes.
- Cross-replica owner forward.
- Extending inbox status beyond boolean `consumed` (pending/applied/rejected/discarded).

Rebuild replay of unconsumed rows is noted as a follow-on dependency of ownership rebuild, not part of this wiring.

---

## 1. Current state

| Layer                          | What exists                                                                                                                                 | Gap                                                                                                                                              |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Schema                         | `turn_inbound_events` (PG + SQLite): PK `(session_id, turn_id, event_id)`, `payload`, `consumed`, `created_at`; partial index on unconsumed | —                                                                                                                                                |
| Store API                      | `ISessionStore.insertTurnInboundEvents` (+ InMemory / PG / SQLite impls)                                                                    | No `listUnconsumedTurnInboundEvents` / `markTurnInboundEventsConsumed` on the interface (CHANGELOG / TF-OWN-15 claimed them; only insert landed) |
| `TurnHandle.send`              | Exposes `orchestrator.send()` accepted batches at the yield                                                                                 | `POST /events` does not persist each batch before resuming/enqueueing it                                                                         |
| `POST …/turns/{turnId}/events` | Mints ids, calls `turnHandle.send`, returns 201; TODO comment                                                                               | No durable write; crash after 201 loses the batch                                                                                                |
| Apply path                     | Approvals/responses → `AGENT_CONTEXT_APPEND` with echoes on `output`; policies → `APPROVAL_POLICY_APPLY`; mcp-auth → `MCP_AUTH_CONTINUE`    | No mark-consumed after those persists (`TODO(durable-inbox)` only on policy apply)                                                               |
| In-memory queue                | `pendingTurnEvents` is the hot queue                                                                                                        | Not reconstructed from inbox (ok until rebuild)                                                                                                  |

Failure contract already intended by the generator:

1. Invalid batch → throw before `yield` → nothing persisted, nothing enqueued.
2. Persist at `yield` throws → generator not resumed → `pendingTurnEvents` untouched.
3. Persist succeeds → resume → enqueue → `wake()`.
4. Apply must mark the inbox row consumed in the same durable step as the context/public-event write; if that step throws, the row stays `consumed=false` so a later rebuild can replay.

---

## 2. Design principles (narrowed)

1. **Inbox-first, store-free orchestrator and handle send path.** Orchestrator never calls the store. The HTTP handler owns insert at the handle's accept yield; `TurnHandle.persistExecutionEvent` owns mark-consumed on apply.
2. **Persist at the existing `yield`, mark at apply.** Do not invent `USER_EVENTS_COMMIT` again. Accepted ids are already on the yielded `TurnUserEvent`s; apply echoes carry the same `id` for mark-consumed.
3. **Pending = `consumed=false`.** Keep the boolean column. No status enum this iteration.
4. **Batch insert is atomic; mark-consumed is per apply step.** One `POST /events` batch inserts all accepted rows together (or none). Mark-consumed runs when that event is applied (may be one id for an approval append, or one id for a policy/mcp-auth internal event). Partial approvals already apply one decision at a time — each mark is scoped to the events that step consumed.
5. **No ownership fence yet.** Insert/mark use tip non-terminal checks already on the store methods. Exact `active_executor_id` CAS stays deferred with Phase 6.

---

## 3. Store API gaps

Add to `ISessionStore` (and InMemory / PG / SQLite):

```ts
interface ListUnconsumedTurnInboundEventsInput {
  session_id: string;
  turn_id: string;
}

interface MarkTurnInboundEventsConsumedInput {
  session_id: string;
  turn_id: string;
  /** Ids from the accepted TurnUserEvent.id / echo id. Empty = no-op. */
  event_ids: string[];
}

listUnconsumedTurnInboundEvents(
  input: ListUnconsumedTurnInboundEventsInput,
): Promise<TurnUserEvent[]>;

markTurnInboundEventsConsumed(
  input: MarkTurnInboundEventsConsumedInput,
): Promise<void>;
```

Rules:

- **List:** order by `event_id` asc (ULID = accept order). Only `consumed=false`. Tip must be non-terminal (same as insert / mark). Used later by rebuild; can land with mark-consumed even if nothing calls list yet.
- **Mark:** set `consumed=true` for the given ids on that tip. Idempotent for already-consumed ids (no error). Unknown id → invariant / not-found (fail closed so a bug cannot silently drop tracking). Tip must be non-terminal (same as insert / append).
- **Tests:** store contract — insert → list unconsumed → mark subset → list remainder; duplicate insert → `TurnEventAlreadyExistsError`; mark empty no-op; terminal tip rejects insert/list/mark.

Until list is needed for rebuild, shipping mark-consumed alone unblocks the live path; still add list in the same PR so the inbox API is complete and matches TF-OWN-15.

---

## 4. Persist on accept (`POST /events`)

`TurnHandle.send()` exposes the orchestrator's accept yield without owning the store. The HTTP handler inserts each accepted batch before resuming the generator:

```ts
for await (const batch of turnHandle.send(events)) {
  await sessionStore.insertTurnInboundEvents({
    session_id: sessionId,
    turn_id: turnId,
    events: batch,
  });
}
```

Notes:

- Ids are minted in `POST /events` (already) before `send`; insert uses those ids. Duplicate POST with client-retried same ids is not in scope (no idempotency key); a second logically-duplicate approval is rejected by validation against context / queued events before yield.
- The store accepts `TurnUserEvent` directly. The DB derives indexed `event_id` / `created_at` columns and stores only `TurnUserEventMessage` in `payload`; reads reconstruct the full event.
- Per-turn lock (executor §7): if not already wrapping `send()`, acquire it around validate → insert → enqueue so concurrent POSTs cannot interleave across the `await insert`.
- The handler must insert while the generator is suspended at the accept yield. Resuming the generator enqueues the batch; draining it to completion wakes the executor.
- **Internal child→parent `LLMToolMessage` path** does not use this inbox (reconstructable from execution; executor §4.3). Only `TurnUserEvent` batches from `POST /events` / `TurnHandle.send`.

---

## 5. Mark consumed on apply

Every apply path that accepts a durable inbound user event must mark its id consumed **after** the context / public-event store writes succeed, still before yielding to SSE (persist-before-stream for the public echo stays as today).

| Apply yield                                                                                 | Persist today                                                   | Mark-consumed                                                                                                       |
| ------------------------------------------------------------------------------------------- | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `AGENT_CONTEXT_APPEND` with `output` containing `user.tool_approval` / `user.tool_response` | `appendToThreadContext` + `appendToEvents(output)`              | After those writes: `markTurnInboundEventsConsumed` for each echo `id` in `output` that is a user approval/response |
| `APPROVAL_POLICY_APPLY`                                                                     | context appends + mcp patches + `appendToEvents([event.event])` | After those writes: mark `event.event.id` (replace the existing TODO)                                               |
| `MCP_AUTH_CONTINUE`                                                                         | `patchThreadsMCPAuth` + `appendToEvents([event.event])`         | After those writes: mark `event.event.id`                                                                           |

Implementation sketch inside `persistExecutionEvent`:

```ts
// after successful append/patch/events writes for that case:
const consumedIds = inboundEventIdsFrom(event); // type-specific
if (consumedIds.length > 0) {
  await this.store.markTurnInboundEventsConsumed({
    ...scope,
    event_ids: consumedIds,
  });
}
```

Ordering per event:

1. Durable context / capability / mcp patches.
2. Durable public event row(s) (`appendToEvents`).
3. Mark inbox consumed.
4. `yield` public echo to the stream.

If (1)–(3) throw, generator does not advance in-memory apply side effects that already followed yield-before-apply for that step — and the inbox row stays unconsumed.

**Atomicity note:** today these are sequential store calls (same as policy apply). Collapsing insert+apply into one `commitTurnTransition` is deferred. Acceptable interim: insert is already durable before enqueue; mark-consumed is best-effort sequential with context/events. A crash between `appendToEvents` and mark-consumed leaves an unconsumed row whose public event + context already exist — rebuild must treat “already applied in context” as validation rejection / skip, not double-apply (same as redesign: approval for an already-resolved action is invalid). Document that as the known window until Phase 6/7 bundle the write.

---

## 6. HTTP / handler

`postTurnEventsHandler`:

1. Auth + load tip + resolve live handle (409 if none — no rebuild this iteration).
2. Mint `id` / `created_at` on each body item.
3. Drain `turnHandle.send(events)` and insert each yielded batch before requesting the next item.
4. Return `{ data: events }` 201.

Invalid → 4xx, no inbox rows. Persist throw → 5xx, and the suspended batch is not enqueued.

---

## 7. Follow-on (not this plan)

When ownership rebuild lands (`turn-steal.md` / TF-OWN-9):

1. After claim + snapshot restore, `listUnconsumedTurnInboundEvents`.
2. Re-hydrate `pendingTurnEvents` (or equivalent) in accept order **before** the first `execute()` scheduling pass.
3. Skip / reject apply when context already shows the action resolved (crash window in §5).

Until then, unconsumed rows are durable audit + future replay fuel; the hot path still relies on the in-memory queue after a successful insert+enqueue.

---

## 8. Tests

Store:

- Insert batch → list unconsumed equals batch order.
- Mark subset → only remainder listed; second mark of same ids is idempotent.
- Duplicate `event_id` on tip → `TurnEventAlreadyExistsError`.
- Terminal tip → insert/mark rejected.

Handler / integration:

- `POST /events`: insert called with minted ids while `TurnHandle.send` is suspended, **before** `pendingTurnEvents` grows; if insert rejects, queue unchanged and execution remains paused.
- Approval apply: after `AGENT_CONTEXT_APPEND` persist, mark-consumed called with the approval event id; public `user.tool_approval` still streams.
- Policy apply: mark `event.event.id` after patches + appendToEvents.
- MCP auth continue: mark continue event id after patch + appendToEvents.
- `POST /events` happy path: row exists with `consumed=false` immediately after 201 and before apply completes; after apply, `consumed=true`.
- Persist failure at send: 5xx, no queue, turn still paused, no inbox row (or rolled back).
- Existing concurrency / dedupe tests from executor §9 still pass with the insert `await` under the per-turn lock.

---

## 9. Suggested work order

1. Store: `markTurnInboundEventsConsumed` + `listUnconsumedTurnInboundEvents` (InMemory, PG, SQLite) + contract tests.
2. `TurnHandle.send`: expose accepted batches at the yield; `POST /events` inserts each batch before resuming the generator.
3. `persistExecutionEvent`: mark-consumed on approval/response append, policy apply, mcp-auth continue.
4. Integration tests for POST → inbox pending → apply → consumed.
5. Leave rebuild hydrate for the ownership ticket; link this doc from TF-OWN-10 / Phase 7.

Done when: a client `POST /events` approval is durable in `turn_inbound_events` before the in-memory queue mutates, and is marked consumed when its apply transition persists context + public echo — without requiring `commitTurnTransition` or rebuild yet.
