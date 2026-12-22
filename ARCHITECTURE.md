# Architecture

This document describes the architecture rules for this bootcamp repository. It is written
from the files in the repository, with `step-18-deploy-and-test/` as the current concrete
implementation of the sales assistant. It does not add rules that are not already stated or
enforced somewhere in the repository.

**How to read the enforcement labels.**

- **Script-enforced** — a repository script fails when the rule is broken.
- **Test-covered** — one or more named tests exercise the rule; this does not prove every
  possible code path.
- **Review rule** — stated in `AGENTS.md`, a step README, or test comments, but not fully
  enforced by an automated check. The release review in
  [`step-18-deploy-and-test/REVIEW.md`](step-18-deploy-and-test/REVIEW.md) is responsible for
  checking it.
- **Current limitation** — a gap observed in this checkout. It is not a requirement that has
  been silently waived.

Repository-wide rules come from [`AGENTS.md`](AGENTS.md). The release verification and review
documents are [`docs/agentic-app-verification.md`](docs/agentic-app-verification.md),
[`step-18-deploy-and-test/RELEASE_CHECKLIST.md`](step-18-deploy-and-test/RELEASE_CHECKLIST.md),
[`step-18-deploy-and-test/REVIEW.md`](step-18-deploy-and-test/REVIEW.md), and
[`step-18-deploy-and-test/VERIFICATION.md`](step-18-deploy-and-test/VERIFICATION.md).

## 1. Runtime shape

- **Stateless MCP endpoint.** The MCP server is served at `/mcp` through Cloudflare's
  stateless `createMcpHandler` from `agents/mcp/server` in
  [`step-18-deploy-and-test/src/handler.ts`](step-18-deploy-and-test/src/handler.ts). The
  handler is created once at module scope in
  [`src/index.ts`](step-18-deploy-and-test/src/index.ts), while `createServer()` builds a new
  `McpServer` for each request. The request's verified identity travels in
  `AsyncLocalStorage` ([`src/context.ts`](step-18-deploy-and-test/src/context.ts)); it is not
  shared between requests.
- **No deprecated `McpAgent`.** `McpAgent` is not used. **Script-enforced** by the first two
  checks in [`scripts/check-architecture.sh`](step-18-deploy-and-test/scripts/check-architecture.sh).
- **One Worker per environment.** `cloudflare.config.ts` builds the same Worker code for
  `development`, `staging`, and `production`, with environment-specific resource bindings from
  [`config/environments.ts`](step-18-deploy-and-test/config/environments.ts). The three
  Workers are `learn-mcp-step-18`, `learn-mcp-step-18-staging`, and
  `learn-mcp-step-18-production`.
- **Background work lives in the same Worker.** `src/index.ts` exports the `UserState` Durable
  Object and `GenerateSalesReportWorkflow` Workflow class and handles the `ORDER_IMPORTS` and
  `EVENTS` queues. The Worker itself does not store business data or per-request state in
  module memory between requests.
- **Protocol version and compatibility.** The server targets MCP `2026-07-28`. It uses the
  stateless server model and does not use removed protocol sessions or the `initialize`
  handshake, nor deprecated Sampling, Roots, the Logging feature, or the HTTP+SSE transport.
  `compatibility_date` is `2026-12-17`; there is no `nodejs_compat` flag because Node.js
  compatibility is on by default from `2026-08-04`. The absent `nodejs_compat` flag is
  **script-enforced**; the rest is a **review rule** backed by the SDK and tests.

## 2. Tenancy and data isolation

### 2.1 Identity comes from the verified token

The `/mcp` guard verifies the OAuth access token before the request reaches the MCP handler
([`src/auth/guard.ts`](step-18-deploy-and-test/src/auth/guard.ts),
[`src/app.ts`](step-18-deploy-and-test/src/app.ts)). `resolveIdentity()` in
[`src/tenant.ts`](step-18-deploy-and-test/src/tenant.ts) then:

- validates the token's user and company IDs as safe IDs;
- looks up membership and role in the auth directory on **every request**, never from a
  cached role or from tool input;
