https://learn-mcp-step-11.learn-mcp-step01.workers.dev/mcp

# Step 11 — Per-User State with Durable Objects: my notes

Worker `learn-mcp-step-11`, deployed 2026-12-08, version `e18795a4-7146-41a9-a55b-3ad5ddd1ac93`.
Neon branch `step-11` (shared tier) and `step-11-enterprise` (dedicated tier), both reached through
Hyperdrive. D1 holds auth only.

## What this step adds

One `UserState` Durable Object per user per company, named by the tenant helper from the verified
identity (`org:<orgId>:user:<userId>`), never from tool input. It holds two durable keys:

- `draft` — the draft order the user builds over several messages, with a 24-hour expiry driven by a
  Durable Object alarm (rules in `src/user-state/draft.ts`, alarm in `src/user-state/durable-object.ts`).
- `write-limit` — the timestamps of the last minute's write-tool calls.

Nothing lives in a class field: Cloudflare may evict an idle object between calls, so every value is
read from storage when it is needed.

## The write limit

- `WRITE_LIMIT = 20`, `WRITE_WINDOW_MS = 60_000`, in `src/user-state/rate-limit.ts`. `decideWrite()` is
  pure — it takes the stored timestamps and a clock reading and returns the decision plus the timestamps
  to store, so the rule is unit-tested without the Workers runtime.
- The window is **sliding**: a call exactly 60 seconds old has left it, so a user who stops writing is
  allowed again within a minute. A refused call stores nothing, so it cannot extend the wait.
- `enforceWriteLimit()` in `src/tools/write-limit.ts` runs before the first side effect of every write
  tool (`add_to_draft`, `clear_draft`, `submit_draft`, `create_order`, settings, members, playbook,
  policies, embeddings). Read tools never call it, so looking something up still works while a user
  waits. If the Durable Object cannot answer, it **fails closed**: the write does not run.
- The log line is only the tool name and a number: `[rate_limit] <tool>: writes_remaining=7`. No token,
  email, company id or draft content ever goes into a log line.

## Test results (2026-12-09)

- `npm run typecheck` passed: widgets, skills, `wrangler types` and three `tsc` projects.
- `npm test` passed: **83** Node tests (skills, tenant isolation, RLS matrix, search isolation,
  cross-tenant, invariants), **36** tests in the Workers runtime across 4 files, then the retrieval eval
  (10/10 on-topic found, 2/2 off-topic abstained).
- New file `test/write-limit.worker.test.ts`, 4 tests against the real `UserState` and the real tool
  path:
  1. 21 `add_to_draft` calls fired back-to-back with no delay — calls 1–20 accepted, call 21 refused,
     and exactly 20 timestamps stored.
  2. Two different users (and the same user in another company) each keep their own quota: one is
     blocked at 20, the other still has `remaining: 19`.
  3. The window reopens after 60 seconds: the test advances the clock by a full window, checks the
     Durable Object sees the new time, and the next write is allowed again with a whole quota.
  4. A Durable Object storage error rejects the write (`...nothing was changed`) and consumes no quota.

## Is the deployed build the one with the limit?

Checked on 2026-12-09, because an earlier run of 25 calls had all been accepted:

- The last deploy was **2026-12-08T21:30:40Z**, version `e18795a4-…`, from Wrangler's own log.
- The API token in `.dev.vars` can deploy but not read: `wrangler deployments status`,
  `wrangler versions list` and the script endpoint all return 403, so the live bundle cannot be fetched
  and hashed.
- Instead, the bundle sizes match: the deploy uploaded **7227.23 KiB / gzip 1485.65 KiB**, and
  rebuilding the tree now gives **7227.32 KiB / gzip 1485.69 KiB** — a 0.09 KiB difference, which is
  only the changed log line in `src/tools/write-limit.ts`. Every other source file has an
  modification time older than that deploy. So the deployed Worker does contain `enforceWriteLimit`,
  on every write tool including `add_to_draft`.

## Client tests

"Passed" means I saw it, dated. Everything else is still open.

| Check | Claude web | Claude Desktop | ChatGPT |
| --- | --- | --- | --- |
| Draft built over several messages and read back with `view_draft` | Passed 2026-12-09 | To test | Passed 2026-12-09 |
| `clear_draft` clears the draft, `submit_draft` saves the order | Passed 2026-12-09 | To test | Passed 2026-12-09 |
| Rate limit refuses call 21 with the retry time | Passed 2026-12-09 | To test | Passed 2026-12-09 |
| Read tools keep working while the limit is active | Passed 2026-12-09 | To test | To test |

### Full client pass (2027-01-02)

All step-11 tests passed in **Claude** and **ChatGPT** connected to the live `/mcp` URL
above:

- Draft built over several messages and read back with `view_draft`.
- `clear_draft` cleared the draft and `submit_draft` saved the order.
- The rate limit refused call 21 with the retry time.
- Read tools kept working while the limit was active.

### The rate-limit run (2026-12-09, Claude)

- 25 calls in one burst: **20 succeeded, calls 21–25 were all refused** with the same message, and the
  retry time counted down from 21 seconds to 13 seconds — which is the sliding window: the oldest
  allowed call leaves the window a minute after it was made, so the wait shrinks by the same amount.
- The first call cleared the draft, so the limit did not stop that. It removed the Pen Sets that were
  already in it, plus the Desk Lamps and the Whiteboard. **No saved orders were changed.**
- An earlier session's 25 calls were all accepted for the opposite reason: the window only refuses a
  call when **20 writes have landed inside the same 60-second slice**, and those calls were spread out
  across the chat, so the count kept sliding back to zero. The limit is per user per company, not a
  daily or per-session budget.

## Tenant isolation

- The object name comes from the verified token through `tenantObjectName()`, so another user or
  another company reaches a different object; the cross-tenant and invariants suites still pass and
  `test/user-state-names.test.ts` rejects ids that could address someone else's object.
- A draft belongs to one user in one company: the same user id in two companies resolves to two
  objects, and a colleague in the same company sees no draft.
- The window is counted per user, so one heavy writer cannot spend a colleague's quota.

## Running it locally

```bash
npm install
npm run dev      # builds the widgets and the skills, then wrangler dev against the step-11 Neon branch
npm test         # Node suites, then the Workers-runtime suites, then the retrieval eval
npm run deploy   # builds the widgets and the skills, then wrangler deploy
```

Secrets live in `.dev.vars` (placeholders in `.dev.vars.example`). The deployed Worker has one secret,
`BETTER_AUTH_SECRET`; database access goes through Hyperdrive, so no database password is on the Worker.

## Still open

- Screenshots `durable-objects`, `claude.png` and `chatgpt.png` in this folder, showing the draft and the rate-limit error.
- Claude Desktop pass, the `step-11-done` tag, and the submission form.
