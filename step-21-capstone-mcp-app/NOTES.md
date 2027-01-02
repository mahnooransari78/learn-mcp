https://learn-mcp-step-21-production.learn-mcp-step21.workers.dev/mcp

# Step 21 — Stockroom Inventory: Notes

Production `/mcp` URL (verified 2026-12-31): https://learn-mcp-step-21-production.learn-mcp-step21.workers.dev/mcp — deployed by manual workflow run `53003683654` at commit `d1ecbfffd8ff43463c688d53030a00f72f0fb892`. It returns HTTP 401 to unauthenticated requests with `WWW-Authenticate` pointing to `/.well-known/oauth-protected-resource/mcp`; both `/.well-known/oauth-protected-resource` and `/.well-known/oauth-protected-resource/mcp` return HTTP 200. Staging was also deployed by the same run (Worker version `2540e17c-d212-4294-b219-1335d42df87b`); the development Worker `learn-mcp-step-21` remains at `https://learn-mcp-step-21.learn-mcp-step21.workers.dev/mcp`.

## Product and brief

**Stockroom Inventory** is Stockroom's next product: an AI-native inventory and purchasing app for small distributors and retailers. Staff ask Claude or ChatGPT about stock, suppliers and purchase orders, and the right screen appears in the chat. This is a fresh product built in `step-21-capstone-mcp-app/`, not an extension of Stockroom's sales server.

Technology stack: TypeScript (strict), Cloudflare Workers with the stateless `createMcpHandler` at `/mcp`, Better Auth + D1 with the organization plugin, Neon Postgres with row-level security via Hyperdrive, React MCP Apps widgets, Cloudflare Workflows and Cloudflare Queues. No other stack additions.

## Assumptions to confirm with the client

These answers came from the planning interview. **Treat them as assumptions to confirm with the client** before building too far.

- [ ] **Scale and sample data:** two sample tenant companies (Brightline Supply and Cedar Ridge), about 5 staff per company, about 500 SKUs per company and about 50 purchase orders per month.
- [ ] **Roles and approval:** staff create and submit purchase orders; a manager approves every PO (no spend threshold); staff receive deliveries. No extra roles.
- [ ] **Suppliers:** each product has one primary supplier.
- [ ] **Current tools and imports:** stock is tracked in spreadsheets today. CSV import is needed for supplier price lists and stock counts (so we chose Queues).
- [ ] **Documents:** staff have no natural-language questions about supplier terms, return rules or catalog documents for now (so we left out search by meaning).
- [ ] **Approval and delivery timing:** delivery takes 3–14 days. Reminders and a visible "waiting for delivery" state are needed (so we chose Workflows).
- [ ] **PO drafting:** staff do not build a purchase order across several chat messages (so we left out Durable Objects).
- [ ] **Notifications and reports:** no low-stock/approval/delivery alerts and no month-end stock valuation report for now (so we left out Events and Tasks).
- [ ] **Commercial model:** bespoke build for one client, invoiced monthly. No SSO, dedicated database, self-serve plans/billing or directory listing.
- [ ] **Design assumptions:** amounts are in USD; CSV column contracts are `sku,unit_cost` for price lists and `sku,counted_quantity` for stock counts; "sent" is recorded in the app as a PO status/timeline entry (no real supplier EDI/email integration yet); reminders appear on the PO timeline/card.

## Architecture

### Tenants and roles

- **Tenant = company** (Better Auth organization). A new D1 database (`learn-mcp-step-21-auth-dev`) holds auth data only: users, sessions, organizations, members and OAuth clients. A new Neon branch (`step-21`) holds business data.
- **Identity comes from the verified token** (company, user, role) and is resolved once per request by the tenant module. No tool takes a company or user ID as input; there is no switch-company tool. Membership and role are re-checked against D1 on every request, so removal or demotion takes effect on the next call.
- **Roles:**
  - `staff`: read products, suppliers, stock, POs and KPIs; suggest reorders; create and submit POs; receive deliveries; start stock-count CSV imports.
  - `manager`: everything staff can do, plus approve and cancel POs, adjust stock, manage products, suppliers and reorder rules, start supplier price-list imports, and read the audit log.
  - Better Auth organization roles map to these: owner/admin → manager, member → staff.
- **OAuth scopes:** `inventory:read` (read tools) and `inventory:write` (write tools); role checks are enforced separately on every handler. Carried auth/admin tools (`list_my_companies`, `list_company_members`, `invite_member`, `remove_member`) keep the admin scope.
- **Tenant isolation everywhere:**
  - Every business table carries `org_id NOT NULL`, with forced row-level security: `USING` and `WITH CHECK` on `current_setting('app.tenant_id', true)`. The tenant is set per transaction through one helper with `set_config(..., $1, true)`.
  - The Worker reaches Neon through Hyperdrive as the least-privilege `app_connector` role (no `BYPASSRLS`); the owner role is used only for migrations and seeding. Hyperdrive query caching is off.
  - Primary keys are composite `(org_id, id)` and foreign keys include `org_id` (for example `(org_id, product_id)`), so a row in one company can never reference another company's row.
  - KV keys, queue messages, Workflow runs and events (any that are added) carry the tenant envelope `{ orgId, userId, requestId }`; background handlers re-check membership and role before acting.
  - Two sample companies are seeded, and the cross-tenant test suite proves they never see each other's data.

### Neon schema (Core, normalized to 3NF)

| Table | Key columns | Notes |
| --- | --- | --- |
| `suppliers` | `org_id`, `id`, `name`, `contact_email`, `contact_phone`, `lead_time_days`, `payment_terms`, `notes`, `created_at`, `updated_at` | Unique `(org_id, name)`; `lead_time_days >= 0` |
| `products` | `org_id`, `id`, `sku`, `name`, `description`, `unit`, `unit_cost`, `reorder_point`, `reorder_quantity`, `supplier_id`, `active`, `created_at`, `updated_at` | Unique `(org_id, sku)`; FK `(org_id, supplier_id)` → `suppliers`; `unit_cost >= 0`, `reorder_point >= 0`, `reorder_quantity > 0` |
| `stock_movements` | `org_id`, `id`, `product_id`, `quantity_delta` (non-zero integer), `reason` (`receipt`, `sale`, `adjustment`, `return`, `count`), `purchase_order_id` nullable, `note`, `created_by`, `created_at` | Single source of truth for stock. On-hand is `SUM(quantity_delta)` per product; there is no duplicated `stock_levels` column. Index `(org_id, product_id, created_at)`. |
| `purchase_orders` | `org_id`, `id`, `po_number`, `supplier_id`, `status`, `requested_by`, `approved_by`, `approved_at`, `sent_at`, `expected_delivery_date`, `workflow_instance_id`, `notes`, `created_at`, `updated_at` | Unique `(org_id, po_number)` (for example `PO-0001`). `status` is `draft`, `pending_approval`, `approved`, `sent`, `partially_received`, `received` or `cancelled`. |
| `purchase_order_items` | `org_id`, `po_id`, `line_no`, `product_id`, `quantity` (> 0), `unit_cost` (>= 0), `received_quantity` (0 to `quantity`) | PK `(org_id, po_id, line_no)`. `unit_cost` is the agreed price at order time (a historical fact, not a copy of `products.unit_cost`). |
| `company_settings` | `org_id` (PK), `currency`, `default_lead_time_days`, `low_stock_email`, `updated_at` | Minimal per-company settings. |
| `audit_log` | `org_id`, `id`, `user_id`, `tool_name`, `outcome`, `duration_ms`, `created_at` | Append-only; manager-only read tool. |

### Workflows additions

- `purchase_order_events`: `org_id`, `id`, `po_id`, `seq`, `type` (`submitted`, `approved`, `sent`, `reminder`, `delivery_received`, `cancelled`), `detail`, `created_at`. This is the durable PO timeline and reminder history, also shown in the PO card.

### Queues additions

- `imports`: `org_id`, `id`, `kind` (`supplier_price_list`, `stock_count`), `status`, `file_name`, `total_rows`, `processed_rows`, `failed_rows`, `created_by`, `created_at`, `updated_at`.
- `import_rows`: `org_id`, `import_id`, `row_number`, `status` (`applied`, `failed`), `error`, `raw_row`, `applied_at`. PK `(org_id, import_id, row_number)` — the unique row record makes consumer retries idempotent and stores the failed-row report.
- `import_batches`: `org_id`, `import_id`, `ordinal`, `row_from`, `row_to`, `rows` (jsonb row payload), `sent_at`. PK `(org_id, import_id, ordinal)`; created in the same transaction as the import. A batch is marked sent only after the queue accepts it, so a partial queue failure leaves the unsent payloads available for `resume_stock_import` to send without re-sending batches already queued.