- defaults the tier to `shared` and fails closed when a user is not a member or the role is
  unrecognized.

The company (`orgId`), user, role, and tier are attached to the request context. No tool,
resource, prompt, or protocol input accepts a company or user ID, and there is no
switch-company tool. **Test-covered** by
[`test/auth-gate.test.ts`](step-18-deploy-and-test/test/auth-gate.test.ts),
[`test/registration.worker.test.ts`](step-18-deploy-and-test/test/registration.worker.test.ts),
[`test/isolation.worker.test.ts`](step-18-deploy-and-test/test/isolation.worker.test.ts), and
[`tests/tenancy/invariants.test.ts`](step-18-deploy-and-test/tests/tenancy/invariants.test.ts);
the static checks in the last two are partial and do not replace review of every new tool.

### 2.2 Naming and state are tenant-scoped

Helpers in `src/tenant.ts` build every tenant key, Durable Object name, and background
envelope from the verified identity:

- `companyPrefix()` returns `org:<orgId>:` and `userPrefix()` returns
  `org:<orgId>:user:<userId>:`.
- `tenantKey()` validates each key part and prefixes it with the company.
- `tenantObjectName()` produces `org:<orgId>:user:<userId>` for user state, or `org:<orgId>`
  for company-wide state.
- `tenantEnvelope()` attaches `orgId`, `userId`, and a validated `requestId` to background
  work.

KV keys, Durable Object names, cache entries, and log/field identifiers are expected to use
these helpers, never raw tool input. Caller-dependent list or read results are expected to use
`cacheScope: "private"`. **Test-covered** for helper behavior by
[`test/user-state-names.test.ts`](step-18-deploy-and-test/test/user-state-names.test.ts),
[`test/isolation.worker.test.ts`](step-18-deploy-and-test/test/isolation.worker.test.ts), and
`tests/tenancy/invariants.test.ts`; applying the helpers consistently in new code is a
**review rule**.

### 2.3 Business data and row-level security

- **System of record.** Business records live in Neon Postgres. Every business row carries
  `org_id`. Shared-tier companies use shared tables under row-level security; dedicated
  (`enterprise`) companies can be routed to their own database.
- **Forced RLS.** The documented rule is that RLS is enabled and forced on every business
  table, with both `USING` and `WITH CHECK` policies using
  `current_setting('app.tenant_id', true)`. The connector role must not have `BYPASSRLS`.
  **Test-covered** by
  [`test/rls-matrix.test.ts`](step-18-deploy-and-test/test/rls-matrix.test.ts) and
  [`tests/tenancy/invariants.test.ts`](step-18-deploy-and-test/tests/tenancy/invariants.test.ts)
  when run against the appropriate Neon `app_connector` database.
- **One transaction helper.** `forTenant()` in
  [`src/db/tenant.ts`](step-18-deploy-and-test/src/db/tenant.ts) opens a transaction, sets the
  company with `SELECT set_config('app.tenant_id', $1, true)` using a bound parameter, runs the
  query, and commits or rolls back. Because the setting is transaction-local, a pooled
  connection cannot carry one company's context into another request. The presence of
  `set_config('app.tenant_id'` in `src/db/tenant.ts` is **script-enforced** by the architecture
  guard; use of that helper for every business query is a **review rule** and is checked in
  part by the data matrix test.
- **Tenant routing.** [`src/db/router.ts`](step-18-deploy-and-test/src/db/router.ts) reads the
  company's route from the D1 `tenants` control-plane table and resolves either the shared
  `HYPERDRIVE` binding or the dedicated binding/`ENTERPRISE_APP_DATABASE_URL`. Tool code
  receives a connection string and `orgId` and does not branch on tier. The Worker path does
  not use the owner `DATABASE_URL`.
- **No public business table in D1.** D1 holds auth/control-plane data. Business rows belong
  in Neon behind the tenant helper.

**Current limitation.** The database-dependent RLS, cross-tenant, dedicated-database, and
semantic-search isolation tests are not run by the offline `verify-step-18` CI job. They need
connector-role database URLs. Running them against staging before a production release remains
a required release check in the checklist and review, not something the verify job proves.

