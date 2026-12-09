# Agent Channels — Observability Plan

Observability for the agent-channels pipeline. Goal: know it's healthy, catch silent failures, and localize the "responses are slow" signal to a specific stage.

## Tracing

Because the standard trace exporter ships spans to the customer's OTEL endpoint, **channel plumbing spans must not land there.** Plan:

- **Channel plumbing (receive / resolve / publish / consume / await / deliver) → metrics + structured logs only.** No spans on the customer-facing exporter.
- Do **not** attach channel plumbing spans to the customer's request/agent-run trace (they'd surface in the customer's tooling and leak internal topology).
- **There is no separate internal-only trace stream.** The gateway resolves a _single_ traces endpoint (`OTEL_EXPORTER_OTLP_TRACES_ENDPOINT || COMMON || TFY_..._TRACES_ENDPOINT` — the TFY one is only a fallback + auth-header switch) and exports all spans there via one processor; whether that endpoint is "internal" is a deployment-config choice, not per-span routing. What exists internally: a per-request **`shouldTrace`** opt-in/sampling gate, and a `SelectivePropagator` that starts external requests as fresh roots and only continues trace context across **internal gateway-to-gateway hops** carrying the internal secret (`TFY_INTERNAL_LOCALHOST_ID_HEADER` + `TFY_INTERNAL_ENABLE_TRACE_CONTEXT_PROPAGATION`).
- So if we later want channel-plumbing spans **without** them reaching a customer collector, that's real work — add a dedicated exporter/processor, or rely on the endpoint config + `shouldTrace` sampling — **not** a flag flip. Default stance for v1.1: **metrics + logs only**; channel spans deferred.

## Metrics(`llm_gateway_agent_channel_*`)

**Receiver / webhook**

| Metric                 | Type      | Labels                                    | Notes                                                                             |
| ---------------------- | --------- | ----------------------------------------- | --------------------------------------------------------------------------------- |
| `webhook_events_total` | Counter   | `channel_type, event_type, result`        | `result`: accepted / ignored / url_verification / bad_signature / unknown_channel |
| `webhook_ack_ms`       | Histogram | `channel_type, result`                    | receive → 200 ack; buckets ≤3s (Slack window)                                     |
| `session_resolve_ms`   | Histogram | `result` (created/reused/error)           | `getOrCreateSession` — hot-path latency suspect                                   |
| `create_turn_ms`       | Histogram | `result` (ok/error)                       | `createTurn` read-to-`turn.created` — hot-path latency suspect                    |
| `publish_total`        | Counter   | `result` (ok/duplicate/stream_full/error) | `stream_full` = NATS backpressure                                                 |

**Queue**

| Metric                        | Type      | Labels         | Notes                                                                   |
| ----------------------------- | --------- | -------------- | ----------------------------------------------------------------------- |
| `queue_wait_ms`               | Histogram | `channel_type` | `publishedAt` → consumer pickup; needs timestamp on the message (below) |
| `consumer_pending`            | Gauge     | `gateway_id`   | durable `num_pending` (backlog); periodic scrape of consumer info       |
| `consumer_up`                 | Gauge     | `gateway_id`   | pull loop alive for this gateway                                        |
| `consume_loop_errors_total`   | Counter   | `gateway_id`   | the caught `consume loop error, retrying` path                          |
| `delivery_attempts`           | Histogram | `channel_type` | `deliveryCount` at terminal outcome (how often we redeliver)            |
| `max_deliver_exhausted_total` | Counter   | `channel_type` | **must-have #1** — from the MAX_DELIVERIES advisory                     |

**Consumer / delivery**