### Tools and annotations

Read tools all have `readOnlyHint: true`, `destructiveHint: false`, `idempotentHint: true`, `openWorldHint: false`, and scope `inventory:read` (audit is manager-only). Inputs use tight Zod schemas; lists are paginated (up to 50 stock/products, up to 25 POs); errors are structured and recoverable; cross-tenant IDs return not-found.

| Read tool | Returns | Widget |
| --- | --- | --- |
| `search_products` | Products with SKU, supplier and on-hand; filters for query, supplier and low stock | — |
| `get_product` | One product, supplier, stock and the last 20 movements | — |
| `list_suppliers` | Suppliers with lead time and payment terms | — |
| `get_stock_levels` | Stock rows with reorder status; filters query, supplier, low-stock-only, cursor | `stock-table` |
| `suggest_reorder` | Low-stock products with suggested quantities and estimated cost, grouped by supplier | `reorder-form` |
| `list_purchase_orders` | PO summaries by status and supplier | — |
| `get_purchase_order` | One PO with lines, totals, status, approver and timeline/reminders | `purchase-order-card` |
| `get_inventory_kpis` | Inventory value, low-stock count, pending approvals, open POs, overdue deliveries | `kpi-dashboard` |
| `list_audit_log` (manager) | Recent write actions | — |
| `get_import_status` | CSV import progress counts and failed rows, paginated | — |

Carried auth/admin tools, re-scoped: `list_my_companies`, `list_company_members`, `invite_member`, `remove_member`.

Write tools have `readOnlyHint: false` and `openWorldHint: false`:

| Write tool | Role | `destructiveHint` | `idempotentHint` | Elicitation | Behaviour |
| --- | --- | --- | --- | --- | --- |
| `create_product` | manager | false | false | none | Validates unique SKU per company |
| `update_product` | manager | false | true | none | Updates name, cost, supplier, active |
| `update_reorder_rules` | manager | false | true | none | Updates reorder point and quantity |
| `create_supplier` | manager | false | false | none | Creates supplier |
| `update_supplier` | manager | false | true | none | Updates supplier details |
| `create_purchase_order` | staff, manager | false | false | **form** (supplier, lines, total — commits spend) | Creates a `draft` PO; max lines enforced |
| `submit_purchase_order` | staff, manager | false | true | none | `draft` → `pending_approval`; starts the PO approval Workflow |
| `approve_purchase_order` | manager | false | true | **form** | `pending_approval` → `approved`; sends the approval event to the Workflow. Resending the event for an already approved order requires a fresh confirmation bound to the resend, so the original approval token cannot be replayed |
| `receive_purchase_order` | staff, manager | false | false | **form** | Partial or full receipt: inserts `receipt` movements, updates `received_quantity`, sets `partially_received`/`received`, sends the delivery event on full receipt |
| `cancel_purchase_order` | manager | **true** | true | **form** | Cancels an open PO; signals the Workflow to stop. For a `partially_received` order the received stock stays and only the unreceived remainder is cancelled |
| `adjust_stock` | manager | **true** | false | **form** | Inserts a movement; refuses if it would make on-hand negative |
| `start_stock_import` | manager for price lists; staff/manager for stock counts | **true** | false | **form** (kind, row count, target) | Validates the CSV, creates the import and its batch rows, and enqueues row chunks; a partial queue failure is reported with the import ID for resume |
| `resume_stock_import` | manager for price lists; staff/manager for stock counts | **true** | false | **form** (import ID, unsent batch count) | Queues only the unsent batches of the caller's own import after `RESUME` confirmation; already queued batches are not re-sent and already applied rows are skipped |

Confirmations use the stateless `input_required` pattern with an HMAC-sealed `requestState` bound to company, user, tool, arguments and expiry, plus a plain two-call fallback for clients without elicitation. Existing tool guards, protocol limits/scopes, audit and telemetry patterns are kept and adapted to inventory tools.

### Widgets (Core: screens chosen from intent)

Built with React and `@modelcontextprotocol/ext-apps`, bundled as self-contained `ui://` resources, host-themed, accessible (44 px targets), small payloads, and each with a text/structured fallback for clients without widget support.

1. **`stock-table`** — search/filter, supplier, on-hand, reorder point and status badges; paginated (top 50 + "more"). Chosen for "what's low on stock?", "show me Brightline's products".
2. **`reorder-form`** — suggested lines grouped by supplier, editable quantities and estimated total; calls `create_purchase_order` (with confirmation). Chosen for "what should I reorder?", "help me order more of X".
3. **`purchase-order-card`** — PO number, supplier, status, line items, quantities, unit costs, total, requester/approver, expected delivery, and the status/reminder timeline; status-appropriate actions (approve, receive, cancel) gated by role. Chosen for "show PO 1042", "where is my order?".
4. **`kpi-dashboard`** — inventory value, low-stock count, open/pending POs, overdue deliveries and recent trends. Chosen for "how is inventory doing?", "give me the stock overview".

Server `instructions` map user intents to tools and widgets so Claude and ChatGPT pick the right screen, and each tool description states the widget it renders.

## Chosen extras

### Extra 1 — Workflows: purchase-order approval, waiting and reminders

- **Need:** purchase orders need a manager's approval, then the order is sent and delivery takes 3–14 days. Approvals and deliveries span days and different people, and reminders must survive restarts.
- **Why simpler isn't enough:** queues are independent messages with no ordered steps, waits, per-step retries or run status; a single MCP tool call cannot wait days; a Durable Object timer would lack ordered steps and observable run status.
- **What we build:** Workflow `po-approval-step-21` (binding `PO_APPROVAL`, class `PurchaseOrderApprovalWorkflow`), deterministic instance ID from company + PO. `submit_purchase_order` starts it. The Workflow waits for the manager approval event (`step.waitForEvent`), re-checks the approver's role in D1, records approval, marks the order **`sent`** (`sent_at` + timeline entry), then waits for delivery using wait/sleep cycles. Each unreceived cycle (about every 2 days) appends a `reminder` event shown on the PO card/timeline, up to a 14-day window, after which it records an overdue reminder and stops. `receive_purchase_order` sends a delivery event; full receipt ends the wait. `cancel_purchase_order` stops the run. Every consequential Workflow step re-checks membership/role.
- **Running cost:** $0 at pilot scale on Workers Free. `step.sleep`/`waitForEvent` can wait up to **5 years** on Free and Paid; 3–14 day waits are well within that, and waiting instances do not count toward concurrency limits. The **3-day limit on Workers Free is retention of completed Workflow instance state/logs**, not a wait limit; our durable PO and timeline live in Neon, so completed-instance retention does not affect the product. Free plan limits are 1,024 steps per Workflow (`step.sleep` does not count), 100 MB state per instance, 3,000 steps/day and 100,000 requests/day shared with Workers. At 50 POs/month × ~8–12 steps we are far below those. Steps/storage billing starts August 10, 2026, but the Free allowance covers the pilot. Paid, if ever needed, includes 500,000 steps/month + 100,000 requests/month etc.
  - Limits: https://developers.cloudflare.com/workflows/reference/limits/
  - Pricing: https://developers.cloudflare.com/workflows/reference/pricing/

### Extra 2 — Queues: CSV bulk imports

- **Need:** the client tracks stock in spreadsheets and receives supplier price lists and stock counts as CSV files.
- **Why simpler isn't enough:** processing hundreds of rows inside one MCP tool call risks tool/request timeouts and gives no per-row failure reporting; Queues make the work asynchronous, retryable and idempotent.
- **What we build:** Queue `stock-imports-step-21` + dead-letter queue `stock-imports-step-21-dlq`, binding `STOCK_IMPORTS`. `start_stock_import` (with confirmation form) validates size/header, creates the `imports` row and its `import_batches` payloads in one tenant transaction, then enqueues row chunks (up to 50 rows per message, well under the 128 KB limit), marking each batch sent only after its queue send succeeds. If a later chunk fails, `get_import_status` reports `queue_failed` with accurate `total_batches`, `batches_queued` and `batches_unsent`, and `resume_stock_import` (with confirmation form, same role and own-import checks) queues only the unsent batches. The consumer re-checks the message's tenant envelope and the user's membership/role, then processes each row idempotently using `import_rows` keyed by `(org_id, import_id, row_number)`:
  - `supplier_price_list` (`sku,unit_cost`, manager only): updates `products.unit_cost`; unknown SKU or invalid cost is a row error.
  - `stock_count` (`sku,counted_quantity`, staff or manager): inserts a `count` stock movement for the difference; unknown SKU or invalid count is a row error.