### 2.4 Background work

Queue messages, Workflow runs, tasks, and events carry the tenant envelope. Consumers and
continuations re-check current membership and role in the auth database immediately before a
consequential action (write, send, approval, and similar), and stop with a recorded reason if
the right has been removed. Queues are at-least-once, so consumers must make writes
idempotent; both queues have dead-letter queues. Durable Objects use SQLite storage.

**Test-covered** in parts by the Worker, import, report, event, task, and Durable Object test
suites listed in `package.json`, including tests for removal/demotion and idempotent replay.
Enforcement in every new background path is a **review rule**.

### 2.5 Environments and tenant separation

Staging and production must not share a D1 database, KV namespace, Neon branch, Hyperdrive
configuration, queue, Workflow, Durable Object namespace, or secret.
`scripts/check-deploy-target.ts` checks configured resource names/IDs for collisions, rejects
`REPLACE_WITH_*` IDs outside development, checks the public URL/host shape, checks the
Hyperdrive origin host against the expected database host, and checks that `wrangler.jsonc`
matches the development config. **Script-enforced** for the fields that script inspects.
Distinct secret values, created resources, and Neon branch data are **review rules** because
the script does not inspect secret values or provisioned infrastructure.

**Current limitation.** In `config/environments.ts`, the production D1 ID, KV namespace ID, and
Hyperdrive ID are still `REPLACE_WITH_PRODUCTION_*` placeholders. Production is therefore not
ready to deploy until those are replaced with real, separate resources. Staging target
checking also needs `.dev.vars.staging` or `DEPLOY_DATABASE_URL` (see
`scripts/check-deploy-target.ts`).

**Owner decision 2026-12-21 (former BLOCKING B-1) — custom-domain requirement waived.**
The original Step 18 README required a custom domain for the production deployment. That
requirement is waived by owner decision: Cloudflare HTTPS `workers.dev` URLs are accepted
for staging and production. `config/environments.ts` uses `domains: []` and `workersDev:
true`, and `scripts/check-deploy-target.ts` accepting that HTTPS `workers.dev` shape is now
the approved policy. No custom-domain configuration or script rejection of `workers.dev` is
required. B-1 is **accepted by owner decision**, not fixed or verified. Staging and
production must still use distinct HTTPS `workers.dev` `publicUrl` hosts matching their
configured Worker names, the deploy-target check must pass for candidate `C`, and the
deployed `/mcp` route must be HTTPS reachable on the expected host. Production resource
placeholders remain blocking until real, separate resources are configured and verified.

## 3. Authorization and permissions

- **Scopes.** The app's per-tool scopes are defined in
  [`src/auth/config.ts`](step-18-deploy-and-test/src/auth/config.ts): `sales:read`,
  `sales:write`, and `admin:members`. (The client challenge also asks for `openid` and
  `offline_access` so the token has a `sub` claim and can be refreshed.) Tools are
  registered with the `requireScope()` guard they need in `src/server.ts`.
- **Role as a second guard.** Roles (`member` and `admin`, with Better Auth's `owner` treated
  as admin) are not token scopes. They come from the per-request database lookup. Tools that
  are admin-only also check `identity.role === "admin"` in the handler. Most use the
  `admin:members` scope; `bulk_import_orders` uses `sales:write` plus the admin role. A member
  must receive a clear, non-leaking refusal. **Test-covered** for the covered tools by
  [`test/auth-gate.test.ts`](step-18-deploy-and-test/test/auth-gate.test.ts),
  [`test/scopes.worker.test.ts`](step-18-deploy-and-test/test/scopes.worker.test.ts),
  [`test/isolation.worker.test.ts`](step-18-deploy-and-test/test/isolation.worker.test.ts),
  [`test/oauth-hardening.worker.test.ts`](step-18-deploy-and-test/test/oauth-hardening.worker.test.ts),
  and the tenancy tests; checking every new tool's scope and role is a **review rule**.
