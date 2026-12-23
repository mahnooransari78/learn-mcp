# Agentic app verification

This document describes the verification checks that actually exist for the Stockroom MCP
server in `step-18-deploy-and-test/`, what each check proves, what it does not prove, and what
evidence a release record must contain. It is written from the scripts, tests, workflows, and
documentation in this repository as of 2026-12-20; the release-owner decisions recorded on
2026-12-21 and the subsequent owner decision waiving A8 are noted where they affect checks and
gates.

It does **not** claim that any check has passed for a release candidate. The release record is
[`step-18-deploy-and-test/VERIFICATION.md`](../step-18-deploy-and-test/VERIFICATION.md), which is
currently a template awaiting a release candidate and fresh evidence.

All commands below run from `step-18-deploy-and-test/` unless stated otherwise.

## 1. Status vocabulary

Use these result values in the release record:

| Result | Meaning |
| --- | --- |
| `PASS` | The check ran for the exact candidate commit and met its stated pass condition; evidence is attached or linked. |
| `FAIL` | The check ran and did not meet its pass condition, or exited non-zero. |
| `NOT RUN` | The check exists and could be run, but was not run for this candidate. |
| `BLOCKED` | The check exists but cannot run because a required prerequisite (credential, environment file, provisioned resource, owner decision, or similar) is missing. Record the missing prerequisite. |
| `NOT AVAILABLE` | No procedure or check exists in this repository for this requirement. It must not be recorded as `PASS`. |
| `WAIVED` | Not a run result: records an explicit written release-owner decision that removed an original requirement. Never substitutes for `PASS` of a required replacement gate; record the decision, rationale, and replacement requirement separately. |

A check is only `PASS` for the commit it was run against. A passing run on an earlier commit,
a local working tree with unstaged edits, or a staging deployment from another commit is not
evidence for a different candidate commit.

## 2. Checks that exist

### 2.1 Summary matrix

| Check | Category | Exact command or source | Pass condition | Evidence required |
| --- | --- | --- | --- | --- |
| Typecheck | Automated, offline | `npm run typecheck` | Exit 0 | Candidate SHA, UTC timestamp, exit code, output summary, CI link if available |
| Offline Node tests | Automated, offline | `npm run test:offline` | Exit 0 | Candidate SHA, timestamp, exit code, test totals/output, CI link |
| Worker tests | Automated, offline | `npm run test:worker` | Exit 0 | Candidate SHA, timestamp, exit code, suite totals/output, CI link |
| Architecture guard | Automated, offline | `bash scripts/check-architecture.sh` | Exit 0; all 9 checks pass | Candidate SHA, timestamp, full check summary or CI log |
| MCP catalogue / schema / description / annotation checks | Automated, offline | `npm run test:worker` (specifically `test/registration.worker.test.ts`) and `npm run evals:dry -- --tools-file evals/tools.snapshot.json` | Tests pass; dry-run reports 30/30 cases, 31/31 tools, 9/9 connector cases read-only | Candidate SHA, timestamp, test and dry-run output, snapshot file hash or diff, reviewer sign-off on live schema/description/annotation review |
| Widget build and server contract | Automated, offline; manual rendering separate | `npm run build:widgets` (also run by `typecheck`, tests, and deploy scripts), `npm run test:worker` | All 4 widgets build with no external URL error; widget resource tests pass | Candidate SHA, timestamp, build output, test output, manual client evidence below |
| Cross-tenant / RLS database tests | Automated, database-dependent | Targeted Node test command with staging database env vars (section 2.9) or `npm test` | Exit 0 against the intended staging branch and connector role | Candidate SHA, branch/host identifier (never secret URL), command, timestamp, test output, pass/fail counts |
| Retrieval evaluation (deterministic baseline) | Automated, database-dependent (staging) | `npm run eval:retrieval` with `APP_DATABASE_URL` pointing at the staging branch `app_connector` role | 10/10 on-topic questions found in top 3 (document and line) and 2/2 off-topic questions abstain | Candidate SHA, timestamp, command, environment/database host identifier, output summary and counts, CI run link if run in CI |
| Deterministic staging evaluation gate (mandatory and fail-closed; owner decision 2026-12-21) | Automated, CI/staging | CI job `eval-staging`: `npm run evals:dry -- --tools-file evals/tools.snapshot.json` and `npm run eval:retrieval` with staging `DEPLOY_DATABASE_URL` | CI `deploy-staging` succeeds with `deployed == 'true'` and `eval-staging` actually runs and succeeds for exact candidate `C`; deterministic checks report 30/30 cases, 31/31 tools, 9/9 connector cases read-only and 10/10 on-topic top-3 (document and line) / 2/2 off-topic abstain; CI fails closed when `DEPLOY_DATABASE_URL` is missing or either check fails; `deploy-production` requires `eval-staging` success. Paid LLM evals are waived and not required. | Candidate SHA, CI run link, `deployed` output, `eval-staging` job success, staging URL/Worker version ID, database host only (never connection string), deterministic output summaries/counts |
| Paid LLM tool-selection evals (original Step 18 requirement waived by owner decision 2026-12-21) | Optional paid external API; non-gating supplementary check | `npm run evals` only if desired | Not required for release; `ANTHROPIC_API_KEY`, `EVAL_MCP_TOKEN`, and `STAGING_MCP_URL` are not required. If run, record factual results separately. The mandatory replacement is the deterministic staging evaluation below; optional LLM evals are not an oracle comparison. | Optional run only: candidate SHA, timestamp, `EVAL_MCP_URL`/staging URL and Worker version, model, case totals, output paths |
| Deploy-target check | Automated, Cloudflare/Neon configuration dependent | `npm run check:deploy-target -- --mode staging` (and `--mode production` when applicable) | Exit 0; no placeholders for non-development modes; distinct resource config; Hyperdrive host matches expected database host; HTTPS `workers.dev` public URL shape accepted under owner decision 2026-12-21. | Candidate SHA, timestamp, mode, output summary including hosts (not connection strings), separate confirmation for resources/secrets the script cannot inspect |
| Production/staging URL policy (custom-domain requirement waived by owner decision 2026-12-21; former B-1) | Configuration / deploy-target script / review | `config/environments.ts`, `scripts/check-deploy-target.ts`, deployed route evidence | Both staging and production use distinct HTTPS `workers.dev` `publicUrl` values matching their configured Worker names; `domains: []` and `workersDev: true` are accepted; no custom domain is required. The deploy-target check passes for candidate `C`, production resources are real and separate (no placeholders), and the deployed `/mcp` route is HTTPS reachable on the expected host. | Candidate SHA, timestamp, mode, `domains`/`publicUrl`/`workersDev` summary (no secrets), deploy-target output, deployed HTTPS route/reachability record |
| Staging deployment and CI baseline | CI / staging | `.github/workflows/ci.yml` jobs `verify-step-18`, `deploy-staging`, `eval-staging` on the candidate SHA | Exact candidate SHA; `deploy-staging` succeeded with output `deployed == 'true'`; deterministic `eval-staging` completed successfully; staging URL and Cloudflare Worker version ID recorded. Paid LLM evals are waived by owner decision 2026-12-21 and are not required. A green workflow alone is insufficient: skipped deploy/eval steps are `BLOCKED` or `NOT RUN`, never `PASS`. | CI run URL, candidate SHA shown by the run, `deployed` output, job results including deterministic `eval-staging`, staging Worker version ID, staging URL |
| Manual browser/client pass | Manual | `evals/manual-test-plan.md`, recorded in `evals/manual-pass.md`, against staging | Required tools/widgets/confirmations/role checks pass in claude.ai, Claude Desktop, and ChatGPT as applicable; also required by the alternative verification method | Date/time UTC, candidate SHA, staging URL and version ID, client names/versions/accounts, per-case results, screenshots or recording references, failure notes |
| Original oracle comparison (waived by owner decision 2026-12-21) | **WAIVED** | No original procedure or baseline exists in this repository (`NOT AVAILABLE`) | Original oracle comparison is waived and must never be marked `PASS`; the owner-approved alternative verification method is required and must pass for `C`. See section 3.1 | Record decision date/rationale and the replacement method's evidence; never record original oracle `PASS` |
| Alternative verification method (owner-approved replacement for waived oracle) | Combination of automated and manual checks | `docs/agentic-app-verification.md` section 3.1; `VERIFICATION.md` section 6 | Release-evidence triangulation: the five remaining evidence components pass with fresh evidence for exact candidate `C` (component 4 is `WAIVED` by owner decision) and zero unexplained discrepancies; reviewer spot-check succeeds. Any missing/failed/stale/`BLOCKED`/unrun remaining component blocks production. | Candidate SHA, timestamps, deterministic check outputs/CI links, staging URL/version ID, tool/widget review evidence, manual tenant-safety evidence and `REVIEW.md` tenant isolation review, per-case manual expected-vs-observed evidence for all three clients, reviewer spot-check record |
| Automated browser verification | **NOT AVAILABLE** | No browser automation exists in this repository | Cannot be marked `PASS`; see section 3 | Record `NOT AVAILABLE`; use manual browser/client evidence |