| Metric                     | Type      | Labels                                                           | Notes                                                       |
| -------------------------- | --------- | ---------------------------------------------------------------- | ----------------------------------------------------------- |
| `turn_wait_ms`             | Histogram | `status` (completed/no_output/cancelled/timeout/error)           | **must-have #4** — buckets past 61m                         |
| `turn_timeout_total`       | Counter   | `channel_type`                                                   | turns that hit the ~61m ceiling                             |
| `post_ms`                  | Histogram | `channel_type, result`                                           | Slack post latency                                          |
| `post_failures_total`      | Counter   | `reason` (rate_limited/channel_not_found/token_invalid/other)    | token/permission/throttle signal                            |
| `messages_processed_total` | Counter   | `result` (delivered/no_output/retried/terminated), `term_reason` | ack/nak/term outcomes                                       |
| `end_to_end_ms`            | Histogram | `channel_type`                                                   | **must-have #3** — receive → reply posted; buckets past 61m |

**Buckets to add**

- `ackBucketsMs` (≤3s): `[5,10,25,50,100,250,500,1000,1500,2000,2500,3000,5000]`
- `queue_wait_ms` / `post_ms` / `session_resolve_ms` / `create_turn_ms`: reuse `auxiliaryLatencyBucketsMs` / `requestLatencyBucketsMs`.
- `turnDurationBucketsMs` (past 61m): `[1000,5000,15000,30000,60000,120000,300000,600000,900000,1800000,2700000,3600000,3720000]` — the `3720000` (62m) bucket catches turns pinned at the ceiling.

## Logging

- Thread a **correlation id** (`slack_event_id`, plus `turn_id`) through receiver → consumer logs so a single message is traceable end-to-end; add `gateway_id` and `delivery_count` to the child logger.
- Log **stage transitions with timings** at INFO (received / turn created / published / picked up / delivered) and failures at ERROR with a `reason` (`errorFields` already in use).
- **Do not log message content** — ids and metadata only (privacy). This matters because channel payloads are end-user messages.

## Alerts

| Alert                  | Expr (sketch)                                               | Sev             | Why                                                             |
| ---------------------- | ----------------------------------------------------------- | --------------- | --------------------------------------------------------------- |
| MaxDeliverExhausted    | `increase(..._max_deliver_exhausted_total[15m]) > 0`        | page            | silent reply loss, no DLQ                                       |
| WebhookAckSlow         | p99 `..._webhook_ack_ms` > 2s                               | warn            | approaching Slack's 3s → retries/duplicate turns                |
| ConsumerDown           | `..._consumer_up == 0` while events arriving                | page            | a gateway stopped draining its own turns                        |
| ConsumerBacklogGrowing | `..._consumer_pending` rising / above N                     | warn            | stuck or under-provisioned consumer                             |
| EndToEndLatencyHigh    | p99 `..._end_to_end_ms` > SLO                               | warn            | user-facing slowness (SLO, generous)                            |
| ChannelOverheadHigh    | p99 `queue_wait_ms + post_ms` > threshold                   | warn            | our overhead (excludes agent compute) — the real latency signal |
| PublishStreamFull      | `increase(..._publish_total{result="stream_full"}[5m]) > 0` | warn            | NATS backpressure/overload                                      |
| PostFailures           | rate `..._post_failures_total{reason=~"token_invalid        | rate_limited"}` | warn                                                            |
| WebhookVerifyFailures  | spike in `webhook_events_total{result="bad_signature"}`     | warn            | misconfig or spoof attempt                                      |
| TurnTimeouts           | `increase(..._turn_timeout_total[1h]) > 0`                  | warn            | turns hitting the 61m ceiling                                   |

## Dashboards & SLOs

- **Pipeline funnel**: webhook accepted → published → delivered (spot where messages drop).
- **Latency breakdown** (stacked): ack, queue_wait, turn_wait, post — makes "why slow" obvious at a glance.
- **Turn-duration heatmap** (`turn_wait_ms`) — distribution vs the 61m ceiling.
- **Per-gateway backlog** (`consumer_pending`, `consumer_up`).
- **Errors**: nak/term/exhausted breakdown; post-failure reasons; verify failures.
- Views sliced by `tenant_name` and `channel_type`.
- **SLOs**: delivery success = delivered / accepted-webhook-events; channel-overhead p99 (end_to_end − turn_wait) as the latency SLO with an error budget. Keep the agent-compute portion out of the SLO.

