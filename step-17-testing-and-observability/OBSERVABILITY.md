# Observability: where to look when something breaks

This server answers in Claude and ChatGPT, but when a call fails or a background job
stalls, the person on the other side only sees a short error. The answer is in three
places:

1. **Workers Logs** in Cloudflare: one structured JSON line per tool call, plus error
   and background-work lines.
2. **Workers traces** in Cloudflare: one waterfall per request showing which database,
   queue or workflow call the time went to.
3. **The audit log in Neon** and the Cloudflare views for queues and workflows: durable
   records that outlive the seven-day log window.

All of it is configured in `wrangler.jsonc` under `observability`, and it starts working
after the Worker is deployed. Locally, `npm run dev` prints the same lines in the
terminal.

## What the server records

### One JSON line per tool call

`installToolGuards` in `src/audit.ts` wraps every registered tool. On each call it writes
the audit row (step 16) and one structured log line through `logToolCall` in
`src/telemetry.ts`:

```json
{
  "event": "tool_call",
  "tool": "create_order",
  "user_id": "user_...",
  "org_id": "org_...",
  "request_id": "3f0c...",
  "duration_ms": 184,
  "result": "ok",
  "error_type": null
}
```

| Field | Meaning |
| --- | --- |
| `event` | Always `tool_call`, so the line can be filtered from other logs. |
| `tool` | The MCP tool name. |
| `user_id` | The opaque auth user ID from the verified token. |
| `org_id` | The company from the verified token. |
| `request_id` | The ID created for this `/mcp` request; it matches the audit row. |
| `duration_ms` | Handler time in whole milliseconds. |
| `result` | `ok`, `error`, `confirmation_required` or `rate_limited`. |
| `error_type` | A Postgres code (`23505`), an error class name (`TypeError`) or `tool_error` for a recoverable tool refusal; `null` on success. Never the error message. |

The line is logged as an object, not a formatted string, so Workers Logs indexes each
field and the dashboard can filter on `tool`, `result`, `org_id` or `user_id`.

### Custom spans

`src/telemetry.ts` wraps work in a Cloudflare span. `src/index.ts` installs the real
`tracing` object once, so tool modules can still be loaded by the Node test runner:

| Span | Where | Around |
| --- | --- | --- |
| `mcp.tool <name>` | `src/audit.ts` | The whole guarded tool call, including the rate-limit check. |
| `db.route` | `src/db/router.ts` | The D1 lookup that picks the company's database. |
| `db.transaction` | `src/db/tenant.ts` | Connect, the tenant setting, the work and the commit or rollback. |
| `queue.send order-imports` | `src/imports/messages.ts` | One `sendBatch` call, with the batch size. |
| `queue.send events` | `src/events/messages.ts` | One event message. |
| `queue.consume order-imports` | `src/imports/queue.ts` | Processing one import message. |
| `queue.consume events` | `src/events/queue.ts` | Processing one event message. |
| `workflow.start sales-report` | `src/tools/start-sales-report.ts` | Creating the Workflow instance. |
| `workflow.get sales-report` | `src/tools/get-report-status.ts` | Reading the instance's status. |
| `workflow.sendEvent sales-report` | `src/tools/approve-report.ts` | Delivering the approval event. |

Attributes carry identifiers only: tool name, company, user, request, queue name,
message id, message attempts, workflow name. The database password and the argument
payloads are never span attributes.

Cloudflare adds its own spans for `fetch`, KV, D1, Durable Objects and RPC calls, so the
waterfall also shows the automatic work between the custom spans.

### Other log lines

- `tenant_route`: which company reached which database binding (no connection string).
- `Database operation failed`: the operation name and the safe Postgres `code` and
  `constraint`.
- `Durable Object operation failed`: the operation and safe error details.
- `Failed to queue an order import`, `Failed to enqueue an event`, `Failed to start a sales
  report`, `Sales report run stopped`: background-work failures with the import, report or
  event identifier and a redacted, bounded message.
- `Order import batch applied`, `Order import refused`, `Order import batch skipped` and the
  event consumer's `Discarding...` / `Event delivery failed...` lines: what a queue
  consumer did with each message.