### 2.2 Typecheck

Command:

```bash
npm run typecheck
```

`package.json` defines this as:

1. `npm run build:widgets`
2. `npm run build:skills`
3. `wrangler types`
4. `tsc`
5. `tsc -p test/tsconfig.json`
6. `tsc -p widgets/tsconfig.json`

Pass condition: exit 0. Evidence required: the full candidate SHA, UTC timestamp, command,
exit code, and output summary or CI job link. Note that `wrangler types` writes the ignored
`worker-configuration.d.ts`, and widget/skill builds write ignored generated output; neither
is a reason to commit generated files. A `PASS` here proves type correctness for the checked
TypeScript projects and that widget/skill generation succeeded; it does not prove runtime
behavior or type correctness of SQL/RLS policies.

### 2.3 Offline Node tests

Command:

```bash
npm run test:offline
```

This uses `tsx --import ./test/dns-retry.ts --test --test-concurrency=1` with the offline
Node test file list in `package.json`. It builds widgets and skills first and has no database
or paid API requirement. Evidence required: candidate SHA, UTC timestamp, exit code, and test
counts/output or CI link.

It covers the files named in the script, including report summary/parameter/error logic,
confirmation, secret hygiene, telemetry, safe URL/SSO URL handling, dependency pins, event
catalog/follow-up/threshold/webhook/availability and subscription-state logic, CSV parsing
and import-error logic, Durable Object naming/draft/rate-limit logic, protocol limits, the
security risk register, and tool limit guards. It does not cover the database-dependent
tenancy tests or the other suites that run only in `npm test` and `test:worker` (for example
`test/audit-log.test.ts`, `test/injection.test.ts`, `test/tasks.test.ts`, `test/skills.test.ts`,
the import producer/consumer tests, and the Worker tests).

### 2.4 Worker tests

Command:

```bash
npm run test:worker
```

This runs `vitest run` using `@cloudflare/vitest-plugin` inside the Workers runtime with
`wrangler.jsonc`, `remoteBindings: false`, and offline settings from `vitest.config.ts`.
Evidence required: candidate SHA, UTC timestamp, exit code, suite/test totals and output or
CI link.