## Instrumentation changes needed in code

- **Add timestamps to** `SessionMessage` (`src/channels/types.ts`): `receivedAt` (set when the webhook first receives the event) and `publishedAt` (set at publish). Without these, `queue_wait_ms` and `end_to_end_ms` can't be computed at the consumer. (`msg.info.timestampNanos` gives enqueue time but not the true user-message receive time.)
- **MAX_DELIVERIES advisory listener** (new, small): subscribe to `$JS.EVENT.ADVISORY.CONSUMER.MAX_DELIVERIES.AGENT_CHANNEL_SESSIONS.`* → emit `max_deliver_exhausted_total` + ERROR log with stream seq. Pairs with the existing `TODO: … or add a DLQ` in `consumer.ts`.
- `consumer_pending` **scraper**: periodic `jsm.consumers.info(stream, durable)` for this gateway's durable → set the gauge; also drives the backlog alert.
- **Metric hooks**: `webhookHandler.ts` (events/ack/session_resolve/create_turn), `publisher.ts` (publish_total incl. stream_full), `consumer.ts` (consumer_up/pending/loop_errors/delivery_attempts), `messageHandler.ts` (queue_wait/turn_wait/post/post_failures/messages_processed/end_to_end).
- **Turn status classification** in `awaitTurn.ts`: return completed / no_output / cancelled / timeout so `turn_wait_ms{status}` and `turn_timeout_total` are meaningful (also feeds the cancelled-turn handling from the prod plan's G-PR 5).
- Reuse what the gateway already has (don't reinvent)
  - **Metrics — Prometheus (**`prom-client`**).** Convention: names prefixed `llm_gateway_`_, Counters/Histograms/Gauges lazily initialized (`src/metrics/prometheus.ts`), scraped on the existing `/metrics` route. Shared buckets: `requestLatencyBucketsMs` (0…**300000** = 5m), `auxiliaryLatencyBucketsMs`, `interTokenLatencyBucketsMs`. → **We add** `llm_gateway_agent_channel_`_ **metrics in the same registry.**
  - **Tracing — OTel NodeSDK** with **two** OTLP trace exporters: a TFY-internal one (`TFY_OTEL_EXPORTER_OTLP_TRACES_ENDPOINT`) and a **standard/customer-facing** one (`OTEL_EXPORTER_OTLP_TRACES_ENDPOINT`). `TfyTracingSpanProcessor` stamps tenant/subject on spans. → **This is exactly why we're cautious about channel spans (see Tracing decision).**
  - **Logging — structured** `log` (`src/channels/logger.ts`) with `.child({...})` and `errorFields(error)`; channel logs already carry `tenant / agentChannelId / sessionId / turnId`.
    Label discipline: the shared `PROMETHEUS_METRIC_LABELS` (`username`, `model_name`, …) don't fit channels — use a **channel-specific label set**: `tenant_name`, `channel_type`, `gateway_id`, and a `result`/`status`/`reason`. **Never** put `session_id`, `turn_id`, `thread_id`, or `slack_event_id` in metric labels (unbounded cardinality) — those belong in logs/traces.

## Open questions / decisions

- **Advisory vs in-handler** for exhaustion detection — advisory is durable-agnostic and catches pre-handler failures; confirm the gateway's global NATS cred can subscribe to `$JS.EVENT.ADVISORY.>`.
- `agent_channel_id` **as a label?** Useful for per-integration views but risks cardinality if integrations are many — default to `tenant_name` + `channel_type`, add `agent_channel_id` only on a bounded set / opt-in.
- **Message-schema bump** for `receivedAt`/`publishedAt` — small change to `SessionMessage`; confirm producers/consumers roll together.
- **Where the 61m turn timeout is enforced** (subscribe vs turn TTL) — confirm so the timeout counter fires at the right place, and reconcile with `ack_wait: 10m` (reset via `working()`).
- **Internal-tracing flag** — do we want the TFY-internal-only channel span tree at all in v1.1, or defer and rely on metrics+logs?