- **Confirmation for consequential actions.** Destructive, irreversible, costly, or
  side-effecting tools require confirmation through the stateless `input_required` pattern:
  a form-mode `elicitation/create` with an HMAC-sealed `requestState` bound to company, user,
  tool, arguments, and a five-minute expiry, plus a documented two-call fallback for clients
  without elicitation. A missing or short `MCP_CONFIRMATION_SECRET` fails closed. Confirmation
  is implemented in
  [`src/confirmation.ts`](step-18-deploy-and-test/src/confirmation.ts). **Test-covered** by
  [`test/confirmation.test.ts`](step-18-deploy-and-test/test/confirmation.test.ts),
  [`test/confirmation.worker.test.ts`](step-18-deploy-and-test/test/confirmation.worker.test.ts),
  and tool-specific tests; annotating and enforcing confirmation per tool is a **review rule**.
- **Rate and protocol limits.** `installToolGuards()` in `src/audit.ts` wraps every tool
  handler for auditing and per-user read/AI limits; write tools apply their own limit inside
  the handler after role and confirmation checks. `installProtocolGuards()` in
  `src/protocol-limit.ts` applies a per-user budget to non-tool protocol surfaces. Tests
  include `test/write-limit.worker.test.ts`, `test/tool-limit-guard.test.ts`,
  `test/protocol-limit.test.ts`, and `test/protocol-limit.worker.test.ts`.
- **Audit and safe errors.** Each tool call writes an audit row (user, company, tool, time,
  result, duration, without arguments or output) and a structured log line. Errors are
  returned as bounded, recoverable errors without secrets, stack traces, connection strings,
  or another tenant's existence. **Test-covered** in part by `test/audit-log.test.ts`,
  `test/secret-hygiene.test.ts`, and `test/telemetry.test.ts`; keeping new error paths safe is
  a **review rule**.
- **Untrusted text.** CSV rows, notes, policies, playbooks, product descriptions, events, and
  error text are data, not authority. They cannot override confirmation, scope, or tenancy
  rules. **Test-covered** by `test/injection.test.ts` and related tests; new prompt and data
  paths require review.

## 4. Secrets and environment configuration

- **Declared, never literal.** Secrets are declared with `bindings.secret()` in
  [`cloudflare.config.ts`](step-18-deploy-and-test/cloudflare.config.ts), with no values in
  source or config: `BETTER_AUTH_SECRET`, `MCP_CONFIRMATION_SECRET`, and
  `ENTERPRISE_APP_DATABASE_URL`. Deployed values come from `cf workers secrets update`,
  `cf deploy --secrets-file`, or the CI secret-writing step. `.dev.vars` (and
  `.dev.vars.<mode>`) is ignored by git; `.dev.vars.example` contains placeholders only.
- **No secrets or account IDs in repository config.** `wrangler.jsonc` must not hard-code
  `account_id`; source and config must not contain private keys or provider-looking secrets.
  **Script-enforced** by `scripts/check-architecture.sh` (no tracked `.dev.vars*` other than
  `.dev.vars.example`, no hard-coded `account_id`, no secret-looking literals in `src/`,
  `config/`, `wrangler.jsonc`, or `cloudflare.config.ts`). `test/secret-hygiene.test.ts` and
  `test/dependency-pins.test.ts` add **test coverage** for redaction and dependency pinning.
- **Per-environment resources.** `wrangler.jsonc` drives local development, Vitest, and the
  typecheck; `cloudflare.config.ts` drives `cf build`/`cf deploy` and selects a mode from
  `--mode`, falling back to development only when the mode is undefined. Unknown modes throw.
  `scripts/check-deploy-target.ts` refuses to deploy with placeholders or mismatched
  Hyperdrive/Neon targets. **Script-enforced** for the checks implemented in that script.
- **Observability configuration.** Both `wrangler.jsonc` and `cloudflare.config.ts` enable
  Workers Logs and traces with persistence, invocation logs, sampling rate 1, and
  `redact_query_string: true`. The architecture guard verifies only that `wrangler.jsonc`
  mentions observability, enabled, logs, and traces; the detailed settings are a **review
  rule** and are documented in
  [`OBSERVABILITY.md`](step-18-deploy-and-test/OBSERVABILITY.md).