This suite includes the MCP wire-contract and safety tests, including
`test/auth-gate.test.ts`, `test/sign-out.test.ts`, `test/registration.worker.test.ts`,
`test/isolation.worker.test.ts`, `test/scopes.worker.test.ts`,
`test/oauth-hardening.worker.test.ts`, `test/confirmation.worker.test.ts`,
`test/input-limits.worker.test.ts`, `test/protocol-limit.worker.test.ts`,
`test/report-tools.worker.test.ts`, `test/events-tools.worker.test.ts`,
`test/user-state.worker.test.ts`, `test/write-limit.worker.test.ts`,
`test/core-logic.worker.test.ts`, and `test/token-verification.worker.test.ts`. These tests
use local/offline bindings and fakes; they do not prove live staging data isolation.

### 2.5 Architecture checks

Command:

```bash
bash scripts/check-architecture.sh
```

The script performs these nine grep/file checks from the step folder:

1. no `McpAgent` in `src/*.ts`;
2. `createMcpHandler` appears in `src/handler.ts`;
3. no import from another `step-NN-*` folder in `src`, `scripts`, `test`, `tests`, or
   `widgets`;
4. no `nodejs_compat` compatibility flag in `wrangler.jsonc`;
5. no hard-coded `account_id` in `wrangler.jsonc`;
6. `wrangler.jsonc` enables observability with logs and traces;
7. no tracked `.dev.vars*` files other than `.dev.vars.example`;
8. no secret-looking literal in `src/`, `config/`, `wrangler.jsonc`, or
   `cloudflare.config.ts`;
9. `set_config('app.tenant_id'` appears in `src/db/tenant.ts`.

Pass condition: exit 0 and all nine checks report `ok`. Evidence required: candidate SHA,
UTC timestamp, exit code, and the script output or CI log. This is a structural guard only;
it does not enforce every rule in `ARCHITECTURE.md`.

### 2.6 MCP tool, schema, description, annotation, and widget contract checks

**Automated test coverage.** `test/registration.worker.test.ts` runs as part of
`npm run test:worker` and verifies, over the MCP wire interface:

- the exact list of 31 tools;
- every tool has a nonempty title, a description longer than 40 characters, and boolean
  `readOnlyHint`, `destructiveHint`, `idempotentHint`, and `openWorldHint` annotations;
- no tool input schema exposes company/user/tenant identifier keys (`org_id`, `orgId`,
  `user_id`, `userId`, `tenant`, `tenant_id`, `tenantId`, `company`, `company_id`,
  `companyId`);
- exactly four `ui://stockroom/...` widget resources are advertised with MIME type
  `text/html;profile=mcp-app`;
- every widget resource returns self-contained HTML beginning with `<!doctype html>` and
  longer than 1,000 characters;
- the three tools that point at a widget resource (`list_orders`, `get_sales_summary`,
  `show_order_form`) use the expected resource URIs;
- no prompts are published (`prompts/list` returns an empty list or method-not-found).

**Offline eval-set validation.** Command:

```bash
npm run evals:dry -- --tools-file evals/tools.snapshot.json
```

Pass condition: validation succeeds and reports the expected totals: 30/30 eval cases,
31/31 tools, and 9/9 connector cases using only read-only tools. Evidence required: candidate
SHA, UTC timestamp, exit code, output counts, and the hash or committed version of
`evals/tools.snapshot.json`. This command validates the eval cases against the committed
snapshot, **not** against the live staging `tools/list`. If tool definitions changed
intentionally, the documented refresh command is:

```bash
npm run evals -- --save-tools evals/tools.snapshot.json --dry-run
```

That refresh fetches the live tool definitions from staging and needs the staging
`EVAL_MCP_URL`/`EVAL_MCP_TOKEN` setup described in `evals/README.md`; record why the snapshot
changed and review the diff. Do not refresh the snapshot merely to make a failing validation
pass.

**Manual review still required.** Automated checks do not judge whether descriptions are
clear and non-misleading, whether overlapping tools are distinguishable, whether every
annotation is accurate for its tool's real side effects, whether schemas are tight enough,
or whether confirmations and scope/role requirements are correct. The release reviewer must
inspect the changed tools and the live staging `tools/list` and record the review in
`REVIEW.md` and `VERIFICATION.md`.

### 2.7 Widget build and verification

Commands:

```bash
npm run build:widgets
npm run test:worker
```

`scripts/build-widgets.mjs` builds all four widgets in `widgets/widgets.json`
(`orders-table`, `sales-chart`, `order-form`, `task-status`) with Vite and
`vite-plugin-singlefile`, generating self-contained HTML in `widgets/dist/` and the inlined
module in `widgets/generated/`. The script fails if a built widget contains an external
`http(s)` script, style, image, or source reference. `test/registration.worker.test.ts`
verifies that all four resources are served and mapped correctly; other tests cover widget
helper behavior.

Evidence required: candidate SHA, UTC timestamp, build output showing four widgets built
or the CI log, Worker test result, and manual browser/client evidence that each affected
widget actually renders or falls back as expected in the target clients. Build and resource
tests do **not** prove visual rendering, form submission, interactivity, or client behavior.
No automated browser check exists.

### 2.8 Retrieval evaluation

Deployment command prerequisites for the deterministic CI baseline:

- `APP_DATABASE_URL` set to the staging Neon branch's `app_connector` connection string
  (the CI `eval-staging` job maps `secrets.DEPLOY_DATABASE_URL` to `APP_DATABASE_URL`);
- the staging branch has the seeded policy data expected by `evals/retrieval.json`.

Command:

```bash
npm run eval:retrieval
```