## Where to look

### 1. The request and tool logs

In the Cloudflare dashboard go to **Workers & Pages** → **learn-mcp-step-17** →
**Observability**. Under **Logs**, the **Events** view shows raw lines and
**Invocations** groups them by request. Use the Query Builder filters on the left:

- Every tool call: `event` equals `tool_call`.
- Failures for one tool: `event` equals `tool_call`, `tool` equals `create_order`,
  `result` equals `error`.
- One company's calls: `event` equals `tool_call`, `org_id` equals `<company id>`.
- Slow calls: `event` equals `tool_call`, `duration_ms` greater than `2000`, ordered by
  `duration_ms` descending.
- One request across all its lines: filter `$metadata.requestId` or this server's
  `request_id`. The invocation's own log also carries `$workers.outcome` (`ok`,
  `exception`, `exceededCpu`, ...).

Logs are kept for **7 days**. From a terminal you can stream live logs without waiting
for a query:

```bash
npx wrangler tail learn-mcp-step-17
```

Add `--format json` to get the raw objects. Live tail only shows new requests, so use
the dashboard when you need to look back.

### 2. The trace waterfall

In the same **Observability** page, open the **Traces** view (or open a trace from an
invocation). A typical read-only tool call looks like:

```text
POST /mcp
└─ mcp.tool list_orders
   ├─ db.route
   ├─ db.transaction
   │  └─ (Postgres connection and query time)
   └─ (rate-limit Durable Object call)
```

A call that sends an import adds `queue.send order-imports` under its tool span. A
report call adds `workflow.start sales-report` (or `workflow.get` / `workflow.sendEvent`).

Read it from the outside in: find the widest bar first (for example a slow
`db.transaction`), then check whether the time went to connecting to Neon, to the query
itself, or to the queue send. Remember two Cloudflare tracing limits:

- **Queue messages start a new trace.** A span cannot stay open while a message waits on
  a queue, so the consumer's `queue.consume` span is a separate trace. Join the two by
  the import id or event name in the logs, or by the message ID.
- **A Workflow moves between invocations.** Each step and each wait for an approval is
  its own invocation with its own trace, sometimes hours or days apart. Use the Workflow
  instance view below to see the run as a whole.

### 3. The audit log in Neon

Every tool call also writes a row to `public.audit_log` behind the same row-level
security as business tables. Admins can read it with the `list_audit_log` tool. For
investigations, query it with the connector role and the tenant set for the
transaction:

```sql
BEGIN;
SELECT set_config('app.tenant_id', '<the company id>', true);

-- What failed in the last 24 hours?
SELECT called_at, user_id, tool, outcome, duration_ms
FROM public.audit_log
WHERE called_at > now() - interval '24 hours'
  AND outcome <> 'ok'
ORDER BY called_at DESC
LIMIT 50;

-- Which tools are slowest?
SELECT tool, count(*) AS calls,
       round(avg(duration_ms)) AS avg_ms,
       max(duration_ms) AS max_ms
FROM public.audit_log
WHERE called_at > now() - interval '7 days'
GROUP BY tool
ORDER BY avg_ms DESC;

COMMIT;
```

The table stores only `org_id`, `user_id`, `request_id`, `tool`, `outcome`,
`duration_ms`, `called_at` and `id`. It is append-only for the connector role and is
never pruned by the app, so it is the long-term record when a Workers Log has aged out.
Use `request_id` to go from an audit row to the log line and the trace of the same call.

### 4. Background work

**Queues.** Both queues have a dead-letter queue for messages that still fail after
five retries (`order-imports-step-17-dlq` and `events-step-17-dlq`). Check the queue in
the Cloudflare dashboard under **Workers & Pages** → **Queues**, or inspect it from the
terminal:

```bash
npx wrangler queues info order-imports-step-17
npx wrangler queues info order-imports-step-17-dlq
```

A message in the DLQ means the consumer kept failing, usually because Neon was
unreachable or a bug repeated. Read the consumer's error lines in Workers Logs first;
facts that can never become valid (a malformed body, an import from another company, a
removed starter) are logged and acknowledged instead of being retried.