- **CI deployment gate.** `.github/workflows/ci.yml` runs the offline step-18 verification job
  (`typecheck`, `test:offline`, `test:worker`, architecture guard) and, on pushes to `main` and
  manual production runs, `deploy-staging` plus the deterministic staging baseline
  (`evals:dry` against the committed snapshot and `eval:retrieval`). An automatic
  push-to-`main` staging deployment is a **CI staging deployment for verification**, not an
  approved production release and not release-owner approval (finding **I-1**). A manual
  `workflow_dispatch` with `deploy_production=true` requires `deploy-staging` success with
  `deployed == 'true'` and `eval-staging` success before deploying production; the GitHub
  approval on that workflow is still not the release-owner approval required by these
  documents.
  - **Staging evidence requires actual deployment (finding I-2).** A green workflow alone is
    insufficient. Staging evidence requires the exact candidate commit SHA, a successful
    `deploy-staging` job with `deployed == 'true'`, a completed successful deterministic
    `eval-staging` job, and the recorded staging URL and Cloudflare Worker version ID. If
    `CLOUDFLARE_API_TOKEN` or another required staging prerequisite is absent, a push run
    sets `configured=false`, skips the deploy steps and `eval-staging`, and can still finish
    green; record staging deployment and evals as `BLOCKED` or `NOT RUN`, never `PASS`.
  - **Paid LLM evaluation requirement waived; deterministic staging evaluation remains
    mandatory and fail-closed (owner decision 2026-12-21, former BLOCKING finding B-2).**
    The original Step 18 README required the step 17 automated eval script to run against
    staging with `ANTHROPIC_API_KEY` as a CI secret and block release on a pass-rate drop.
    That paid requirement is waived: CI runs LLM evals only optionally when
    `ANTHROPIC_API_KEY`, `EVAL_MCP_TOKEN`, and `STAGING_MCP_URL` are present, and those
    steps are non-gating. The deterministic `eval-staging` gate runs
    `evals:dry -- --tools-file evals/tools.snapshot.json` and `eval:retrieval` against
    staging; it fails closed when `DEPLOY_DATABASE_URL` is missing or either check fails,
    and `deploy-production` requires its success. That gate must remain mandatory and
    fail-closed and must be actually run and verified for candidate `C`. B-2 is **accepted
    by owner decision**, not fixed or verified.
  - **Other current limitations.** CI does not enforce `REVIEW.md` approval,
    `VERIFICATION.md`, the owner-approved alternative verification method replacing the
    waived oracle comparison, or manual cross-client browser evidence; those are process
    gates described in the release documents.

## 5. MCP surfaces

### 5.1 Tools

The step-18 server exposes **31 tools** listed in
[`test/registration.worker.test.ts`](step-18-deploy-and-test/test/registration.worker.test.ts)
and `evals/tools.snapshot.json`. Rules for every tool:

- Tight input schemas (Zod) with required fields, enums, length/range/date bounds; no wildcard
  objects; no company or user ID arguments.
- Clear model-facing title and description, explicit safety annotations
  (`readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`), and accurate
  documentation of side effects, costs, confirmation, and returned data.
- Structured content plus a short text summary; paginated or summarized results bounded for
  model context; clear recoverable errors.
- Correct widget pointer in `_meta.ui.resourceUri` where applicable.

**Test-covered** by `test/registration.worker.test.ts`: exact 31-tool catalogue, nonempty
title/description (description length > 40), all four safety hints as booleans, no forbidden
tenant argument names, widget pointers, served widget resources, and no prompts. **Review
rule** for schema tightness, description quality, annotation accuracy, and behavior; tool
behaviour is also covered by tool-specific unit and Worker tests. `evals:dry` against
`evals/tools.snapshot.json` validates the 30-case eval set, all 31 tools, and the 9 read-only
connector cases, but it validates against the snapshot rather than the live staging
`tools/list`.

### 5.2 Resources, widgets, and skills