`scripts/eval-retrieval.ts` reads the question set in `evals/retrieval.json`, uses the real
search implementation (`src/search.ts`) with the deterministic test embedder, copies policy
rows through the real RLS policies into session-local temporary tables, re-embeds those
copies with the test embedder, and never modifies the public tables.

Baseline and pass condition:

- 10/10 on-topic questions return the expected document **and line** in the top three;
- 2/2 off-topic questions abstain.

Evidence required: candidate SHA, UTC timestamp, command, target database host identifier
(not the full connection string), output/result summary showing both rates, and exit code or
CI job link. A real-model variant using `EVAL_EMBED_URL` is described in the script header for
local model evaluation, but it is not the deterministic CI baseline and is not required by
the current CI gate. This retrieval evaluation is **not** the original oracle comparison; the original oracle comparison is waived by owner decision 2026-12-21 and replaced by the alternative verification method in section 3.1. This retrieval evaluation remains a required deterministic component of the staging gate.

### 2.9 Cross-tenant and RLS database tests

These tests need real database access and are not part of the offline `verify-step-18` CI
job. They must never be pointed at production. Use a designated staging branch and
`app_connector` roles, never the Neon owner role (`BYPASSRLS`).

Relevant test files and prerequisites:

| Test file | What it checks | Required configuration |
| --- | --- | --- |
| `tests/tenancy/cross-tenant.test.ts` | Shared-tier companies cannot read/write each other's data; dedicated-tier company is isolated on its own database; write paths and guessed IDs are covered | `APP_DATABASE_URL`, `ENTERPRISE_APP_DATABASE_URL` (connector roles) |
| `tests/tenancy/invariants.test.ts` | RLS blocks cross-tenant rows even with the `WHERE` clause removed; playbook scoping; no-tenant fail-closed; token/identity rejection; removal and demotion take effect on the next request; role parsing fails closed; tenant naming/envelope checks; static prompt/resource checks | `APP_DATABASE_URL`; `ENTERPRISE_APP_DATABASE_URL` if dedicated checks are exercised |
| `test/tenant-isolation.test.ts` | Org 1 and Org 2 business questions never see each other's data through `SalesStore` | `APP_DATABASE_URL` (connector role, seeded step-18 branch) |
| `test/rls-matrix.test.ts` | All listed business tables force RLS; no-tenant sees nothing; reused connections cannot leak tenant context; cross-tenant writes are rejected; store-backed tools are scoped; every business query uses `forTenant` with bound `$1 = org_id` | `APP_DATABASE_URL` (connector role on the seeded branch) |
| `test/search-isolation.test.ts` | Semantic search never returns another company's policy passages, including the dedicated branch fallback | `APP_DATABASE_URL`, optional `ENTERPRISE_APP_DATABASE_URL`, and `EMBEDDINGS_MODE=production` with stored `bge-m3` vectors |

Targeted Node test command (the same test runner and concurrency flags as the `npm test`
script, with `--env-file-if-exists` so configuration can also come from the environment):

```bash
npx tsx --env-file-if-exists=.dev.vars --import ./test/dns-retry.ts --test --test-concurrency=1 \
  tests/tenancy/cross-tenant.test.ts \
  tests/tenancy/invariants.test.ts \
  test/tenant-isolation.test.ts \
  test/rls-matrix.test.ts \
  test/search-isolation.test.ts
```

`test/isolation.worker.test.ts`, `test/scopes.worker.test.ts`, and the other Worker tests run
offline via `npm run test:worker` and cover request/context behavior, drafts, scopes, and
offline isolation, but they are not a substitute for database-backed cross-tenant tests.
`npm test` runs the full database-dependent plus Worker plus retrieval sequence and requires
`.dev.vars`; it is not an offline check.

Pass condition: exit 0 for the applicable files against the intended staging branch. Evidence
required: candidate SHA, UTC timestamp, command, database host/branch identity (never a
connection string), test output and pass/fail counts, and confirmation that connector roles
were used. If the staging branch does not have the seed data the tests expect, record the
result as `BLOCKED` with the missing prerequisite rather than `PASS`.

**Owner decision (Mahnoor Ansari):** the database-dependent cross-tenant/RLS suite (row A8
in `VERIFICATION.md`) was not an original Step 18 requirement; it was added to the alternative
verification method and is dropped as a release requirement. It remains an available check,
but it was not run against staging for candidate `C` and must not be recorded as `PASS`.
Alternative verification method component 4 is replaced by the manual tenant-safety cases in
the cross-client test plan (`evals/manual-test-plan.md`) and the tenant isolation review in
`REVIEW.md`; CI offline tests and Worker tests still cover tenant isolation partially.

### 2.10 Deploy-target check

Commands:

```bash
npm run check:deploy-target -- --mode staging
npm run check:deploy-target -- --mode production
```

`scripts/check-deploy-target.ts` currently checks:

- for non-development modes, `d1.id`, `kvNamespaceId`, and `hyperdriveId` are not
  `REPLACE_WITH_*` placeholders;
- staging/production `publicUrl` is HTTPS without a trailing slash and matches either
  `workers.dev` naming (when `domains` is empty and `workersDev` is true) or the first custom
  domain;
- no two modes share a `workerName`, `publicUrl`, D1 ID/name, KV namespace ID, Hyperdrive ID,
  Workflow name, or queue name;
- development resources in `wrangler.jsonc` match `config/environments.ts`;
- the Hyperdrive origin host read through Wrangler matches the expected database host from
  `.dev.vars.<mode>` or `DEPLOY_DATABASE_URL`/`DATABASE_URL` (development uses `.dev.vars`).

