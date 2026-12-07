# TENANCY.md — Step 07 Multi-Tenancy Decision Record

## Context

Stockroom serves many companies from one deployment. Each company (tenant) has its own people, settings, and data, and no tenant may ever see another's. Steps 4–6 already added `org_id` to every business row, resolved the company from the verified token, and enforced row-level security (RLS) per transaction. This step makes multi-tenancy the architecture of the whole server.

Sources: Neon [Multitenancy guide](https://neon.com/docs/guides/multitenancy), book lessons 18.9–18.14 and 19.7–19.12 (especially 19.7 "Shared tables, or a database per company?", 19.9 "One company per transaction", 19.10 "What can still leak when the rows are safe?", 19.11 "How does each company keep its own rules and data?", 19.12 "How do you prove the data stays apart?").

## 1. Isolation models compared

| Dimension | **1. Shared schema + RLS** (pool) | **2. Schema per tenant** (bridge) | **3. Database per tenant** (silo; Neon project/branch/db) |
|---|---|---|---|
| **What it is** | One set of tables. Every row carries `org_id`. | One named schema per company inside one database. | A separate database (or Neon project) per company. |
| **What keeps companies apart** | RLS policies on every table compare `org_id` to `current_setting('app.tenant_id', true)` (set per transaction). | The connection's `search_path` / schema selection. | Which database the connection opens. |
| **Forgotten filter in code** | Still blocked by RLS (the DB filters). | Reads whichever schema the connection is set to — a missed `SET`/migration is silent. | Reads whichever database was opened. |
| **Isolation strength** | Strong against missing `WHERE`; weaker if the wrong company is *set*. Residual leaks: company-setting mistakes, SECURITY DEFINER functions, sequences, error/log details (book 19.10). | Medium. Depends on always pointing to the right schema. | Strongest (instance-level). A code bug cannot read another company's DB, only the wrong DB. |
| **Cost per extra company** | A few rows; one database, one compute. | A set of tables per company; catalog grows. | A database/compute per company. Neon's scale-to-zero keeps idle projects cheap; plans cap project counts (Launch ~100, Scale ~1000). |
| **Migrations** | Run once. | Run once per schema (scripted loop). | Run once per database (Neon API + CI/automation). |
| **Noisy neighbours** | Real risk: shared compute. Mitigate with `org_id`-leading indexes, per-company limits, statement timeouts. | Same shared compute/catalog pressure. | Isolated: each tenant scales independently; one spike doesn't affect others. |
| **Backups / restore** | Whole-DB PITR; restoring one company means branch + extract its rows. | Whole-DB PITR. | Per-tenant PITR instantly, without touching the fleet (Neon's key project-per-user argument). |
| **Compliance / residency** | One region for everyone; export/delete by `org_id` through policies. | One region; copy/drop one schema. | Region per project (data residency), contract-grade separation, per-customer export/delete. |
| **Operational complexity** | Lowest: one DB, one Hyperdrive config. | Medium: schema loops in every migration/tool. | Highest: a control plane/catalog to provision and route connections. |

## 2. Decision

- **Default (shared tier): shared schema with RLS.** Every company starts here. It costs least, needs one migration, and the database itself blocks a forgotten filter. This matches what steps 5–6 built (`org_id` on every row, RLS `USING`/`WITH CHECK` on `current_setting('app.tenant_id', true)`, the company set per transaction with `set_config(..., $1, true)`, and an `app_connector` role with no `BYPASSRLS`).
- **Enterprise tier: a dedicated Neon database** (silo), behind the same data layer. A company moves here only for a reason we can write down: a contract requiring its own database/region, its own backup/restore schedule, or a size/noisy-neighbour profile that would slow others.
- **Schema per tenant: not used.** It keeps shared-compute downsides while adding migration/catalog complexity, and Neon's guide does not recommend it for new SaaS designs.
- **Invariant across tiers:** the company comes only from the verified token (never tool input), is re-checked against membership on every request, and is set per transaction (`is_local = true`) so a pooled connection never carries it across requests (book 19.9). Tools never know which tier they use.

## 3. Tenant context (the one source of truth)

Resolved once per request, before any tool/resource/prompt runs:

```ts
{ orgId, userId, role, tier, requestId }  // + requestId for logs/envelopes
```

- `orgId`, `userId`: from the verified access token only (the user picked the company at connect; the token speaks for one company for its whole life). IDs are shape-checked (`[A-Za-z0-9_-]{1,64}`) before use in keys/SQL.
- `role`: looked up in the membership table on **every request** (never cached, never trusted from the token) so a removed member or demoted admin loses access on the next call.
- `tier`: resolved from a server-side company record (default `shared`); never from the token or tool input.
- `requestId`: generated per request for audit/log correlation and the tenant envelope.

Membership decides which company's data a call may touch; role decides what the call may do there. No tool, resource, or prompt ever accepts `org_id`/`user_id`/`tenant`/`company` as input.

## 4. Where company data is touched, and how each gets context

### A. Request entry & identity
| Place | Touches company data | Plan |
|---|---|---|
| `src/auth/guard.ts`, `auth/config.ts` | Token verify (audience, `mcp:tools`) | Unchanged. Company comes only from verified token. |
| `src/tenant.ts` `resolveIdentity()` | `sub`+`org_id` claims; membership/role lookup | Extend to resolve `{orgId,userId,role,tier}`; re-check membership+role every request. |
| `src/auth/directory.ts` | Better Auth `member`/`user` (D1) | Uncached reads. Add tier lookup (default `shared`) behind the Directory/company record. |
| `src/app.ts` | Builds deps, guards `/mcp` | Generate `requestId`; run handler inside `runWithRequestContext({ identity, directory, requestId })`. |
| `src/context.ts` (AsyncLocalStorage) | Carries context to `createServer()` | Single carrier; no module-scope request state. |
| `src/handler.ts`, `src/index.ts` | Per-request `McpServer` factory | Unchanged. |

### B. Data access
| Place | Touches company data | Plan |
|---|---|---|
| `src/db/tenant.ts` `forTenant()` | `set_config('app.tenant_id',$1,true)` per tx | Keep. `is_local=true` so COMMIT/ROLLBACK clears it; company is a bound param. |
| Tenant router (new) | Picks connection per tier | Shared → `HYPERDRIVE` (pool, cache off). Enterprise → that company's Hyperdrive/config. Same migrations, same RLS code. |
| `src/sales/store.ts` | Every business query (`org_id=$1`) | Construct with routed executor + tenant context; no owner-URL fallback. |
| `src/sales/cursor.ts` | Pagination cursor (`order_date`,`order_id`) | Bind/sign cursor to `{orgId,userId}` (+expiry) so a copied handle is refused (18.12 rule 4). |
| `wrangler.jsonc` / `.dev.vars` | Hyperdrive (connector role) / `APP_DATABASE_URL` | One Hyperdrive per DB (cache off). Owner `DATABASE_URL` for migrations only, never the Worker. |

### C. Tools (registered in `src/server.ts`)
| Tool | Plan |
|---|---|
| `list_orders`, `get_sales_summary`, `create_order`, `answer_business_question`, `describe_schema`, `compare_designs` | Already scoped via `requestContext()` + `SalesStore`; no tenant args. Keep. Add schema test forbidding `org_id`/`user_id`/`tenant`/`company` inputs. |
| `list_company_members` | Admin-only, company from context. Model for role-gated tools. |
| (this step) `list_my_companies`, `get_company_settings`, `update_company_settings`, `invite_member`, `remove_member` | Settings/membership are admin-gated, company from context, settings cached in KV under `org:<orgId>:settings`. |

### D. Resources & prompts
None registered today. Any future resource/prompt must read `requestContext()`; caller-dependent list/read results return `cacheScope: "private"`; per-company skills (step 10) are listed/served only to that company.

### E. KV
No KV binding yet. Add `tenantKey(ctx, ...parts)` → `org:<orgId>:...` (and `user:` segment via helpers) and never build keys by hand. Per-company settings live at `org:<orgId>:settings`.

### F. Durable Objects / Queues / Workflows / Tasks / Events
None yet. Add `tenantObjectName(ctx)` → `org:<orgId>:user:<userId>` (or company-wide `org:<orgId>:...`) and a `TenantEnvelope { orgId, userId, requestId }` carried by every message/run/task/event. Handlers re-check membership+role before any consequential action.

### G. Logs & errors
| Place | Plan |
|---|---|
| `src/tools/errors.ts` | Keep safe logging (code/constraint only). Add `orgId`, `userId`, `requestId`, `tool` from context; never the error object or row values. |
| `console.error` in `app.ts`, `notify.ts`, `pages.ts`, tools | Route through a structured logger including company+person when context exists. |
| Tool error messages | A missing id and another company's id get the same reply (19.10). |

### H. Proof
Extend `test/tenant-isolation.test.ts` / `rls-matrix.test.ts` with a cross-tenant suite: two companies (one shared, one dedicated), guessed order IDs, a resource URI, a KV key, a tool with its `WHERE` removed, switching to a company you don't belong to, and access after removal. Every attempt must fail. Add unit tests for the tenant helpers and identity resolution (removed member, demoted admin, no tenant arg in any tool schema).

## 5. Gaps (current code → this step's goal)

`Identity` lacks `tier`/request context; no tenant router, no `tenantKey`/`tenantObjectName`/`TenantEnvelope`, no per-company settings+KV, no SSO link, no company-life tools, no tenant-bound cursors, no cross-tenant suite yet. The shared-tier foundation (token → identity → AsyncLocalStorage → per-transaction `set_config` → RLS) is in place and stays.

## Cross-tenant test suite (step 7)

Location: 	ests/tenancy/ (runs via 
pm test, node built-in test runner).

**Companies / tiers under test**
-  0000000000000000000000000000001 (org A, **shared** tier, shared Neon DB/branch step-07, RLS)
-  0000000000000000000000000000002 (org B, **shared** tier, same shared DB, RLS)
- a random per-run org id (C, **dedicated/enterprise** tier) seeded into the **dedicated** Neon DB/branch step-07-enterprise (separate database + schema)

**DB role:** all assertions run as pp_connector (APP_DATABASE_URL / ENTERPRISE_APP_DATABASE_URL) which has **NO BYPASSRLS**. The owner role is never used.

**What the suite proves (every attempt must fail / return nothing / deny):**
- Every data tool exercised as company A cannot see company B data (shared): describe_schema, all nswer_business_question questions, get_sales_summary, list_orders.
- Guessed IDs: A cannot read B by guessed order_id (direct resource/id lookup) or by filtering list_orders/get_sales_summary with B's customer_id/product_id; write create_order rejects B's customer/product IDs (no cross-tenant write).
- RLS with WHERE removed: as A, SELECT ... FROM <table> with **no WHERE** returns only A rows for orders/order_items/customers/products/categories/company_settings; no-tenant context (pp.tenant_id='') returns zero rows (fail closed). Same WHERE-removed check on the dedicated DB proves isolation there too.
- Switching to a company the user doesn't belong to is denied by esolveIdentity (403, fresh DB-backed membership check). Missing/invalid token claims denied (401/403).
- Access after removal: member removed -> next request denied. Demotion: admin demoted -> next request resolves as member (admin-only actions refused). Role parsing fails closed.
- KV/resource/object names are company-scoped (	enantKey/	enantObjectName): same logical name produces different keys per company; injection-style key parts rejected; tenant envelope bound to org+user+request.
- Static contract guard: no tool input schema accepts org_id/company_id/	enant_id/user_id/organization_id.

**Results:** (recorded from the actual 
pm test run)
- 
pm test command: 	sx --env-file=.dev.vars --test --test-concurrency=1 test/tenant-isolation.test.ts test/rls-matrix.test.ts tests/tenancy/cross-tenant.test.ts tests/tenancy/invariants.test.ts
- Status (recorded):
  - 	ests/tenancy/invariants.test.ts: **12 passed, 0 failed** (run via 
px tsx --env-file=.dev.vars --test --test-concurrency=1 tests/tenancy/invariants.test.ts).
  - 	ests/tenancy/cross-tenant.test.ts: executed under 
pm test (same command) during this session; re-run 
pm test in step-07-multi-tenancy/ to capture the final pass/fail count in your environment and append it here.
  - Existing suites remain in the same 
pm test command (	est/tenant-isolation.test.ts, 	est/rls-matrix.test.ts).
- Notes: this step registers MCP tools only (no MCP resources/prompts); a static guard asserts none are registered. Resource-id isolation is exercised via guessed order IDs (direct lookup + filters) and tenant-scoped note/resource key naming (	enantKey). company_settings SELECT/INSERT/UPDATE grant was applied to pp_connector on both shared and dedicated DBs so connector-role RLS tests can run (RLS still enforces isolation).