**Workflows.** A sales report runs as the Workflow `sales-report-step-17`, with one
instance named by the report ID. The model reads its state with `get_report_status`;
an engineer can see every step, retry and error with:

```bash
npx wrangler workflows instances describe sales-report-step-17 <report-id>
npx wrangler workflows instances list sales-report-step-17
```

The dashboard shows the same runs under **Workers & Pages** → **Workflows**. A run
waiting for an approval is `waiting`, not stuck. A run that stopped for a removed
starter is recorded as refused; a `failed` row has a short reason for the user, while
the real error code is in the `Sales report run stopped` log line.

### 5. Quick triage

| What you see | Look here first |
| --- | --- |
| "This action needs confirmation" or a tool error | Filter `event = tool_call`, `result = error` or `confirmation_required`. A `rate_limited` result is the per-user read, AI or write limit, not a bug. |
| A failing tool for one company only | Filter by `org_id`; open one `request_id`; in its trace check `db.route` and `db.transaction`, then the safe Postgres code in `Database operation failed`. |
| A write failed but the model says "nothing was changed" | The tool caught the error before committing; the code in the log tells you whether it was a constraint, a missing migration (`42P01`, `42703`, `3F000`) or a connection failure. |
| An import shows as queued but orders never appear | Queue consumer logs and the DLQ; confirm the import row's status in Neon and that the Neon branch is awake. |
| A report sits at `building` | `get_report_status`, then `workflows instances describe`. If the instance errored, the tool reports `failed`; if the row is old and the instance aged out, start a new report. |
| A request never appears in Workers Logs | Check `observability` in `wrangler.jsonc` was deployed, and that the call reached `/mcp` at all (invocation logs show the request line even when a tool is never called). |

## What is never logged

The logging rules from step 16 still hold, and the new tool-call line follows them:

- **Arguments and output are never recorded**, in the log line or the audit row. No
  customer email, order note, CSV row, draft, document body or search query.
- **Error messages are not logged on the tool-call line or the database line.** The log
  carries an error class name or a Postgres code/constraint only. Background log lines
  that need a message pass it through `safeErrorMessage`, which removes connection
  strings, bearer tokens, Stripe and Neon keys, PEM private keys and credential-shaped
  query parameters, then bounds it to 300 characters. That is a safety net, not a reason
  to log a request body.
- **Secrets stay out of logs by construction.** `BETTER_AUTH_SECRET`,
  `ENTERPRISE_APP_DATABASE_URL`, `ANTHROPIC_API_KEY` and user access tokens are never
  passed to a log call. Connection strings only exist inside the Hyperdrive binding and
  `resolveTenantRoute`, which logs the binding *name* (`HYPERDRIVE`,
  `HYPERDRIVE_ENTERPRISE`), never the string.
- **Query strings are redacted from invocation logs and traces**
  (`"redact_query_string": true` in `wrangler.jsonc`). OAuth callbacks carry a `code`
  and `state`, which Cloudflare's general header/query redaction does not recognise by
  name, so the whole query string is dropped. Cloudflare's invocation logs still include
  request headers (with sensitive names redacted) and the client IP. Do not put a secret
  in a URL.
- **Spans carry identifiers, not payloads**: tool name, company, user, request, queue
  name, message id and attempts, workflow name.

When adding a log line, log a small object with named identifiers and an `event` field,
not a sentence with values pasted into it. `test/secret-hygiene.test.ts`,
`test/telemetry.test.ts` and the guard test in `test/tool-limit-guard.test.ts` check the
rules; run them after changing any logging code:

```bash
npx tsx --test test/telemetry.test.ts test/tool-limit-guard.test.ts test/secret-hygiene.test.ts
npm run test:worker
```

## References

- [Workers Logs](https://developers.cloudflare.com/workers/observability/logs/workers-logs/)
- [Query Builder](https://developers.cloudflare.com/workers/observability/query-builder/)
- [Workers traces](https://developers.cloudflare.com/workers/observability/traces/)
- [Custom spans](https://developers.cloudflare.com/workers/observability/traces/custom-spans/)
- [Real-time logs](https://developers.cloudflare.com/workers/observability/logs/real-time-logs/)