**Owner decision 2026-12-21 (former BLOCKING B-1) — custom-domain requirement waived.**
The original Step 18 README required the production deployment to use a custom domain.
That requirement is waived by owner decision: Cloudflare HTTPS `workers.dev` URLs are
accepted for staging and production. The script's acceptance of `domains: []` with
`workersDev: true` is now the approved policy, and no custom-domain configuration or
rejection of `workers.dev` is required. The deploy-target check still verifies HTTPS
`workers.dev` naming matching the configured Worker name, non-placeholder production IDs,
distinct resources across modes, and Hyperdrive/database host matching. Staging and
production must use distinct HTTPS `workers.dev` hosts. This decision is not a verification
result: the check and deployed routes must still be run and recorded for candidate `C`.
Production still has `REPLACE_WITH_PRODUCTION_*` placeholders and remains blocked until
real, separate resources are configured.

Prerequisites: Cloudflare authentication and access to read the Hyperdrive configuration,
plus the environment mode file or deployment environment variable that names the expected
database host. It prints hosts only, never connection strings.

Known current state: production has placeholder IDs and therefore fails until real resources
are supplied; staging needs `.dev.vars.staging` or `DEPLOY_DATABASE_URL` (MINOR M-1). The check
verifies configured resource distinctness and Hyperdrive host matching, not that every queue,
KV, D1, Workflow, Durable Object namespace, Neon branch, or secret is actually distinct and
freshly provisioned. Record separate reviewer evidence for secret separation and freshness.
Evidence required: candidate SHA, UTC timestamp, mode, exit code, host summary output, HTTPS
`workers.dev` host/route verification, and separate resource/secret confirmation.

### 2.11 Staging deployment and CI baseline

The workflow in `.github/workflows/ci.yml` defines:

- `verify` and `verify-step-18`: offline checks on pushes and pull requests; `verify-step-18`
  runs `npm run typecheck`, `npm run test:offline`, `npm run test:worker`, and
  `bash scripts/check-architecture.sh`.
- `deploy-staging`: on pushes to `main` and manual production runs, checks the staging deploy
  target, builds widgets/skills and the prebuilt Worker, writes the secrets file, and runs
  `npx cf deploy --prebuilt --mode staging --secrets-file ...`.
- `eval-staging`: after staging deploys, runs `npm run evals:dry -- --tools-file
  evals/tools.snapshot.json` and `npm run eval:retrieval` with the staging database URL.
  The job fails if `DEPLOY_DATABASE_URL` is missing or either deterministic check fails.
  It also has an optional step for paid LLM evals when `ANTHROPIC_API_KEY`,
  `EVAL_MCP_TOKEN`, and `STAGING_MCP_URL` are present; that paid LLM requirement is waived
  by owner decision 2026-12-21 and the optional step is non-gating.
- `deploy-production`: manual `workflow_dispatch` with `deploy_production=true` from `main`;
  requires `deploy-staging` success with `deployed == 'true'` and `eval-staging` success,
  repeats the production deploy-target check and build, then runs `npx cf deploy --prebuilt
  --mode production --secrets-file ...`. The deterministic evaluation gate must remain
  mandatory and fail-closed; do not weaken it.

Pass condition for staging evidence (IMPORTANT I-2): the workflow run is for the exact candidate
SHA; `deploy-staging` succeeded and its output records `deployed == 'true'`; deterministic
`eval-staging` actually ran and completed successfully for the exact candidate; and the
staging URL and Cloudflare Worker version ID are recorded. A green workflow alone is
insufficient. If `CLOUDFLARE_API_TOKEN` or another required staging prerequisite is missing, a
push run skips the deploy/eval steps while the workflow can remain green; record staging
deployment and evaluation as `BLOCKED` or `NOT RUN`, never `PASS`. Note that
`verify-step-18` does not run the database-dependent tenancy tests, manual client checks, or
the alternative verification method that replaces the waived oracle comparison.

**Automatic CI staging versus approved release (IMPORTANT I-1).** A push to `main` triggers an
automatic CI staging deployment for verification; it is not an approved production release and
does not require or imply release-owner approval. Production review and approval remain
separate. A manual `workflow_dispatch` and its CI approval are also not release-owner approval
of `REVIEW.md` or the release plan.

### 2.12 Paid LLM tool-selection evals (waived by owner decision 2026-12-21; optional supplementary only)

**Owner decision 2026-12-21 (former BLOCKING B-2) — paid Anthropic LLM evaluation requirement
waived; deterministic staging evaluation remains mandatory and fail-closed in CI.** The
original Step 18 README required the step 17 automated eval script to run against staging
with `ANTHROPIC_API_KEY` as a CI secret and to block release if the pass rate drops. That
paid requirement is waived. `ANTHROPIC_API_KEY`, `EVAL_MCP_TOKEN`, and `STAGING_MCP_URL` are
not required for release, and the optional LLM steps in CI are non-gating. The mandatory
gate is the deterministic `eval-staging` job (`npm run evals:dry -- --tools-file
evals/tools.snapshot.json` and `npm run eval:retrieval` with staging `DEPLOY_DATABASE_URL`);
CI must continue to fail closed when `DEPLOY_DATABASE_URL` is missing or either deterministic
check fails, and `deploy-production` requires `eval-staging` success plus `deploy-staging`
`deployed == 'true'`. This owner waiver is not a verification result; the deterministic
staging evaluation must still actually run and pass for candidate `C`.

The check is paid. If run optionally, it requires:

- `ANTHROPIC_API_KEY` (paid Claude API key);
- `EVAL_MCP_URL` set to the deployed public `https://.../mcp` staging URL for local runs
  (CI maps `STAGING_MCP_URL` to `EVAL_MCP_URL`);