- Bad rows are recorded in `import_rows` and reported via `get_import_status`, not retried; transient failures retry and repeated failures go to the DLQ. `get_import_status` returns progress counts, batch counts and failed rows, paginated. A resumed send can duplicate a message only after a crash between the queue send and marking the batch sent; the `import_rows` ledger and deterministic movement IDs make replay skip every row already applied, so no row is applied twice.
- **Running cost:** $0 at pilot scale on Workers Free: 10,000 operations/day included, 24-hour message retention (fine because consumers run promptly; failed rows live in Neon), 128 KB max message, 100 messages per batch. Paid, if ever needed, includes 1,000,000 operations/month + $0.40 per additional million.
  - Pricing: https://developers.cloudflare.com/queues/platform/pricing/
  - Limits: https://developers.cloudflare.com/queues/platform/limits/

## Extras left out

- **Reference data and starter prompts** — supplier terms are served by `list_suppliers`; no document resources or rarely used starter prompts are needed.
- **Company SSO** — no customer requires their own identity provider; email/OAuth sign-in suffices.
- **Enterprise tier** — two small companies fit shared tables with RLS; no dedicated-database requirement yet.
- **Search by meaning** — staff have no document questions for now; structured SQL tools answer stock and PO questions.
- **KV caching** — small, frequently changing data; stale stock or price lookups would hurt more than caching helps.
- **Skills over MCP** — the reorder and approval flows are simple tools, with no multi-step per-company procedure to teach yet.
- **Durable Objects** — POs are single confirmed tool calls, not multi-turn drafts; no strongly consistent per-user draft state is needed.
- **Tasks** — no month-end report or other long-running job to track through MCP Tasks right now.
- **Events** — no alerts or webhook consumers requested; PO status and reminders are visible in tools and the PO card.
- **Self-serve plans and billing** — bespoke build invoiced monthly; no Stripe plans, usage limits or checkout.
- **Directory listing** — the product is onboarded directly to the client's companies; no public directory pack needed.

## Client support and fallbacks