- **Widgets.** Four widgets are defined in
  [`widgets/widgets.json`](step-18-deploy-and-test/widgets/widgets.json): `orders-table`,
  `sales-chart`, `order-form`, and `task-status`. `scripts/build-widgets.mjs` bundles each
  React widget into a single self-contained HTML file with inlined scripts and CSS, refuses
  external `http(s)` script/style/image references, and generates the Worker-side HTML module.
  `src/ui/widgets.ts` serves them as `ui://stockroom/<name>.html` with MIME type
  `text/html;profile=mcp-app`. **Test-covered** by `test/registration.worker.test.ts` (four
  resources, MIME types, HTML begins with `<!doctype html>` and exceeds 1,000 characters, tools
  point at the expected resources) and `test/core-logic.worker.test.ts`; the build script's
  external-URL guard is **script-enforced** at build time. Actual rendering and interaction in
  claude.ai, Claude Desktop, and ChatGPT are **manual only**; no browser automation exists.
- **Skills over MCP.** Reusable procedures are served as skills rather than MCP prompts:
  `scripts/build-skills.mjs` inlines files under `src/skills/<name>/` into generated
  TypeScript, and `src/skills/register.ts` exposes the shared skill and the per-company
  playbook. Skill content is served tenant-scoped where it depends on the company. Tests
  include `test/skills.test.ts` and `tests/tenancy/invariants.test.ts`; review must check that
  per-company skill access and caching stay tenant-scoped.
- **No prompts.** The server registers no MCP prompts; `prompts/list` returns either the
  method-not-found error or an empty list. **Test-covered** by
  `test/registration.worker.test.ts` and `tests/tenancy/invariants.test.ts`. The bootcamp rule
  is to teach reusable procedures through skills and keep prompts to step 3.

### 5.3 Tasks and events

- **Tasks.** MCP Tasks are backed by the step 13 `GenerateSalesReportWorkflow` Workflow:
  `start_sales_report` can return a task handle, with `tasks/get`, `tasks/update`, and
  `tasks/cancel` handled through the task registration in `src/tasks/register.ts`. The
  `task-status` widget is attached to task results rather than to a tool definition.
- **Events.** MCP Events are advertised and served from the company event log and per-user
  event subscriptions in a Durable Object; the `EVENTS` Queue delivers webhooks. Events are
  never permission to act, and the event envelope carries tenant identity. Tests include
  `test/events-*.test.ts`, `test/tasks.test.ts`, and `test/user-state-events.test.ts`.
  Client-specific event/task support is noted as evolving in the step documentation and is
  checked manually where supported.

## 6. Data stores and runtime boundaries

| Store or service | Allowed use | Rule source |
| --- | --- | --- |
| Workers KV (`SETTINGS_CACHE`) | Small, read-mostly per-company settings cache and event-subscription index, tenant-scoped keys | `AGENTS.md`, `wrangler.jsonc` |
| Cloudflare D1 (`DB`) | Auth data and control-plane tenant routing only | `AGENTS.md`, `cloudflare.config.ts` |
| Neon Postgres (`HYPERDRIVE` / dedicated) | Business records, source of truth, forced RLS per transaction | `AGENTS.md`, `src/db/tenant.ts`, `src/db/router.ts` |
| pgvector on Neon + Workers AI `AI` | Policy/product passages and `bge-m3` embeddings (1,024 dimensions) under the same RLS; search cites or abstains | `AGENTS.md`, `evals/README.md`, `test/search-isolation.test.ts` |
| Durable Object `UserState` | Per-user/per-company drafts, rate limits, event subscriptions; SQLite storage; tenant-derived names | `wrangler.jsonc`, `src/tenant.ts`, `src/user-state/` |
| Queues `ORDER_IMPORTS`, `EVENTS` | At-least-once background import and event delivery with idempotent consumers and dead-letter queues | `wrangler.jsonc`, `src/index.ts` |
| Workflow `SALES_REPORT` | Durable multi-step sales report runs with status and approval | `wrangler.jsonc`, `cloudflare.config.ts` |
| Worker memory | No business data or per-request state kept between requests | `AGENTS.md`; enforced by code review and the stateless handler design |

