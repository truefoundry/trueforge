# Yield-before-apply gaps (AgentThread / Orchestrator)

Contract (`packages/trueforge-core/src/core/runtime/AGENTS.md` and the comment above `AgentThread`):

```ts
yield event; // consumer persists (may throw)
mutateMemory(); // runs only after persistence succeeds
```

If the consumer throws at the `yield`, the generator must not have already mutated durable in-memory state. Canonical correct helpers: `appendToContext`, `overwriteContext`, capability-state yield, `cancel` (when consumed with an outer `yield` between generator steps), and orchestrator `send(TurnUserEvent[])` (`yield events` then `pendingTurnEvents.push`).

Below are current violations, ordered by ease of fix. Scope: `AgentThread.ts` + `AgentThreadOrchestrator.ts` only.

---

## 1. `mcpServerInitInfoById` updated before `MCP_INITIALIZE` is yielded — DONE

**Where:** `AgentThreadOrchestrator.processAgentStreamChunk` — `EventType.MCP_INITIALIZE`

**Fix applied:** `yield chunk` first, then `mcpServerInitInfoById.set(...)`.

---

## 2. `pendingSandboxCreatedEvents` enqueued before user-message context append — DONE

**Where:** `AgentThread.sendUserMessages`

**Fix applied:** Collect sandbox-created events locally; `push` onto `pendingSandboxCreatedEvents` only after `yield* appendToContext` returns.

---

## 3. Metrics mutated before yield — DONE

**Where:** `appendToContext`, `overwriteContext`, `stepToolResponse`, `execute` (iterations)

**Fix applied:** All metric updates run after the related `yield` / `yield*` resumes (`usage` + summarizations after append/overwrite; `total_tool_calls` after tool context append; `total_sub_agents` after create-subagent yields; `iterations++` after the LLM context append inside `stepLLMCall`, before any `AGENT_DONE` yield so sub-agent metric snapshots include the last iteration).

---

## 4. `pendingMCPAuth = false` with no yield inside `AgentThread.send` — DONE

**Where:** `AgentThread.send` / orchestrator `USER_MCP_AUTH_CONTINUE`

**Fix applied:** `send()` no longer clears the flag. Orchestrator yields `MCP_AUTH_CONTINUE`, then calls `thread.clearPendingMCPAuth()` on resume (no `applyToThread` for auth continue).

---

## 5. `convertedTools` / `tfyManagedServerNames` set before `MCP_INITIALIZE` yield — DONE

**Where:** `AgentThread.initTools` → `execute`

**Fix applied:** `initTools` returns conversion locals only. `execute` assigns `convertedTools` / `tfyManagedServerNames` only after initialize yield(s) resume and only when there is no auth requirement (auth path still returns without retaining conversion).

---

## 6. `AgentThread.send` applies context before yielding `USER_EVENTS_COMMIT` — DONE

**Where:** `AgentThread.send` — approval / client tool-response branch

**Fix applied:** Approvals/responses use `AGENT_CONTEXT_APPEND` with echoes on `output` (no mixed commit). `appendToContext` is plan → yield → apply.

---

## 7. `applyApprovalPolicies` mutates tool sets + context before yield — DONE

**Where:** `AgentThreadOrchestrator.applyApprovalPolicies`

**Fix applied:** Stage policy writes + `toPolicyDecisionAppend`; yield `APPROVAL_POLICY_APPLY` (like MCP auth continue); apply memory on resume. `USER_EVENTS_COMMIT` removed.

---

## 8. Sub-agent thread constructed before `THREAD_CREATED` is yielded — DONE

**Where:** `AgentThreadOrchestrator.processAgentStreamChunk` — `AGENT_CREATE_SUBAGENT`

**Fix applied:** Mint `thread_id`, yield `THREAD_CREATED` (built from chunk + id only), then on resume `createDynamicSubAgentThread` + `agentThreads.set`.

---

## Out of scope / already correct (do not “fix”)

| Path                                                                        | Notes                                                                                                                             |
| --------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `appendToContext` / `overwriteContext` / capability-state                   | Yield then mutate — model for the rest                                                                                            |
| `pendingMCPAuth = true` after auth-required yield                           | Correct                                                                                                                           |
| Orchestrator `send(TurnUserEvent[])` queue push                             | Yield batch then `pendingTurnEvents.push` — correct                                                                               |
| Sub-agent finish: `yield chunk` then metrics bucket + `agentThreads.delete` | Correct ordering for map/metrics move                                                                                             |
| `cancel` when orchestrator does `for (...) { yield event }`                 | Sync generator suspends at yield; mutate runs after outer resume — correct                                                        |
| `createTurn` initial user message                                           | Intentionally apply+persist atomically in `store.createTurn` (see `turn-runtime-executor.md` §8), not mid-turn yield-before-apply |
| Multi-`tool.response` yields then context append                            | Context append itself is yield-before-apply; atomicity across multiple public events is a separate durability topic               |

---

## Suggested fix order

1. ~~(1) MCP init map after yield~~ **done**
2. ~~(2) Sandbox-created queue after context append~~ **done**
3. ~~(3) Metrics post-yield~~ **done**
4. ~~(4) MCP auth flag clear after persist seam~~ **done**
5. ~~(5) Defer `convertedTools` assignment until after initialize yield~~ **done**
6. ~~(6)+(7) Plan-then-apply; approvals→append.output, policy→`APPROVAL_POLICY_APPLY`~~ **done**
7. ~~(8) Sub-agent create-after-persist~~ **done**

All listed gaps addressed.