- **Chosen extras need no MCP extension fallback:** Workflows and Queues are Cloudflare-side services behind ordinary MCP tools, so they work through plain tool calls in claude.ai, Claude Desktop and ChatGPT. Skills, Tasks and Events are not chosen, so no extension-support fallback is required for them.
- **Widget fallback:** every widget tool still returns a short text summary and structured content, so the app works in clients that do not render MCP Apps widgets.
- **Elicitation fallback:** clients without elicitation use the plain two-call confirmation flow. The retry must carry `confirmation_token` and the exact `confirmation_word` the user typed (`RECEIVE`, `IMPORT`, `SETTINGS`, `APPROVE`, `CANCEL`, `ADJUST`, `CREATE`, `RESUME`, or the member's email); `"yes"`, a missing word or any other text changes nothing. The server checks the word, but in this fallback it cannot prove a person typed it: the client or model supplies the value, so the pending response and tool descriptions tell the model never to fill `confirmation_word` itself and to pass only what the user typed.

## Next build steps

1. Clean the sales domain out of the copied base, create the new D1 database and Neon branch `step-21`, and scope every query and tool to the signed-in user's company.
2. Create the Neon schema and seed two sample companies; build the core tools, widgets, Workflows and Queues as described above; add the cross-tenant tests.
3. Security hardening, tests, evaluation (25 realistic prompts in claude.ai, Claude Desktop and ChatGPT), staging/production deploy, handover materials, `CLIENT.md` and the price.

## Security, tests and observability (prompt 7)

- **`SECURITY.md`** holds the threat model (assets, actors and trust boundaries, entry points, MCP-specific attacks), ranked risks `R1`-`R15`, defense-in-depth, assumptions, secrets/rotation, hardening gaps and a proof register mapping one or more tests to each risk.
- **New contract tests** guard the register and telemetry wiring: `test/security-risk-register.test.ts` checks the `R1`-`R15` rows, sections, test files, and that each proof test runs under `npm test`; `test/observability-contract.test.ts` checks structured tool-call logs, tool/database/queue spans, and safe error messages in the queue consumer and PO approval Workflow. Both run in `npm test`, `test:worker`/offline as listed, and CI.
- **Telemetry:** `src/workflows/purchase-order-approval.ts` logs only `safeErrorMessage(error)`; `src/imports/queue.ts` wraps each message in `withSpan("queue.stock_import.process", ...)` with bounded `org.id`, `import.kind`, `import.id` attributes. Workers Logs and traces are on in `wrangler.jsonc` and `cloudflare.config.ts`.
- **Test scripts:**
  - `npm run test:offline` — offline Node contract/unit tests (no `.dev.vars` or database needed).
  - `npm run test:db` — database-backed tenant, audit, queue-consumer and PO Workflow tests; needs `APP_DATABASE_URL` pointing at the `app_connector` role (never the owner).
  - `npm run test:worker` — Vitest tests in workerd.
  - `npm test` — full local sequence (`build:widgets`, database-dependent Node tests with `.dev.vars`, then `test:worker`).
- **Local results (working tree, uncommitted):** `npm run typecheck` passed; `npm run test:offline` passed 93/93; `npm run test:worker` passed 91/91 (10 files); `npm run eval:manual -- validate` passed after refreshing `evals/tools.snapshot.json` (25 cases, 29 tools, 4 widgets). `npm test` passed: 148/148 Node tests and 91/91 worker tests (10 files), after restoring the seed data on the `step-21` test Neon branch by clearing the business tables and re-applying `db/migrations/0003_seed_sample_companies.sql` in one transaction (the earlier manual-eval rows in `org_brightline_supply` had changed the seeded counts); tests and manual results were not edited during that test run. These are local working-tree runs, not evidence for a candidate commit; record exact-commit results in `VERIFICATION.md` after committing candidate `C`.

## Environments and CI/CD (prompt 7)

All Step 21 Cloudflare resources are now in the bootcamp's second Cloudflare account: `mypersonal0976@gmail.com` (`f28d68db333b99a78ca307e1a07fb805`), with workers.dev subdomain `learn-mcp-step21` registered on 2026-12-30. The old account's Step 21 D1 databases, queues and Hyperdrive config were left untouched, and no resources in steps 14-20 were changed. A stale local Wrangler account cache (`node_modules/.cache/wrangler/wrangler-account.json`) still pointed at the old account; it was removed so Wrangler resolves the second account.

| Mode | Worker | D1 auth DB | Neon branch (host only in this table) | Hyperdrive | Workflow / Queues |
| --- | --- | --- | --- | --- | --- |
| development | `learn-mcp-step-21` | `learn-mcp-step-21-auth-dev` (`2381fc1f-9136-4a29-a1d8-6c71003613c3`) | `step-21` (existing dev branch; `ep-winter-mouse-bdq4mbyo-pooler.c-8.us-east-2.aws.neon.tech`) | `learn-mcp-step-21-hd-dev` (`b979588b4aa54282920bb2681064099b`) | `po-approval-step-21`, `stock-imports-step-21` + `-dlq` |
| staging | `learn-mcp-step-21-staging` | `learn-mcp-step-21-auth-staging` (`f92b7fc3-b3a6-43c2-a5a0-42a8c2829af1`) | project `fragrant-math-67799100`, branch `step-21-staging` (`ep-weathered-hill-bon2br4q-pooler.c-11.us-east-2.aws.neon.tech`) | `learn-mcp-step-21-hd-staging` (`318fec3f50884d92bdf7515b2b44dc0a`) | `po-approval-step-21-staging`, `stock-imports-step-21-staging` + `-dlq` (queues provisioned) |
| production | `learn-mcp-step-21-production` | `learn-mcp-step-21-auth-production` (`38db05d2-53bc-4465-92dc-c3ccca2feec4`) | project `tiny-river-79786646`, branch `step-21-production` (`ep-jolly-bonus-bo2vuar1-pooler.c-11.us-east-2.aws.neon.tech`) | `learn-mcp-step-21-hd-production` (`bc1544b78bdf4798ac9b5876a52184e7`) | `po-approval-step-21-production`, `stock-imports-step-21-production` + `-dlq` (queues provisioned) |

- Public URLs: `https://learn-mcp-step-21.learn-mcp-step21.workers.dev`, `https://learn-mcp-step-21-staging.learn-mcp-step21.workers.dev`, `https://learn-mcp-step-21-production.learn-mcp-step21.workers.dev`.
- D1: all three databases were created in the second account on 2026-12-30 and `migrations/0001_better_auth.sql` was applied to each (`d1_migrations` records it; Better Auth tables verified: `account`, `session`, `user`, `organization`, `member`, `invitation`, `oauth*`, `jwks`, `rateLimit` and others). The dev database previously had no remote tables in the old account.
- Neon: the existing branches are unchanged and no Neon migrations were rerun. The three Hyperdrive configs use each branch's `app_connector` pooled URL from the ignored `.dev.vars*` files with `--caching-disabled`; `wrangler hyperdrive get` confirmed the expected host, `user=app_connector` and `cachingDisabled=true` for all three.
- **Production demo data (verified 2026-12-31):** the production Neon branch (`step-21-production`) already contains the demo seed data from `0003_seed_sample_companies.sql` (companies `org_brightline_supply` and `org_cedar_ridge`), so production is not an empty database.
- Queues: six queues were created in the second account (`stock-imports-step-21`, `-staging`, `-production` and each `-dlq`). The development Worker `learn-mcp-step-21` is deployed in the second account (latest deployment 2026-12-31; `wrangler deployments list` confirms it), and its Workflow `po-approval-step-21` exists (`wrangler workflows list`). Staging and production Workers were deployed on 2026-12-31 by manual workflow run [53003683654](https://github.com/mahnooransari78/learn-mcp/actions/runs/53003683654) at commit `d1ecbfffd8ff43463c688d53030a00f72f0fb892`: staging Worker version `2540e17c-d212-4294-b219-1335d42df87b` (deployed 2026-12-31T16:57:33Z) and production Worker version `454e1518-e63c-49b2-a59d-e034cad05713` (deployed 2026-12-31T17:05:58Z). Workflows are created with each Worker deploy.
- **Production Neon migration 0005 (verified 2026-12-31):** before migrating, backup branch `backup-before-0005` (`br-fancy-thunder-boytn3vs`) was created from `step-21-production` (`br-floral-flower-boscrfye`) in project `tiny-river-79786646` (state `ready`, `init_source: parent-data`, parent LSN `0/1D143C0`); the project has only those two branches. Preflight showed `_migrations` had `0001`–`0004`; `db/migrations/0005_import_batches.sql` was then applied to production with the owner `DATABASE_URL` at `2026-12-31T16:48:46.822Z` (`db:connector` was not run). Post-checks: `_migrations` has 5 rows (`0001`–`0005`); all 11 business tables have RLS enabled and forced; policy `import_batches_tenant` exists for `app_connector`; `app_connector` has `SELECT`, `INSERT`, `UPDATE` on `import_batches` only (no `DELETE` or `TRUNCATE`), has no `BYPASSRLS`, no superuser and no role memberships, and cannot read `_migrations`; the owner cannot `TRUNCATE` `import_batches`. No earlier migration was rerun and no other branch was changed or deleted.
- **GitHub environments and production Worker secrets:** the manual workflow used the `step-21-staging` and `step-21-production` GitHub environments; `step-21-production` contains exactly these five secret names (values not recorded): `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`, `DEPLOY_DATABASE_URL`, `BETTER_AUTH_SECRET`, `MCP_CONFIRMATION_SECRET`. `DEPLOY_DATABASE_URL` is the `app_connector` URL; `BETTER_AUTH_SECRET` and `MCP_CONFIRMATION_SECRET` are fresh values that differ from development and staging. The deployed production Worker has exactly two secrets: `BETTER_AUTH_SECRET` and `MCP_CONFIRMATION_SECRET`. No secret values are recorded in this repository.
- **Local verification on the updated working tree (2026-12-30, uncommitted):** `npm run check:deploy-target -- --mode development|staging|production` passed for all three (Hyperdrive host matches the expected branch; no placeholders remain); `npm run typecheck` passed; `npm run test:offline` passed 83/83; `npm run test:worker` passed 88/88 (10 files); `npx cf build --mode staging` and `--mode production` succeeded. These are local working-tree runs, not candidate evidence. `npm run test:db` against the staging Neon branch (49/49) was run before moving accounts, and Neon was not changed by the move.
- **CI/CD:** `.github/workflows/ci.yml` runs step-21 jobs `verify-step-21` (typecheck, `test:offline`, `test:worker`, architecture guard, `eval:manual -- validate`, PR/staging build), `deploy-staging-step-21` (on pushes to `main` when the `step-21-staging` environment has credentials), and `eval-staging-step-21` (fail-closed staging gate: requires `DEPLOY_DATABASE_URL`, validates the eval set, runs `test:db` against staging). Step 21 production is released only by the separate manual workflow `.github/workflows/step-21-production.yml` (`workflow_dispatch` from `main`), which runs step-21 verification, deploys staging, runs the staging gate and then deploys `learn-mcp-step-21-production` to the `step-21-production` environment; it never touches step 18, whose production release remains the manual `deploy_production=true` run in `ci.yml`. CI setup uses new GitHub environments `step-21-staging` and `step-21-production` (not step 18's `staging`/`production`) with separate `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `DEPLOY_DATABASE_URL`, `BETTER_AUTH_SECRET` and `MCP_CONFIRMATION_SECRET` values; optional `STAGING_MCP_URL` / `PRODUCTION_MCP_URL` variables set the deployment links.
- **Release status (verified 2026-12-31):** candidate commit `C` is `d1ecbfffd8ff43463c688d53030a00f72f0fb892`, pushed to `main` and tagged `step-21-done`. Manual workflow run [53003683654](https://github.com/mahnooransari78/learn-mcp/actions/runs/53003683654) (`Step 21 production`, `workflow_dispatch`) concluded `success` on 2026-12-31T17:06:03Z. All four jobs succeeded: `Typecheck, tests and architecture (step 21)`, `Deploy step 21 staging`, `Step 21 staging evaluation gate (deterministic)` and `Deploy step 21 production`. The deterministic staging gate ran the offline eval-set validation and `npm run test:db` against the staging branch. The production Worker was verified reachable at `https://learn-mcp-step-21-production.learn-mcp-step21.workers.dev/mcp` (HTTP 401 without OAuth sign-in; OAuth discovery endpoints return HTTP 200). Earlier CI run `52981635593` for the same commit also succeeded.

### Production rollback plan (staging Worker and DB copy drilled; production cutover not run)

- **Worker code:** `learn-mcp-step-21-production` has only one deployment and one version, `454e1518-e63c-49b2-a59d-e034cad05713` (deployed 2026-12-31T17:05:58Z). There is no earlier production Worker version to roll back to, so Cloudflare version rollback cannot target a prior good version. A code rollback means deploying a new reviewed commit through `.github/workflows/step-21-production.yml`, after the same verification and staging gate. Do not run `wrangler rollback` expecting a previous production version.
- **Database:** the pre-migration restore point is Neon backup branch `backup-before-0005` (`br-fancy-thunder-boytn3vs`), created from `step-21-production` (`br-floral-flower-boscrfye`) before `0005_import_batches.sql` was applied. For a database rollback, stop production writes, restore the production branch from that backup (or create a replacement branch from it and repoint Hyperdrive/configuration if the host changes) using the owner role only, then verify `_migrations` and RLS/grants before re-enabling traffic. Never use `app_connector` for restore or migration. The restore procedure was exercised on a copy branch; production cutover was not run.
- **Drill record (2026-12-31 UTC; staging + DB copy only):** for the staging Worker `learn-mcp-step-21-staging`, version A `3db088d2-0e64-4bd7-b640-9a06f95198f0` (deployment `2026-12-31T17:49:29.579Z`) was rolled back to earlier version B `f8725627-f945-4dde-8c49-2b87914163d1` at `2026-12-31T18:05:56.674Z`; `/mcp` returned HTTP 401 and `/.well-known/oauth-protected-resource/mcp` returned HTTP 200. It was rolled forward to A at `2026-12-31T18:07:30.640Z`; both checks returned 401/200 and A was live. No staging evaluation gate or client check was run during the rollback, and no production Worker was touched. In Neon project `tiny-river-79786646`, branch `drill-restore-0005` (`br-damp-river-bov1w8pa`) was created from `backup-before-0005` (`br-fancy-thunder-boytn3vs`) at `2026-12-31T18:08:45Z`; owner preflight (`neondb_owner`, `neondb`, host `ep-delicate-frost-boycwzff-pooler.c-11.us-east-2.aws.neon.tech`) showed `_migrations` `0001`–`0004` and no `import_batches`. `0005_import_batches.sql` was applied to the drill branch only on 2026-12-31 UTC (exact time not captured), with no `.dev.vars` override; post-check showed `_migrations` `0001`–`0005`, all 11 business tables with RLS enabled and forced, policy `import_batches_tenant` for `app_connector`, grants `SELECT`, `INSERT`, `UPDATE` only (no `DELETE` or `TRUNCATE`), and `app_connector` without `BYPASSRLS` or superuser. The drill branch was deleted on 2027-01-01 UTC (exact time not captured); `branches list` then showed only `backup-before-0005` (`br-fancy-thunder-boytn3vs`, `ready`) and `step-21-production` (`br-floral-flower-boscrfye`, `ready`). **NOT RUN:** applying a restore/cutover to `step-21-production`, repointing Hyperdrive, rolling back the production Worker (it has only one version), or running client/eval checks during rollback.
- **Secrets:** rotate through the GitHub `step-21-production` environment secrets and redeploy, or with `cf workers secrets update`; never record values. The Worker must retain exactly `BETTER_AUTH_SECRET` and `MCP_CONFIRMATION_SECRET`.
- **Post-rollback checks:** confirm `/mcp` returns HTTP 401 without sign-in, OAuth discovery endpoints return HTTP 200, the intended Worker version is live, and the staging eval gate passes before any production re-release. Record the drill and version IDs in `VERIFICATION.md` when run.

## Evaluation: 25 prompts for a stockroom worker and a stockroom manager

- **Case set:** `evals/manual-eval.json` — 25 prompts (11 stockroom worker/staff, 14 stockroom manager), covering all 29 tools and all 4 widgets (`stock-table`, `reorder-form`, `purchase-order-card`, `kpi-dashboard`), with expected tool, arguments, screen, role check and confirmation word (7 primary confirmation cases: `SETTINGS`, `CREATE`, `RECEIVE`, `IMPORT`, `ADJUST`, `APPROVE`, `CANCEL`; `resume_stock_import` is covered as the companion tool for `import-status` and asks for `RESUME`). `evals/README.md` documents the procedure and limits.
- **Offline validation:** `npm run eval:manual -- validate` passed locally on the working tree (25 cases, 29/29 tools covered, 4/4 widgets covered, 29 widgets/tools match `evals/tools.snapshot.json` and `widgets/widgets.json`). `evals/tools.snapshot.json` was refreshed on 2026-12-31 from the local Worker's `tools/list` because the confirmation-gated tools gained the optional `confirmation_word` input and the "never fill confirmation_word yourself" note in their descriptions.
- **Learner-recorded manual run (2026-12-31):** recorded in `evals/manual-results.json` and `evals/manual-pass.md`: claude.ai 25 pass, 0 fail, 0 skip, 0 not run; ChatGPT 25 pass, 0 fail, 0 skip, 0 not run. Both clients were run against the staging and production deployments for candidate `C` (`d1ecbfffd8ff43463c688d53030a00f72f0fb892`); client versions, account roles and per-environment timestamps were not recorded.
- **Claude Desktop: NOT RUN.** Claude Desktop remains 25 not run; it still needs two test users in the same seeded company (stockroom worker/staff and stockroom manager) signed in on that client. Record results with `npm run eval:manual -- record` (writes `evals/manual-results.json` and `evals/manual-pass.md`) and copy the summary here when done. No unobserved client result is claimed.

| Client | Worker (11 cases) | Manager (14 cases) | Notes |
| --- | --- | --- | --- |
| claude.ai | 11 pass | 14 pass | 25 pass, 0 fail, 0 skip, 0 not run on staging and production (candidate `C`); see `evals/manual-pass.md` |
| Claude Desktop | Not run | Not run | 25 not run; needs test users in the same seeded company |
| ChatGPT | 11 pass | 14 pass | 25 pass, 0 fail, 0 skip, 0 not run on staging and production (candidate `C`); see `evals/manual-pass.md` |

- **Screenshots required by the submission checklist:** `claude.png` and `chatgpt.png` exist in the step root as cropped composites that hide the personal name, sidebar and browser URL. `claude.png` shows four widgets: `reorder-form` (from `claude21.png`), `purchase-order-card` (`claude21.3.png`), `stock-table` (`claude21.5.png`) and `kpi-dashboard` (`claude21.6.png`). `chatgpt.png` shows three widgets: `reorder-form` (from `GPT21.png`), `purchase-order-card` (`GPT21.2.png`) and `kpi-dashboard` (`GPT21.7.png`). Both clients now show at least three different widgets chosen from intent. Raw captures also include a CSV stock-import confirmation (`claude21.4.png`), a 403 `remove_member` response (`GPT.png`), an inventory summary view (`gpt21.6.png`) and an inventory trends chart (`gpt21.8.png`). Raw capture folders remain local and are not part of this commit.
- **Release verification record:** `VERIFICATION.md` records candidate `C` (`d1ecbfffd8ff43463c688d53030a00f72f0fb892`), the succeeded CI/production release checks, and the learner-recorded claude.ai and ChatGPT 25-prompt passes against staging and production per `docs/agentic-app-verification.md`; Claude Desktop, oracle comparison, logs/traces observation and reviewer sign-off are still open, and the drill covered only the staging Worker and a Neon copy branch (production cutover/Hyperdrive repoint and production Worker rollback were not tested), so it does not claim full release approval.

## Handover: architecture, new-client setup, limits, demo and price (prompt 8)

**Conditional branches not taken.** The commercial model is a bespoke build for one client, invoiced monthly. Neither self-serve billing nor directory listing was chosen, so there are no plans or usage-limit billing, no Stripe checkout and no `DISTRIBUTION.md`. The only extras built are Workflows (purchase-order approval and delivery reminders) and Queues (CSV imports).

**Status of this section.** Everything below is written from the current working tree. Staging and production are deployed from candidate `d1ecbfffd8ff43463c688d53030a00f72f0fb892` via workflow run `53003683654`, and production migration `0005_import_batches.sql` is applied with backup branch `backup-before-0005` as the pre-migration restore point. The 25-prompt evaluation has learner-recorded runs in claude.ai and ChatGPT (25 pass each) against staging and production for candidate `C`, and has not been run in Claude Desktop. Treat the setup steps and demo script as the operator's runbook and plan, not as a record of a completed client handover.

### Architecture diagram

```mermaid
flowchart TB
  subgraph Clients["MCP clients"]
    Claude["claude.ai / Claude Desktop"]
    ChatGPT["ChatGPT custom connector"]
  end

  subgraph Worker["Cloudflare Worker: learn-mcp-step-21 (per environment)"]
    Auth["Better Auth OAuth and pages<br/>/api/auth/*, /sign-in, /select-company, /consent, /sign-out"]
    MCP["Stateless MCP handler /mcp<br/>29 tools, 4 ui:// React widgets"]
    Guard["Token guard and tenant context<br/>verify access token, re-check membership and role in D1"]
    Workflow["PurchaseOrderApprovalWorkflow<br/>binding PO_APPROVAL"]
    Consumer["Queue consumer<br/>binding STOCK_IMPORTS"]
  end

  D1[("D1 auth database<br/>user, session, organization, member, invitation, OAuth client")]
  HD["Hyperdrive (query caching off)"]
  Neon[("Neon Postgres<br/>business tables with forced RLS on org_id<br/>app_connector role, no BYPASSRLS")]
  WFEngine["Cloudflare Workflows engine<br/>approval wait, delivery wait, reminders"]
  Queue[["Queue stock-imports + DLQ"]]
  Logs["Workers Logs and Traces"]

  Claude -->|"OAuth 2.1 + MCP over HTTPS"| Auth
  ChatGPT -->|"OAuth 2.1 + MCP over HTTPS"| Auth
  Claude -->|"tool calls, resources/read"| MCP
  ChatGPT -->|"tool calls, resources/read"| MCP
  Auth <-->|"users, sessions, orgs, tokens"| D1
  MCP --> Guard
  Guard -->|"membership and role on every request"| D1
  Guard -->|"set_config app.tenant_id per transaction"| HD
  HD --> Neon
  Guard -->|"submit / approve / receive / cancel events"| Workflow
  Workflow <--> WFEngine
  Workflow -->|"re-check membership and role"| D1
  Workflow -->|"tenant-scoped writes and timeline"| HD
  Guard -->|"enqueue row chunks"| Queue
  Queue --> Consumer
  Consumer -->|"re-check membership and role"| D1
  Consumer -->|"idempotent row writes"| HD
  MCP -.->|"structured tool-call logs and spans"| Logs
  Workflow -.->|"safe-error logs"| Logs
  Consumer -.->|"span per message"| Logs
```

**What the diagram shows:** users sign in through Better Auth on D1 and choose a company; every tool call carries a verified token whose company (`org_id`) and role are re-checked against D1. Business reads and writes go only through Hyperdrive to Neon as `app_connector`, with row-level security set per transaction. Long-running approval and delivery reminders run in Workflows; CSV row chunks run through the Queue and its dead-letter queue. Both background handlers carry the tenant envelope and re-check the acting user's membership and role before writing.

### Setup steps for a new client

These steps assume a new bespoke deployment for one client. Step 21 currently hard-codes the bootcamp's resource IDs in `config/environments.ts` and `wrangler.jsonc`, so start from a copy/fork of this folder and replace them with the client's own resources. Never reuse the bootcamp account, demo data or secrets for a client.

**A. Provision the environment (operator, once per client and per environment)**

1. **Cloudflare account.** Use the client's account (or a dedicated account for them). Workers Paid is recommended for a production client ($5/month account minimum); the Free plan can run a small pilot but has daily request/queue/Workflow caps (see the price section). Note the account ID; enable the `workers.dev` subdomain or plan a custom domain.
2. **Neon project and branch.** Create a Neon project or branch for the client and copy the pooled owner connection string and pooled host from the Neon console. Keep the owner string only in the operator's password manager and local ignored env file; keep the Neon branch separate per environment (staging and production must not share a branch or database).
3. **Create Cloudflare resources** (per environment):
   - D1 auth database: `wrangler d1 create <client>-inventory-auth-<env>`.
   - Queue and dead-letter queue: `<client>-stock-imports-<env>` and `<client>-stock-imports-<env>-dlq` (the Workflow is created on deploy).
   - Note the D1 database ID and the Neon host; the Hyperdrive config is created in step 5.
4. **Migrate the schemas as the owner** (never as `app_connector`):
   - D1 auth tables: apply `migrations/0001_better_auth.sql` to the client's D1 database (for example `wrangler d1 migrations apply DB --remote` once `wrangler.jsonc` points at that database, or `--database-id`/the database name for another environment). Verify the Better Auth tables exist.
   - Neon business tables: with `DATABASE_URL` set to the owner connection string, run `npm run migrate` (runs `src/db/migrate.ts` over `db/migrations/0001`–`0005`). **`0003_seed_sample_companies.sql` is demo data only** (`org_brightline_supply` and `org_cedar_ridge`): for a real client, skip it in the client copy or delete those two demo organizations' rows with the owner afterward. Do not leave demo tenants in a client database.
   - Create the least-privilege connector role: `OWNER_DATABASE_URL="<owner-url>" CONNECTOR_PASSWORD="<new random password>" npm run db:connector` (or `npx tsx scripts/setup-connector-role.ts`). The script grants only the table privileges the tools need, refuses `BYPASSRLS`, and verifies the connector login. Save the resulting `app_connector` pooled connection string for Hyperdrive only.
5. **Create the Hyperdrive config** with the `app_connector` pooled connection string and caching disabled, for example `wrangler hyperdrive create <client>-inventory-hd-<env> --connection-string="<app_connector-pooled-url>" --caching-disabled`, and note its ID.
6. **Point the configuration at the client's resources.** Update `config/environments.ts` for the environment's `workerName`, `publicUrl`, `domains`/`workersDev`, `d1` id and name, `hyperdriveId`, `workflowName`, `importsQueueName`, `importsDlqName`, `readLimitNamespaceId` and `writeLimitNamespaceId` (distinct per environment and per read/write bucket; plain string IDs, no provisioning step). `BETTER_AUTH_URL` is derived from `publicUrl` by `config/worker-config.ts`, so it must be the exact deployed origin with no trailing slash. Update `wrangler.jsonc` too if local development uses the client's dev resources. Run `npm run check:deploy-target -- --mode <mode>` before deploying.
7. **Secrets.** Generate fresh, independent random values for `BETTER_AUTH_SECRET` and `MCP_CONFIRMATION_SECRET` (for example `openssl rand -base64 48`), at least 32 characters for `MCP_CONFIRMATION_SECRET`. Upload them to the Worker with `npx cf workers secrets update BETTER_AUTH_SECRET --worker <workerName>` and the same for `MCP_CONFIRMATION_SECRET`, or set them as the GitHub environment secrets for CI. Staging and production must use different values. Never put either value in `config/environments.ts`, `wrangler.jsonc` or git.
8. **Deploy and smoke-check.** Run `npm run deploy:production` (or `npm run deploy:staging`) after secrets exist, or push the committed candidate so CI deploys staging first and production through the manual workflow. Confirm `https://<origin>/mcp` answers and the OAuth discovery documents load, then run `npm run eval:manual -- validate` and the staging checks.

**B. Onboard the client's company and people (operator, with the client's manager)**

1. **Create the company and first manager.** Open `https://<origin>/sign-in`, choose **Create account**, and sign up with the client manager's work email and a password of at least 10 characters. On first sign-in, Better Auth creates a personal organization named `My company` with the account as its admin (which the app maps to the `manager` role). This organization's ID is the client's tenant key: rename it to the client's legal/trading name (and set a sensible slug) through the Better Auth organization API or D1, and record its ID. The Neon business data for this client must use that same ID as `org_id`.
2. **Add staff.** A manager can call `invite_member`, which creates a pending Better Auth invitation in D1 (expires after 7 days). **There is no invitation-acceptance page in this app yet** (`src/pages.ts` has only sign-in, select-company and consent), so invites cannot be completed by the invitee in the browser. Until that page is built, the operator completes onboarding manually: the staff member creates an account at `/sign-in` (which creates their own personal company, harmless), and the operator inserts a `member` row in the client's D1 database linking that user ID to the client organization with role `member` (maps to `staff`) or `admin` (maps to `manager`). The person then reconnects and picks the client company at `/select-company`. Remove departed staff with the `remove_member` tool (a manager cannot remove themselves or the last manager).
3. **Set company settings.** As manager, call `update_company_settings` (confirmation word `SETTINGS`) to set currency and default lead time. `low_stock_email` is stored only; no email is sent (see known limits).
4. **Load suppliers and products.** Either the client manager uses the manager tools (`create_supplier`, `create_product`, `update_reorder_rules`, `update_supplier`, `update_product`) through Claude or ChatGPT, or the operator loads rows with owner SQL using the client's `org_id`. There is no bulk catalog CSV import: product SKUs must exist before price-list or stock-count CSV imports can match them. Do not copy the bootcamp's sample catalog into a real client's tenant.
5. **Set opening stock and bring in spreadsheets.** Use `adjust_stock` (manager, confirmation word `ADJUST`; refuses a movement that would make on-hand negative) for small corrections, or `start_stock_import` with a `stock_count` CSV (`sku,counted_quantity`) for opening counts. Supplier price lists use `start_stock_import` with `supplier_price_list` (`sku,unit_cost`, manager only). Both show a confirmation form before anything is queued.
6. **Connect the clients.** In claude.ai, Claude Desktop and ChatGPT, add a remote MCP connector pointing at `https://<origin>/mcp`. Sign in with the client account, pick the client company at `/select-company` if more than one company is listed, and approve the requested scopes at `/consent`. Do this separately for a worker account and a manager account so both roles are tested. ChatGPT connector setup and widget rendering were exercised in the learner-recorded manual run against staging and production for candidate `C`; re-verify live for a new client deployment.
7. **Acceptance and handover.** Run the client's acceptance tests and the 25-prompt evaluation against staging, record observed results (never mark an unrun case passed), capture the screenshots, agree a support contact and backup routine, and keep the operator runbook and a list of the client's resource names and IDs in the handover document. Never hand over the Neon owner connection string, `BETTER_AUTH_SECRET` or `MCP_CONFIRMATION_SECRET`.

**C. Routine operations.** Use Neon's branching/restore features according to the client's Neon plan, watch Workers Logs/Traces for failed tool calls, rotate the two Worker secrets through `cf workers secrets update` if exposed, and apply schema or dependency changes through a reviewed commit and the staging-to-production flow. The `audit_log` table is append-only and readable only by managers through `list_audit_log`.

### Known limits and fallbacks

**Readiness limits (current state):**
- **Deployment status (verified 2026-12-31):** production Worker `learn-mcp-step-21-production` is deployed at `https://learn-mcp-step-21-production.learn-mcp-step21.workers.dev/mcp` (HTTP 401 without OAuth sign-in; OAuth discovery endpoints HTTP 200), version `454e1518-e63c-49b2-a59d-e034cad05713`, from workflow run `53003683654` at commit `d1ecbfffd8ff43463c688d53030a00f72f0fb892`. Staging Worker `learn-mcp-step-21-staging` was deployed by the same run (version `2540e17c-d212-4294-b219-1335d42df87b`). The development Worker `learn-mcp-step-21` remains deployed at `https://learn-mcp-step-21.learn-mcp-step21.workers.dev/mcp` with its Workflow `po-approval-step-21`. Production migration `0005_import_batches.sql` is applied; backup branch `backup-before-0005` is the pre-migration restore point. The production Worker has exactly two secrets (`BETTER_AUTH_SECRET`, `MCP_CONFIRMATION_SECRET`).
- **Real-client evaluation only partly observed:** claude.ai and ChatGPT each have a learner-recorded 25-prompt run against staging and production for candidate `C` (25 pass, 0 fail, 0 skip; `evals/manual-results.json`, `evals/manual-pass.md`). Claude Desktop is not run. Root `claude.png` (four widgets) and `chatgpt.png` (three widgets) are committed cropped composites; raw capture folders remain local and are not committed. `CLIENT.md` exists but is a draft with no client interview, demo or acceptance results. Demo video and project defence links were not present in this workspace, and no unobserved result is claimed.
- **No self-serve billing or directory listing:** this is a bespoke, monthly-invoiced build. There are no per-company plans, usage metering or Stripe checkout, and no directory submission pack. `DISTRIBUTION.md` is intentionally absent.

**Product scope limits (extras deliberately left out):** no company SSO, no dedicated database/enterprise tier (all companies share one Neon branch with RLS), no search by meaning (pgvector), no KV caching, no Skills over MCP, no Tasks, no Events, no Durable Objects and no self-serve billing. Only Workflows and Queues were built.

**Auth and onboarding:**
- Email/password sign-in only; no SSO, no email verification required, and no password-reset email flow or UI because no mail provider is configured.
- `invite_member` creates a pending D1 invitation only; there is no accept-invitation page, so staff onboarding is operator-assisted (insert D1 `member` rows) as described above.
- There is no UI to create or rename companies or to switch company while connected: first sign-in auto-creates a personal company, `/select-company` chooses among memberships at connection time, and there is deliberately no switch-company tool. Operators rename organizations via the Better Auth API/D1.
- Client registration supports Client ID Metadata Documents (CIMD) through `@better-auth/cimd`, advertised as `client_id_metadata_document_supported: true`; only the exact Claude and ChatGPT metadata and JWKS URLs are allowed (`src/auth/cimd.ts`). Dynamic client registration remains as a fallback and is restricted to Claude and ChatGPT callback URIs (allowlist in `src/auth/redirects.ts`); other MCP clients need the allowlist updated.
- OAuth endpoints have Better Auth rate limits (register 10/hour, authorize 100/hour, token 50/hour, sign-up 10/hour, sign-in 10/minute) stored in D1.

**Rate limiting and usage controls:**
- Per-user tool limits use the Cloudflare Workers Rate Limiting binding (`READ_LIMIT` 120 read calls/min for read tools and guarded protocol methods; `WRITE_LIMIT` 20 write calls/min inside write handlers), keyed by the verified company and user ids (`orgId:userId`). The bindings are configured in `wrangler.jsonc` and `cloudflare.config.ts` (via `config/worker-config.ts`), with separate `namespace_id`s per environment and per read/write bucket (`config/environments.ts`). The namespace ids are plain strings, so no extra provisioning step is needed. Limits are enforced **per Cloudflare location and are approximate**, not a global exact counter, and a missing, failing or malformed binding fails closed. OAuth endpoints keep their separate D1-backed per-IP limits above; a Workers spending cap or Cloudflare WAF rules are still reasonable operator-side guardrails.

**Workflows (purchase-order approval and reminders):**
- The approval wait is 30 days; delivery reminders record on the PO timeline every 2 days up to 14 days, then an overdue reminder and stop. These windows are fixed in code (`src/workflows/params.ts`) and cannot be changed per company.
- "Sent" is an app status plus timeline entry; no email or EDI is sent to suppliers. Reminders likewise appear only on the PO timeline/card. If the Workflow needs manual intervention there is no dedicated operator UI; tools and the PO timeline are the interface.
- Completed/errored Workflow instance state is retained 3 days on Workers Free and 7 days by default on Workers Paid (configurable on Paid); the durable PO, timeline and reminders live in Neon, so that retention does not lose business records.
- Workflow runs can be delayed by Cloudflare scheduling; waits do not consume CPU time.

**Queues and CSV imports:**
- CSV limits: 200,000 bytes, 1,000 data rows, strict headers `sku,unit_cost` (price list, manager only) and `sku,counted_quantity` (stock count, staff or manager), up to 50 rows per queue message. Unknown SKU or invalid value marks that row failed; failed rows are stored and shown by `get_import_status`, not retried automatically.
- There is no bulk import for suppliers, products or initial catalog: those come from manager tools or operator SQL.
- The dead-letter queue has no consumer or review UI; an operator inspects it in the Cloudflare dashboard/Wrangler. Queue message retention is 24 hours on Free and 4 days by default on Paid; normal processing is prompt.
- Queue batch size is 5, `max_retries` 5 with 60-second retry delay (from `wrangler.jsonc`/queue config).

**Data, security and operations:**
- Stock is append-only via `stock_movements`; there is no hard delete for suppliers or products (deactivate products instead), and there is no undo tool for adjustments beyond posting a correcting movement.
- `low_stock_email` is stored as a setting only; no low-stock, approval or delivery emails/alerts are sent.
- Row-level security depends on every query going through `forTenant`; the connector role has no `BYPASSRLS` and no schema-change rights. The owner role is required for migrations and operator data loads and must stay off the Worker. The CI staging gate ran `npm run test:db` against the staging branch and passed for candidate `d1ecbfffd8ff43463c688d53030a00f72f0fb892`; production RLS, policies and `import_batches` grants were verified on 2026-12-31, but the cross-tenant suite has not been run against the production branch.
- Backups and point-in-time restore rely on the Neon plan chosen by the client (Free has a 6-hour history window and 1 GB limit; Launch extends history up to 7 days). Backup branch `backup-before-0005` (`br-fancy-thunder-boytn3vs`) exists as the pre-0005 restore point for production. A restore drill on copy branch `drill-restore-0005` (`br-damp-river-bov1w8pa`, deleted 2027-01-01 UTC) applied `0005` and verified migrations, RLS and grants; production cutover and Hyperdrive repoint were not run.
- Observability is Workers Logs and traces with `head_sampling_rate: 1`; there are no alert rules, SLOs or on-call paging configured. Audit log covers tool calls, not sign-in events.
- Scale target is the planning assumption only: about 2 tenant companies, 5 staff each, about 500 SKUs and 50 POs per month. No load test has been run, and lists are paginated (up to 50 stock/products, 25 POs) to keep payloads small.
- URLs are on `workers.dev` within the `learn-mcp-step21` subdomain; no custom domain or client-branded domain is configured yet.

**Client compatibility fallbacks (as designed):**
- Every widget tool also returns a short text summary and structured content, so clients that do not render MCP Apps widgets still get an answer; the React widget is an enhancement, not the only path.
- Confirmations use stateless `input_required` elicitation with an HMAC-sealed `requestState` bound to company, user, tool, arguments and a 5-minute expiry; clients without elicitation use the plain two-call confirmation fallback. In the fallback the server requires the exact confirmation word (or member email) and refuses `"yes"` or a missing word, but it cannot prove the user typed the word: the client or model supplies `confirmation_word`, and the prompt and tool descriptions instruct the model never to fill it itself and to pass only what the user typed. Actual elicitation and widget behaviour have been recorded in the learner's claude.ai and ChatGPT runs against staging and production for candidate `C`; Claude Desktop must still be observed in the real-client evaluation.

### Three-minute demo script (plan — not yet recorded)

**Before the demo:** deploy staging (or production) and seed a demo tenant (Brightline Supply) with the manager and stockroom worker accounts connected; have a purchase order in `pending_approval` (for example PO-0005) and a small two-line CSV ready to paste. Keep the demo tenant separate from any client data. Suggested timing assumes about 150 spoken words per minute; leave room for the widgets to load.

| Time | On screen / action | What to say |
| --- | --- | --- |
| 0:00–0:15 | Title or connected server list in Claude/ChatGPT | "Brightline Supply tracks stock in spreadsheets and chases purchase orders by hand. Stockroom Inventory puts a governed inventory assistant inside Claude and ChatGPT: ask about stock, reorder, approve and receive — and the right screen opens in the conversation." |
| 0:15–0:35 | Open connector, show sign-in, company choice and consent | "Staff sign in with their work account, pick their company, and approve only the access they need. Every call is tied to that company and role; no tool ever takes a company ID from the user." |
| 0:35–1:10 | As worker: type "What's low on stock?" → `stock-table`; then "What should I reorder?" → `reorder-form`; edit a quantity, create the PO and confirm with `CREATE` | "The worker asks in plain language and gets the stock table. The reorder form suggests lines by supplier; creating the purchase order asks for confirmation before anything is saved. Submitting it moves the PO to pending approval and starts a durable approval workflow." |
| 1:10–1:45 | Switch to manager: "Show me PO-0005" → `purchase-order-card`; approve (`APPROVE`); record a partial delivery (`RECEIVE`); briefly point at the timeline and `kpi-dashboard` from "How is inventory doing?" | "The manager sees the same order as a card with lines, total and timeline. Approving records who approved and when, and marks it sent. Receiving a partial delivery updates quantities and status. The workflow keeps the waiting-for-delivery state and adds reminders on the timeline, even across days." |
| 1:45–2:15 | Manager pastes a two-line `sku,unit_cost` CSV → `start_stock_import` → confirm `IMPORT`; ask "What's the import status?"; optionally ask for the audit log | "Spreadsheet work runs in the background through Cloudflare Queues: the CSV is validated, processed row by row, and bad rows are reported instead of silently failing. Every write is confirmed and recorded in the audit log." |
| 2:15–2:35 | Worker tries to approve a PO and is refused; show a query that returns nothing from the other demo company | "Roles are enforced on the server: a worker cannot approve. Each company's rows are isolated by Postgres row-level security, and the connector role cannot bypass it — one tenant cannot see another's data." |
| 2:35–3:00 | Close on one slide or the architecture diagram: Worker, D1 auth, Neon + Hyperdrive, Workflows, Queues | "It runs on Cloudflare Workers with Neon Postgres, with tests, structured logs and a staging-to-production path. It is a bespoke build invoiced monthly, with Workflows and Queues as the only extras the brief needs. Next step: a short pilot with your real stock list and acceptance tests." |

**Do not claim in the demo:** any result that has not been observed in the live client, email or supplier notifications (none are sent), exact global rate limits (the Workers Rate Limiting binding counts per Cloudflare location and is approximate), or a custom domain (not configured).

### Suggested monthly price and reasoning

**Suggested price: $499 per month (USD), invoiced monthly, for one bespoke client deployment**, plus a **one-time setup and onboarding fee of $2,500**. The monthly price covers one client deployment with up to two tenant companies, up to 10 staff accounts in total, about 1,000 SKUs and about 100 purchase orders per month; it includes business-hours email support, dependency/security updates and a monthly review of logs and backups. It does not include the client's Claude/ChatGPT subscriptions or API usage (paid by the client), custom integrations, SSO, a dedicated database, supplier EDI/email, or an uptime SLA.

**Cost basis (list prices checked 2026-12-30; verify before quoting):**

| Item | Current list price / allowance | What this product uses at pilot scale |
| --- | --- | --- |
| Cloudflare Workers Paid | $5/month minimum per account; includes 10M requests, 30M CPU-ms, D1 allowances, Hyperdrive unlimited queries | One Worker per environment plus Workflow/queue invocations; pilot workload is a tiny fraction of the included usage. Free plan ($0) is possible for a limited pilot but has daily request/CPU caps (100k requests/day, 10 ms CPU/invocation). |
| Cloudflare Workflows | Included in Workers plans: 500,000 steps/month and 1 GB-month storage on Paid (3,000 steps/day on Free); extra steps $0.80 per 100k; requests/CPU share Workers allowances | 50 POs/month × roughly 8–12 steps each is well under 1,000 steps/month; negligible cost. (Step/storage billing applies from 10 August 2026.) |
| Cloudflare Queues | 1,000,000 operations/month included on Paid (10,000/day on Free); extra $0.40 per million operations | CSV imports at pilot scale are thousands of operations at most; negligible. |
| D1 (auth) | 25 billion rows read and 50 million rows written/month included; 5 GB storage included; extra storage $0.75/GB-month | Sign-in and membership data only; within the included allowance. |
| Hyperdrive | Included in Workers plans; unlimited queries on Paid | No separate charge. |
| Workers Logs & Traces | 50 GB ingestion and 10 GB-month storage included per month on Paid; extra ingestion $0.25/GB, storage $0.10/GB-month | Small structured logs and traces at pilot scale; within the included allowance. |
| Neon Postgres | Free: $0 (100 CU-hours/project/month, 1 GB/project, 20 GB account storage, scale-to-zero after 5 minutes, 6-hour restore history). Launch: pay-as-you-go — $0.106/CU-hour, $0.35/GB-month storage, extra branches $1.50/branch-month; Neon's own examples are about $16/month for a low-load MVP and $26/month for a small SaaS with production and staging branches | Budget roughly $16–$26/month on Launch for a production branch plus staging branch with reliable compute; $0 on Free for the pilot. |
| Custom domain (optional) | Registrar fee, typically about $10–$15/year | Not configured yet; `workers.dev` is $0. Pass through at cost if the client wants their own domain. |

**Planning figure:** about **$25–$35 per month in infrastructure** for a production deployment (Workers Paid $5 + Neon Launch roughly $16–$26 + a small observability/domain buffer), or about **$5 per month** for a minimal pilot on Neon Free. At $499/month that leaves roughly a **93–95% gross margin** before support time.

**Why $499/month is a fair price:**
- **Value to the client:** for a small distributor with about five staff, 500 SKUs and 50 purchase orders a month, the app replaces spreadsheet reconciliation and manual PO chasing. Saving one manager two to four hours a week is worth roughly $260–$520/month at a $30/hour loaded cost, before counting fewer stockouts and less over-ordering. $499 sits near the low end of that value, not at a multiple of infrastructure cost.
- **It is a bespoke product, not a self-serve tool:** the fee pays for hosting, monitoring, security updates, dependency upgrades, a maintained staging-to-production pipeline and a support relationship, not just compute. The one-time $2,500 setup fee covers provisioning, schema setup, data loading, connector setup, acceptance testing and training (roughly one to two days of FDE work).
- **It stays simple to buy:** one monthly invoice for one client matches the agreed commercial model, with no Stripe billing, plan gating or usage metering to maintain. If the client later adds companies, seats or volume, quote a tiered add-on (for example per extra tenant company or per additional block of users) rather than turning on self-serve billing.
- **Caveat:** these are proposed prices before a live client demo and a Claude Desktop evaluation; staging and production are deployed, claude.ai and ChatGPT have learner-recorded manual passes against both, and no client has been billed or tested yet. Revisit after the first pilot once actual usage, support hours and Neon/observability bills are observed.