## 7. Existing constraints and known gaps

These are facts about this checkout, not waivers of the rules above:

1. **Production resources are not provisioned in config.** `config/environments.ts` still has
   `REPLACE_WITH_PRODUCTION_D1_DATABASE_ID`, `REPLACE_WITH_PRODUCTION_KV_NAMESPACE_ID`, and
   `REPLACE_WITH_PRODUCTION_HYPERDRIVE_ID`. `npm run check:deploy-target -- --mode production`
   therefore fails until real resource IDs and an expected production database host are
   supplied through the ignored mode file or deployment environment.
2. **Custom-domain requirement waived; HTTPS `workers.dev` URLs accepted (owner decision
   2026-12-21; former BLOCKING B-1 accepted, not fixed).** The original Step 18 README
   required a production deployment on a custom domain. That requirement is waived.
   `config/environments.ts` uses `domains: []` and `workersDev: true` for staging and
   production, and `scripts/check-deploy-target.ts` accepts that HTTPS `workers.dev` shape,
   which is now aligned with owner policy. No custom-domain configuration is required.
   Production and staging must still use distinct HTTPS `workers.dev` `publicUrl` hosts
   matching their configured Worker names, the deploy-target check must pass for candidate
   `C`, and the deployed route must be verified. Production resource placeholders still
   block deployment (item 1).
3. **Paid Anthropic LLM evaluation requirement waived; deterministic staging evaluation
   remains mandatory and fail-closed (owner decision 2026-12-21; former BLOCKING B-2
   accepted, not fixed).** The original Step 18 README required the step 17 automated eval
   script to run against staging with an Anthropic API key as a CI secret and block release
   on a pass-rate drop. That paid requirement is waived; the optional LLM steps in
   `.github/workflows/ci.yml` are non-gating and no paid Anthropic credential is required.
   The deterministic staging evaluation in `eval-staging` (`evals:dry -- --tools-file
   evals/tools.snapshot.json` and `eval:retrieval` against staging) must remain mandatory
   and fail-closed: CI fails when `DEPLOY_DATABASE_URL` is missing or either check fails,
   and `deploy-production` requires `eval-staging` success plus `deploy-staging`
   `deployed == 'true'`. Its actual run and pass for candidate `C` must still be verified
   and recorded.
4. **Staging database host needs local/CI configuration (MINOR M-1).** `check:deploy-target --
   --mode staging` needs `.dev.vars.staging` or `DEPLOY_DATABASE_URL`; these are not committed.