- `EVAL_MCP_TOKEN`, an OAuth access token for that server, obtained through the MCP
  Inspector Quick OAuth Flow as described in `evals/README.md`;
- optionally `EVAL_MODEL` (default `claude-sonnet-4-6`), `EVAL_API_VERSION`, `EVAL_MAX_TOKENS`,
  `EVAL_DELAY_MS`.

Commands:

```bash
npm run evals                         # both parts, all cases
npm run evals -- --part choice        # 30 choice-only cases
npm run evals -- --part connector     # 9 read-only connector cases
npm run evals -- --only <case,ids>    # selected cases
```

The choice-only part asks Claude to select a tool and arguments against the live staging
`tools/list` without executing tools. The connector part attaches staging through the Claude
API MCP connector and executes read-only tools; the script allowlists only tools whose
definition has `readOnlyHint: true`. The connector does not return MCP Apps widgets, and the
script cannot verify real client system prompts, elicitation UI, or two-call fallback. The
run writes `evals/results.md` and `evals/results.json` by default (or the paths given with
`--out` and `--json`). The script exits non-zero when any selected case fails or an error
occurs.

Optional-run evidence (supplementary only, never required for release): candidate SHA, UTC
timestamp, model, staging URL/Worker version, commands, case totals, result file paths (or
captured output), and an explicit note that this is not an oracle comparison and does not
replace the deterministic staging gate, manual client checks, or tool/schema review. A
failure in an optional run is recorded honestly as a failure of that optional check; it does
not create a paid-LLM release gate. No paid LLM eval credential is a release prerequisite.

### 2.13 Manual browser and client verification

There is **no automated browser check** in this repository. Verification in real clients is
manual, using [`evals/manual-test-plan.md`](../step-18-deploy-and-test/evals/manual-test-plan.md)
and recording results in
[`evals/manual-pass.md`](../step-18-deploy-and-test/evals/manual-pass.md).

Target clients:

- **claude.ai** — connect the staging `/mcp` URL through Settings → Connectors → Add custom
  connector, sign in, choose the test company.
- **Claude Desktop** — connect the same URL in the desktop app's chat (not the Code tab),
  with the same sign-in and company.
- **ChatGPT** — add the custom MCP server through Settings → Apps & Connectors / Plugins
  (developer mode) and complete the same sign-in and company choice.

The manual test plan covers all 31 tools and four widgets. Its sign-off asks for all 31
tools in all three clients, all four widgets in claude.ai and Claude Desktop, and the
ChatGPT fallback; the bootcamp submission checklist's minimum is Claude (claude.ai or
Claude Desktop) plus ChatGPT with screenshots. For the affected surface, and for a full
release pass, record per case in all three clients (where the client supports the feature):

- the right tool and arguments, with no company/user ID in arguments;
- widget rendering in claude.ai/Claude Desktop and readable fallback in ChatGPT; `orders-table`
  Load more; `sales-chart`; `order-form` submission; `task-status` or text fallback;
- confirmation form or two-call fallback before writes/destructive actions;
- admin success and member refusal with a clear 403/no leak for admin tools;
- tenant safety: no other company's data, no switch-company action;
- semantic search citations/abstention and events behavior;
- OAuth sign-in and connection behavior.

