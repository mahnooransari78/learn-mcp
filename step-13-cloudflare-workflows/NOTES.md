# Step 13 notes: Durable Jobs with Cloudflare Workflows

## Live server

- Worker URL: `https://learn-mcp-step-13.learn-mcp-step01.workers.dev`
- MCP endpoint: `https://learn-mcp-step-13.learn-mcp-step01.workers.dev/mcp`
- Workflow: `sales-report-step-13` (bound as `SALES_REPORT`)
- Queue: `order-imports-step-13`
- Durable Object: `UserState`

## What this step builds

A `generate_sales_report` Cloudflare Workflow inside the same Worker that serves `/mcp`. It reads a full year of Neon sales data in pages, computes totals by month/product/customer, saves the finished report to `public.reports`, then waits for an admin's approval before publishing.

Three tools drive it:
- `start_sales_report` — creates a Workflow instance for the signed-in user and returns its run ID right away.
- `get_report_status` — shows the current step, any error, and (when ready) the report totals.
- `approve_report` — company admins only; sends the approval event the run is waiting for.

## How the approval gate works

The Workflow's final step calls `step.waitForEvent("wait for an admin's approval", { type: "report_approval", timeout: "7 days" })`.

While the instance waits:
- It is in the `waiting` state.
- The platform hibernates it: no CPU, no concurrency slot.
- All finished steps stay saved; the instance survives Worker redeploys.
- An approval event sent before the run reaches the wait is buffered and delivered when it does.
- If no approval arrives within 7 days, `waitForEvent` throws, the run records `expired`, and nothing is published.
- When the event arrives, `run()` replays from the top; every earlier step returns its saved result, so only the publish step runs.

Right before publishing, `checkApprovalRights` re-queries the D1 directory (step 4 roles) and refuses if:
- the approver is no longer a member of the company, or
- the approver is no longer a company admin, or
- the person who started the report is no longer a member.

On refusal the run ends as `refused` with a clear reason; `publishReport` only matches a report still `awaiting_approval`, so a late approval cannot resurrect a refused report.

## Retries and idempotency

Every database step uses `DB_STEP = { retries: { limit: 5, delay: "5 seconds", backoff: "exponential" }, timeout: "2 minutes" }`. Writes are upserts or guarded updates keyed by `(org_id, report_id)`, so a retried step cannot duplicate a row or overwrite a finished report. Progress stores absolute counts, not increments. If all retries fail, the run ends as `failed` with a user-safe reason and no internal error details.

## Tenant isolation

- The company comes only from the verified access token (step 4), passed as the tenant envelope in `ReportParams.tenant` — never from tool input.
- Every Workflow DB step runs through `tenantContextFromEnv` → `routeTenant` → `forTenant`, which sets `app.tenant_id` per transaction (`is_local = true`) so it clears on COMMIT/ROLLBACK.
- `public.reports` has forced RLS (`ENABLE ROW LEVEL SECURITY` + `FORCE ROW LEVEL SECURITY`) with a `app_connector` policy `org_id = current_setting('app.tenant_id', true)` (migration `0013_sales_reports.sql`).
- `get_report_status` lets admins see any run in their company (`userId: null`) and members only their own runs (`userId: identity.userId`); another user's run is indistinguishable from a non-existent run.

## Test results

- `npm test` — passes (full suite including `test:worker` and `eval:retrieval`).
- `test/report-approval.test.ts` — 5/5 pass, including "a demotion between approval and publish leaves the report unpublished" (approver demoted between approval event and publish step → report stays `refused`).
- Typecheck (`npx tsc --noEmit`, strict mode) — passes.
- Deploy — succeeded; all bindings provisioned (Workflow, Queue, Durable Object, Hyperdrive, D1, KV, AI).

## Items (submission checklist)

- Screenshots committed as `claude.png` and `chatgpt.png` showing a report started, checked until finished, and approved in Claude and ChatGPT.