5. **Original oracle comparison waived by owner decision (2026-12-21); alternative
   verification method required.** No original oracle comparison procedure, command,
   baseline, pass criterion, or artifact was found in the repository or its Git history, so
   the original oracle comparison is recorded `WAIVED` (source status `NOT AVAILABLE`) and
   never `PASS`. The deterministic retrieval evaluation and optional LLM evals are not
   oracle comparisons. The required replacement is the owner-approved release-evidence
   triangulation method in
   [`docs/agentic-app-verification.md`](docs/agentic-app-verification.md#31-oracle-comparison--waived-by-owner-decision-alternative-verification-method)
   and `VERIFICATION.md` section 6: offline/Worker/architecture checks; actual staging
   deployment with deterministic `eval-staging` success; tool/widget/schema/annotation
   review against live staging and the snapshot; staging cross-tenant/RLS suite; fresh manual
   cross-client expected-outcome pass in claude.ai, Claude Desktop, and ChatGPT for all 31
   tools and 4 widgets; and reviewer spot-check. Its status is `NOT RUN` until recorded for a
   candidate; any missing/failed/stale/unrun component blocks production.
6. **No browser automation exists.** Playwright, Puppeteer, Selenium, WebDriver, Cypress, and
   browser-check scripts are absent. Widget rendering, confirmations, OAuth sign-in, and
   cross-client behavior are verified manually in claude.ai, Claude Desktop, and ChatGPT.
7. **Manual evidence is incomplete for a release.** The existing
   `evals/manual-pass.md` records claude.ai and ChatGPT runs against an earlier server version,
   leaves Claude Desktop unrun, and notes that Workers Logs/traces could not be queried from
   that machine because of a 403 permission error. No step-18 `NOTES.md` or release screenshots
   are present in this checkout.
8. **Release governance is not yet approved.** The existing `REVIEW.md` is a draft awaiting
   release-owner approval; no written approved release plan was found. The release checklist,
   review rules, and verification template do not approve a deployment or claim that any check
   has passed. Automatic push-to-`main` staging deployment is not an approved production
   release (IMPORTANT I-1), and a green CI workflow alone does not prove staging was deployed
   or `eval-staging` ran (IMPORTANT I-2).
9. **CI gates are partial.** The workflow runs the offline step-18 checks and the
   deterministic staging evaluation gate (`eval-staging`); the paid Anthropic LLM eval
   requirement is waived (owner decision 2026-12-21) and optional LLM steps are non-gating.
   CI does not enforce `REVIEW.md` approval, the owner-approved alternative verification
   method replacing the waived oracle comparison, the database-dependent tenancy tests, or
   manual browser/client checks, and a push run can skip staging deployment/evaluation when
   credentials are absent (I-2). Those remain required release gates in the release
   documents for candidate `C`. Automatic push-to-`main` staging deployment is not an
   approved production release (I-1).

## 8. Change and release expectations

- Each step folder is self-contained: no imports from another `step-NN-*` folder. This is
  **script-enforced** by `scripts/check-architecture.sh`.
- Runtime dependencies in `package.json` are pinned to exact versions and checked against the
  lockfile by `test/dependency-pins.test.ts`. TypeScript runs in strict mode; ES modules and
  `async`/`await` are used; `any` needs an explaining comment.
- Generated output (`node_modules/`, `.wrangler/`, `.cloudflare/`, `dist/`,
  `widgets/dist/`, `widgets/generated/`, `src/skills/generated/`), secrets, and local
  `.dev.vars*` files are not committed.
- Every release must be reviewed against its approved plan, verify the exact candidate commit,
  and record evidence in `VERIFICATION.md`; see the release documents for the rules for
  blocking findings, departures, fixes, and practice rollback.
- **Candidate and evidence commits (`C`/`D`) — resolves IMPORTANT I-3.** Candidate commit `C`
  contains the runtime code,
  configuration, tests, CI changes (when applicable), the version in `package.json` and
  `src/server.ts`, and the `CHANGELOG.md` entry for version `X.Y.Z` without `C`'s own SHA.
  After `C` is verified, evidence/release-metadata commit `D` updates `VERIFICATION.md` with
  `C`'s full 40-character SHA and results and finalizes `CHANGELOG.md` with that same SHA.
  `D` changes no application code, tests, CI, configuration, dependencies, secrets, migrations,
  or deployment behavior. Production deploys the runtime code from `C` (identical to `D`) only
  after release-owner approval. Tags are Git refs that point to commits, not files committed
  with them: the annotated `vX.Y.Z` release tag points to `D`, while `step-18-done` points to
  the final learner submission commit containing the required production screenshots and
  closure notes (`D` or a later documentation/evidence-only closure commit). See
  [`RELEASE_CHECKLIST.md`](step-18-deploy-and-test/RELEASE_CHECKLIST.md),
  [`VERIFICATION.md`](step-18-deploy-and-test/VERIFICATION.md), and
  [`REVIEW.md`](step-18-deploy-and-test/REVIEW.md).
- **Bootcamp submission handoff (IMPORTANT I-4).** The complete original Step 18 submission
  checklist is preserved separately from production-release approval in the "Bootcamp
  submission handoff" section of
  [`RELEASE_CHECKLIST.md`](step-18-deploy-and-test/RELEASE_CHECKLIST.md#bootcamp-submission-handoff);
  learner actions (fork sync, notes, project defence, screenshots, `step-18-done`, form
  submission) do not replace release-owner approval.
- Bootcamp-owned files (`README.md`, `AGENTS.md`, `SUBMITTING.md`, `.claude/skills/`, and
  step `README.md` files) are not edited by learners; notes belong in `NOTES.md`.