Evidence required in `VERIFICATION.md`: candidate SHA, UTC date/time, staging URL and Worker
version ID, client names and any version information, account roles used (do not record
passwords/tokens), per-case results across claude.ai, Claude Desktop, and ChatGPT, failure
notes, and links/paths to screenshots or recordings. The original bootcamp submission checklist
also requires the project defence video link and live `/mcp` URL in `NOTES.md`, plus
`claude.png` and `chatgpt.png` in the step folder showing the production server; never commit
credentials or private customer data in screenshots. The complete learner and release-owner
handoff (IMPORTANT I-4) is in the
[Bootcamp submission handoff](../step-18-deploy-and-test/RELEASE_CHECKLIST.md#bootcamp-submission-handoff)
section of the release checklist.

**Current stored evidence is not a release verification record.** In this checkout,
`evals/manual-pass.md` records claude.ai and ChatGPT runs (30/30 each) against a server
version reported in `evals/results.md` as `6240ecc6-ad0a-4763-9e25-854a6b345005`, with the
Claude Desktop column marked `—` (not run). It also records an ad-hoc Claude run with a
pending row and notes that Workers Logs/traces could not be queried from that machine because
of a 403 permission error. The manual test plan's release checklist and a fresh run against
the candidate staging deployment are still needed; do not copy those earlier results into
`VERIFICATION.md` as a pass for a new commit.

### 2.14 Logs, traces, and post-release observation

The observability configuration exists in `wrangler.jsonc` and `cloudflare.config.ts`:
Workers Logs and traces persisted, invocation logs on, `head_sampling_rate: 1`, query
strings redacted. `OBSERVABILITY.md` documents the fields and dashboards. There is no
automated test that fetches production logs/traces or asserts post-release error thresholds.
Watching logs/traces and recording observed anomalies is a manual release procedure in
`RELEASE_CHECKLIST.md`; thresholds and timings there are proposals unless the release owner
approves them. If observability permissions are missing (as in the earlier manual note),
record `BLOCKED` with the permission error rather than inventing log or trace evidence.

## 3. Missing prerequisites and explicitly unavailable checks

### 3.1 Oracle comparison — WAIVED by owner decision; alternative verification method

**Original status: `NOT AVAILABLE`.** Searches of this checkout and its Git history/refs
found **no** oracle comparison documentation, command, script, baseline, data set, pass
criterion, or artifact. The originally referenced `docs/agentic-app-verification.md` and
`VERIFICATION.md` were not present in the repository before this documentation pass, and no
oracle procedure was found elsewhere to recover from them.

**Owner decision (recorded 2026-12-21):** The release owner waives the unavailable original
oracle comparison requirement. Record the original oracle comparison as **`WAIVED`** by
owner decision (its source status remains `NOT AVAILABLE`). It must never be marked `PASS`,
and it must not be treated as satisfied by the deterministic retrieval evaluation, optional
LLM evals, or any other existing check.

**Required replacement gate — owner-approved release-evidence triangulation.** Before
production approval, the release record (`VERIFICATION.md` section 6) must show the five
remaining components below as `PASS` and component 4 as `WAIVED` by owner decision, with fresh
evidence for the exact candidate commit `C` (full 40-character SHA) from a clean working tree:

1. **Offline automated checks for `C`:** `npm run typecheck`, `npm run test:offline`,
   `npm run test:worker`, `bash scripts/check-architecture.sh` (all nine checks pass), and
   `npm run build:widgets` (all four widgets build with no external URL error), with
   candidate SHA, UTC timestamps, exit codes, and output summaries/CI links.
2. **Actual staging deployment and deterministic staging evaluation for `C`:** CI run for
   the exact candidate SHA shows `deploy-staging` succeeded with output `deployed == 'true'`
   and `eval-staging` actually ran and succeeded. The deterministic checks are
   `npm run evals:dry -- --tools-file evals/tools.snapshot.json` (30/30 cases, 31/31 tools,
   9/9 connector cases read-only) and `npm run eval:retrieval` against the staging Neon
   branch with the `app_connector` role (10/10 on-topic top-3 matching document and line;
   2/2 off-topic abstain), with database host and staging URL/Worker version ID recorded
   (never connection strings). Missing `DEPLOY_DATABASE_URL`, skipped jobs, or failing
   checks fail this component; paid LLM evals are waived and not required.
3. **Tool/widget contract and live catalogue review for `C`:** `test/registration.worker.test.ts`
   passes (31 tools; nonempty titles; descriptions > 40 characters; four boolean hints; no
   company/user/tenant ID inputs; four `ui://stockroom/...` widget resources; no prompts);
   reviewer inspects live staging `tools/list` against `evals/tools.snapshot.json` and the
   previous release for every added/removed/changed tool, resource, or widget; schemas are
   tight, descriptions accurate, annotations match behavior/confirmation, and widget
   mappings/fallback text are correct. If definitions changed intentionally, the refreshed
   snapshot diff is reviewed and its hash recorded.
4. **Staging database-dependent cross-tenant/RLS suite for `C` — owner-waived; replaced by
   the manual tenant-safety cases in the cross-client test plan and the `REVIEW.md` tenant
   isolation review:** A8 was not an original Step 18 requirement; it was added to this
   alternative verification method and is dropped by owner decision (Mahnoor Ansari). The
   database-level suite was not run against staging for `C`; record component 4 as `WAIVED`,
   not `PASS`. Replacement evidence is the manual tenant-safety cases in
   `evals/manual-test-plan.md` (component 5) and the tenant isolation review in `REVIEW.md`
   (component 6).
5. **Fresh manual cross-client expected-outcome pass for `C`:** complete
   `evals/manual-test-plan.md` against the staging deployment for `C` and record results in
   `evals/manual-pass.md` and `VERIFICATION.md` section 4. Cover all 31 tools and four
   widgets in **claude.ai, Claude Desktop, and ChatGPT** (ChatGPT verifies the readable
   widget fallback where MCP Apps widgets are not supported), and all 10 confirmation tools
   in all three clients where supported. For every case record expected and observed tool
   and arguments (no company/user IDs), widget rendering/interaction or fallback,
   confirmation before writes/destructive actions, admin success and member non-leaking
   refusal, tenant safety, semantic-search citation/abstention, Events behavior, client
   names/versions, date/time UTC, account roles (never passwords/tokens), staging
   URL/version ID, and screenshot/recording references. No case may be `NOT RUN`; do not
   reuse earlier-server evidence.
6. **Reviewer spot-check and sign-off for `C`:** the reviewer independently spot-checks at
   least one recorded result from each evidence stream against the live command, CI run,
   test output, log, or artifact for the same candidate `C`; `VERIFICATION.md` matches `C`
   under the `C`/`D` convention; `REVIEW.md` and plan approval are recorded; zero open
   blocking findings; any fix after `C` creates a new candidate and reruns affected checks.

**Pass criteria:** The alternative verification gate is `PASS` only when the five remaining
components above are `PASS` with recorded evidence for exact candidate `C` and component 4 is
`WAIVED` by owner decision, the manual pass has zero unexplained discrepancies (wrong
tool/arguments, missing citation or failure to abstain, missing confirmation, role/tenant
leak, broken widget/fallback, or any failed case), and the reviewer spot-check succeeds. If
any remaining component is missing, `NOT RUN`, `BLOCKED`, `FAIL`, stale for another commit,
or relies on a green workflow with skipped jobs, the gate is not passed and production is
prohibited. This is a replacement for the unavailable oracle comparison, not an oracle
comparison, and does not replace the other required checks.

### 3.2 Automated browser check — NOT AVAILABLE

No Playwright, Puppeteer, Selenium, WebDriver, Cypress, browser-check script, or automated
browser dependency exists in the repository. Do not claim browser automation exists or that
widget rendering was automatically verified. Real-browser verification is the manual
cross-client pass in section 2.13. The `VERIFICATION.md` template includes an explicit
`NOT AVAILABLE` row for automated browser verification and separate manual client rows.

### 3.3 Other current blockers and gaps

Observed in this checkout and relevant to a release record:

- **Workers.dev URL policy — owner decision 2026-12-21 (former BLOCKING B-1 is accepted/
  waived, not fixed):** the original Step 18 README custom-domain requirement is waived.
  Cloudflare HTTPS `workers.dev` URLs are accepted for staging and production;
  `config/environments.ts` uses `domains: []` and `workersDev: true`, and
  `scripts/check-deploy-target.ts` accepting that shape is now aligned with policy. No
  custom domain is required. Staging and production must still have distinct HTTPS
  `workers.dev` `publicUrl` hosts matching their Worker names, and the deploy-target check
  and deployed route must be verified and recorded for candidate `C`.
- **Paid Anthropic LLM evaluation gate — owner decision 2026-12-21 (former BLOCKING B-2 is
  accepted/waived, not fixed):** the original Step 18 README requirement for the step 17
  automated eval script against staging with `ANTHROPIC_API_KEY` as a CI secret is waived;
  the optional LLM CI step is non-gating and no paid Anthropic credential is required. The
  deterministic staging evaluation (`eval-staging`: `evals:dry` and `eval:retrieval`) must
  remain mandatory and fail-closed: CI fails when `DEPLOY_DATABASE_URL` is missing or either
  check fails, and `deploy-production` requires `eval-staging` success plus `deploy-staging`
  `deployed == 'true'`. Its actual run/success for `C` remains required evidence.
- **Original oracle comparison — waived by owner decision 2026-12-21:** original procedure
  and baseline are `NOT AVAILABLE`; the original oracle comparison is recorded `WAIVED`,
  never `PASS`. The required replacement is the owner-approved alternative verification
  method in section 3.1; its status is `NOT RUN` until the five remaining components are
  recorded for candidate `C` (component 4 is `WAIVED` by owner decision).
- `config/environments.ts` production IDs are placeholders; production deploy-target check is
  `BLOCKED` until real separate resources are configured.
- Staging deploy-target check requires `.dev.vars.staging` or `DEPLOY_DATABASE_URL` (MINOR
  M-1), which are not committed; its status is `BLOCKED` until supplied in the local/CI
  environment.
- Automatic push-to-`main` staging deployment is a CI staging deployment, not an approved
  release (IMPORTANT I-1). Staging evidence requires `deploy-staging` output
  `deployed == 'true'`, a completed successful `eval-staging`, matching candidate SHA, and the
  staging URL and Worker version ID; a green workflow alone is insufficient (IMPORTANT I-2).
- No written approved release plan was found; `REVIEW.md` is an unapproved draft. Scope
  compliance and formal release review cannot be recorded as complete.
- The database-dependent cross-tenant suite is not run by the offline CI verify job; it was
  waived by owner decision (A8) and replaced by the manual tenant-safety cases and `REVIEW.md`
  tenant isolation review. If run, record it separately for staging; never record it as `PASS`
  without evidence.
- Claude Desktop manual results and fresh candidate-commit screenshots/evidence were not
  present in the checkout.

## 4. Verification record and the exact-commit problem

A verification record that is committed into the same repository cannot contain its own
final commit SHA without a self-reference problem: adding the record changes the commit SHA.
This documentation set resolves IMPORTANT I-3 with one `C`/`D` convention for verification,
the changelog, and tags (it remains part of this draft release policy until the release owner
approves these documents, but there is no separate open tag-target choice):

1. **Candidate commit `C`** contains the release runtime code, configuration, tests, CI
   changes, the `package.json` and `src/server.ts` versions for `X.Y.Z`, and the
   `CHANGELOG.md` entry for `X.Y.Z` (version, UTC date, summary, and required change details)
   **without** `C`'s own SHA. Record its full 40-character SHA after committing it.
2. Verify commit `C` with a clean working tree at that SHA. Run the automated checks, staging
   deployment/evals, and manual client checks against that exact commit and deployment.
3. **Evidence/release-metadata commit `D`** follows `C`. It updates `VERIFICATION.md` to name
   candidate commit `C` (full 40-character SHA) and records commands, timestamps, results,
   environment/version IDs, evidence links, findings, and reviewer sign-off, and it finalizes
   `CHANGELOG.md` by adding `C`'s full SHA. `D` may contain only release evidence/metadata
   allowed by the approved plan; it must not change application source, tests, CI,
   configuration, dependency versions, secrets, migrations, or deployment behavior, and it
   must not use `D`'s own SHA as the verified candidate.
4. The reviewer confirms that `git diff C..D` contains only those verification/release-metadata
   changes and that no runtime code or configuration changed after `C`. The annotated release
   tag `vX.Y.Z` points to `D`; tags are Git refs that point to commits, not files committed
   alongside them. The bootcamp tag `step-18-done` points to the final learner submission
   commit containing the post-release production screenshots, `NOTES.md` live URL and project
   defence link, and closure records; that may be `D` if those artifacts are already present,
   otherwise a later documentation/evidence-only closure commit. It must not point to a commit
   missing those required submission artifacts.
5. Production deploys the runtime code from `C` (identical to `D`) only after the release owner
   approves. If any fix or configuration change is needed after verification, create a new
   candidate commit (or amend the candidate before verification), rerun all affected checks
   and any check whose evidence changed, and update `VERIFICATION.md` with fresh evidence for
   the new exact candidate SHA. Never keep a stale `PASS`. Post-release runtime changes require
   a new release candidate and the same process.

A template or a committed `VERIFICATION.md` by itself proves nothing; only the recorded
commands/results for the named candidate commit and the reviewer's confirmation are evidence.
The template in `step-18-deploy-and-test/VERIFICATION.md` is intentionally unfilled and has
not verified any commit.
