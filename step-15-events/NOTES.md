# Step 15: Events — notes

Live server: `https://learn-mcp-step-15.learn-mcp-steps.workers.dev/mcp`

Built on step 14. The step adds the MCP Events extension (`io.modelcontextprotocol/events`)
with two company-scoped events, poll and webhook delivery, a durable event log, and a
`list_recent_events` fallback for clients without the extension.

Status: deployed and live. The four `events/*` checks pass with a protocol-level client;
Claude has no Events methods yet and uses the fallback.

## What was built

- **`order.created`** — fires when `create_order` (or `submit_draft`) commits an order.
  Arguments: optional `customerId`, optional `minTotal`. Payload: `orderId`, `orderDate`,
  `customerId`, `customerName`, `total`, `currency`, `lineCount`. Delivery: `poll`,
  `webhook`.
- **`sales.threshold_reached`** — fires when a month's sales first reach the company's
  `sales_threshold`. No arguments. Payload: `period` (`YYYY-MM`), `total`, `threshold`,
  `currency`, `crossedAt`. Delivery: `poll`, `webhook`.
- **Event log** — `public.event_log`, one row per fact, unique `(org_id, event_id)`, forced
  row-level security on `app.tenant_id`, `seq` as the cursor (`db/migrations/0015_events.sql`).
- **Queue** — `events-step-15` carries one small message per occurrence; the same Worker
  consumes it, writes the log, then delivers webhooks. DLQ `events-step-15-dlq`,
  `max_batch_size` 10, `max_batch_timeout` 5, `max_retries` 5, `retry_delay` 30.
- **Protocol methods** — `events/list`, `events/poll`, `events/subscribe`,
  `events/unsubscribe` (`src/events/register.ts`). `events/stream` (push) is not implemented
  and not advertised.
- **Fallback tool** — `list_recent_events` reads the same log, newest first (limit 1–50),
  and adds `nextSteps` naming a tool that acts on the event.

## How delivery works

1. `create_order` commits the order and the month totals in one transaction, then the
   emitter builds the payload, validates it against the catalog and sends queue messages
   (`src/events/emit.ts`). Enqueue failure is logged and does not fail the saved order; a
   message that never reaches the queue is lost, because there is no outbox.
2. The consumer treats the message as untrusted: it re-validates the shape and payload,
   rebuilds the `eventId` from the envelope's `orgId`, re-checks the sender's membership,
   appends to `event_log` (idempotent), then delivers to that company's webhook subscribers
   only (`src/events/queue.ts`).
3. Poll state is the log plus the client's cursor; no poll subscription is stored in the
   Durable Object. Webhook subscriptions and delivered event ids live per user in
   `UserState`; the KV subscriber index is tenant-prefixed and holds no secret.

## Contracts and rules

- Event ids are deterministic: `order:<orgId>:<orderId>:created` and
  `threshold:<orgId>:YYYY-MM`. A duplicate queue delivery inserts nothing.
- Poll: `cursor: null` means "start from now" and returns no events plus the head cursor.
  The cursor is a decimal `seq`. `maxEvents` is 1–50 (default 25), `nextPollMs` is 15000.
  A cursor the server did not issue is rejected; `truncated` reports a retention gap.
- Threshold: compared in integer cents with `BigInt`, rule `before < target <= after`.
  A target of `0` (the default) never fires. A crossing is one fact per company per month.
- Webhooks: HTTPS only; secret is `whsec_` plus base64 of 24–64 random bytes; TTL is
  clamped to 1 minute–24 hours (default 1 hour); one subscription per user and event, and
  unsubscribe names the URL so a stale client cannot remove a newer endpoint.
- `events/list` requires the client to declare the extension. Without it the server answers:
  `The Events extension is not supported by this client. Use list_recent_events to read saved events instead.`

## Test results

### Automated suite (as run in this session)

- The learner ran the full `npm test` suite: passed. That run happened before the final
  Events capability fix below.
- `npm run test:worker` (vitest in workerd), last run in this session before the final
  capability fix: **38 tests in 6 files passed**.
- `eval:retrieval`: exit 0 — **10/10 on-topic**, **2/2 off-topic abstain**.
- After the capability fix: `tsc --noEmit` and `tsc -p test/tsconfig.json --noEmit` both
  exit 0, and the live 4/4 check below exercised the fixed path.
- Events-specific Node tests present: `events-catalog`, `events-follow-up`,
  `events-example-flow`, `events-threshold`, `events-threshold-store`, `events-webhook`,
  `events-consumer`, `events-register`, `user-state-events`, plus tenant isolation in
  `test/tenant-isolation.test.ts` and `tests/tenancy/`.

### Live protocol check (`scripts/live-events-check.mjs`)

The script signs in through the real OAuth code flow (registration, PKCE, consent, token
with `resource=…/mcp` and scope `openid offline_access mcp:tools`), connects with the
Events extension declared and protocol `2026-07-28`. Run against the deployed Worker:

```
PASS 1. events/list publishes both events
PASS 2. events/poll receives a new order.created
PASS 3. events/poll receives sales.threshold_reached
PASS 4. polling with the returned cursor does not repeat an event
summary: 4/4 checks passed
```

The check sells 2 × 25.00 in a throwaway company, targets `0.01`, and uses an empty month.
The default run needs `DATABASE_URL` (from `.dev.vars`) to add one customer and product to
that new company; without it, it falls back to ids from `get_sales_summary`.

### Claude (primary client)

Claude's connector exposed no `events/list` or `events/poll` method, so the four protocol
checks could not run there. This matches the step README's November 2026 client-support
note: no Events support in Claude yet, webhook-only in ChatGPT. The server's fallback was
used instead:

- `get_company_settings` showed USD, fiscal year month 1, `sales_threshold = 0`.
- Orders were created against customer `7af3f518-…` and product `c3e43540-…` (999.99 each):
  `LIVE-CLAUDE-145142` (2026-12-12, 1999.98) and `LIVE-CLAUDE-145142-T` (2031-12-15,
  1999.98).
- `sales_threshold` was set to `0.01`, so the 2031-12 order crossed it.
- `list_recent_events(limit=10)` returned the three saved events. Claude's client showed
  only the text summary, so the payloads were checked read-only from `event_log`:

```json
{"seq":"89","eventId":"order:ldcer4m1…:d5601f60-13ca-4a30-8c4c-e3c91e6ca6e2:created",
 "name":"order.created","timestamp":"2026-12-12T14:51:50.753Z",
 "data":{"total":"1999.98","orderId":"d5601f60-13ca-4a30-8c4c-e3c91e6ca6e2",
         "currency":"USD","lineCount":1,"orderDate":"2026-12-12",
         "customerId":"7af3f518-0dbe-41a1-85db-2d94f7abe115","customerName":"Alice Johnson"}}
{"seq":"90","eventId":"order:ldcer4m1…:0a0c8edc-f5f6-4784-b4cf-ff5fccee9276:created",
 "name":"order.created","timestamp":"2026-12-12T14:52:15.904Z",
 "data":{"total":"1999.98","orderId":"0a0c8edc-f5f6-4784-b4cf-ff5fccee9276",
         "currency":"USD","lineCount":1,"orderDate":"2031-12-15",
         "customerId":"7af3f518-0dbe-41a1-85db-2d94f7abe115","customerName":"Alice Johnson"}}
{"seq":"91","eventId":"threshold:ldcer4m1…:2031-12",
 "name":"sales.threshold_reached","timestamp":"2026-12-12T14:52:15.904Z",
 "data":{"total":"1999.98","period":"2031-12","currency":"USD",
         "crossedAt":"2026-12-12T14:52:15.904Z","threshold":"0.01"}}
```

The three sequence numbers demonstrate the cursor: polling `order.created` from cursor
`88` delivers event 89, and from `89` delivers event 90; polling
`sales.threshold_reached` from `90` delivers event 91; polling from `91` delivers nothing.

The company id in each `eventId` is shortened to `ldcer4m1…`.

Afterwards `sales_threshold` was reset to `0` (currency and fiscal year unchanged). The
two test orders were removed in one transaction: **2 `order_items` and 2 `orders` deleted**.
The three `event_log` rows were kept as evidence, so they still name the deleted order ids.

## Fixes made in this step

- `clientSupportsEvents` in `src/events/register.ts` originally read
  `envelope.clientCapabilities`, but the request envelope is keyed by the full `_meta`
  names. It now reads `envelope[CLIENT_CAPABILITIES_META_KEY]`. The fakes in
  `test/events-register.test.ts` used the short name and hid the bug; they now use the real
  key. The Worker was redeployed and live `events/list` then returned both events.
- `test/auth-gate.test.ts` was updated for the step 15 title.
- `test/seed-idempotency.test.ts` compares run 1 and run 2 counts instead of hard-coded
  counts.
- Live auth initially failed with `Failed to decrypt private key`: step 15 shares step 14's
  D1 auth database, and its deployed `BETTER_AUTH_SECRET` differed from step 14's. Aligning
  the secret fixed the OAuth flow; the two Workers must keep it aligned.

## Constraints worth remembering

- Emission is best effort after commit. A queue outage can lose an event; a transactional
  outbox is out of scope.
- No delete-order tool exists. Test rows are removed with SQL, scoped by `org_id`, never
  from a tool.
- Reusing a month for a second threshold test needs care: the event id is deterministic, so
  the old `sales.threshold_reached` row for that month would suppress a new delivery until
  it is removed.
- Better Auth rate limits (per IP): register 10/hour, authorize 100/hour, token 50/hour,
  sign-up 10/hour, sign-in 10/minute. Dynamic registration only accepts the Claude and
  ChatGPT callback URLs.
- `events/list` has no pagination; the catalog is static and `listChanged` is false.

# Submission

- Screenshots: `claude.png` and `chatgpt.png` are committed.
- Submission: tagged `step-15-done`, pushed to my fork.