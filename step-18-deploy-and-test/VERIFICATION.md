# Release verification record

**Record status: PARTIAL — verification evidence is recorded below for candidate `C`
(`6c0e55033f4f5c656ea2059ece1fea8e75a27dc3`), but this is NOT a completed verification. Do
not cite this record as a completed verification or as production approval. Approval fields
and approval boxes remain blank. Earlier evidence is retained with its own candidate commit
labels; it is not evidence for `C` unless separately identified as such.**

Use this file to record verification for one release candidate. Replace the template
placeholders with evidence for the exact candidate commit. Keep earlier completed records in
Git history; do not overwrite a completed record with a later candidate's results.

**Recorded release-owner decisions (2026-12-21):** (1) Cloudflare `workers.dev` URLs are
accepted instead of a custom domain; the original B-1 custom-domain requirement is waived.
(2) The paid Anthropic LLM evaluation requirement is waived; the deterministic staging
evaluation remains mandatory and fail-closed in CI (original B-2 waived). These decisions do
not mark any check `PASS`; each row is recorded only for the candidate commit it names, and
rows without evidence for that exact candidate remain `NOT RUN`, `BLOCKED`, `NOT AVAILABLE`,
or `WAIVED`.

**Oracle comparison (course procedure, candidate `C`):** The original oracle comparison is
the only oracle-verification gate and follows the course procedure in
[`docs/agentic-app-verification.md` in `panaversity/learn-mcp`](https://github.com/panaversity/learn-mcp/blob/main/docs/agentic-app-verification.md)
(the local copy is [`docs/agentic-app-verification.md`](../docs/agentic-app-verification.md)).
It was followed using the project owner's 12 unchanged oracle answers (`My oracle answer`
and `How I got it` columns in section 6, worked out separately in Neon SQL Editor on branch
`step-18-staging`) and compared against the server's tool results and widget/text outputs
for candidate `C` (`6c0e55033f4f5c656ea2059ece1fea8e75a27dc3`). Rows 1–6 and 8–12 were
observed in the fresh `C` claude.ai check on 2026-12-25 after the staging deployment; row 7
is owner-reported on `C` in ChatGPT and claude.ai, signed in as a second company (Company B),
with no data of Company A `qysVUeo2lfjpJNWacpsEDAf4XPXD064F` visible (including its 2026
sales orders). All twelve rows meet the match rule in section 6, so the **Oracle comparison
for candidate `C` is recorded `PASS` (12/12)** there. The Oracle comparison is the sole
oracle-verification gate. Approval fields and approval boxes remain blank.

**Recorded release-owner decisions (2026-12-26, candidate `C`):**

- Staging report `4df2f14f-5df1-4ede-82a7-8cf69cb8cff2`, created and published under Company
  A in staging during the 2026-12-25 verification session through the normal claude.ai
  approval flow, was approved by the owner. It is an owner-approved staging data change,
  disclosed in section 4 and not undone; it makes no code or configuration change and does
  not approve the release or production.
- **F-001 is closed for `C`**: `ebf316f` staging queue verification, queue-routing code
  unchanged from `ebf316f` to `C`, and passing `C` Worker tests close F-001; no fresh live
  staging queue-event check on `C` is required (evidence in section 9 and `REVIEW.md`).
- **Shared production enterprise database accepted (`WAIVED`)**: `ENTERPRISE_APP_DATABASE_URL`
  and `DEPLOY_DATABASE_URL` use the same clean production branch; accepted as a limitation,
  not verified separation.
- **First-release no-rollback limitation accepted (fix-forward)**: recovery is fix-forward or
  an owner-approved replacement version built under current production bindings; this does
  not approve the release plan or production.
- **Tainted branch retained**: `step-18-production-tainted` (`br-tiny-surf-bdw2mhsw`) stays
  quarantined and is not deleted; no production configuration points to it.
- **Tenant isolation (owner-reported)**: on staging `C`, signed in as a second company
  (Company B), no data of Company A `qysVUeo2lfjpJNWacpsEDAf4XPXD064F` was visible
  (including its 2026 sales orders), in ChatGPT and claude.ai (oracle row 7).

All other gates and the open findings listed in section 9 remain open as recorded; the
2026-12-26 decisions do not approve the release or production.

The verification procedure and check definitions are in
[`docs/agentic-app-verification.md`](../docs/agentic-app-verification.md). Release rules are in
[`RELEASE_CHECKLIST.md`](RELEASE_CHECKLIST.md) and [`REVIEW.md`](REVIEW.md). The full original
Step 18 submission handoff (learner actions, separate from production approval; IMPORTANT I-4)
is in the
[Bootcamp submission handoff](RELEASE_CHECKLIST.md#bootcamp-submission-handoff) section of the
release checklist.

## 1. How to complete this record without a self-reference

A file committed into the repository cannot contain its own final commit SHA. Use this
`C`/`D` convention consistently for verification, the changelog, and tags (resolves IMPORTANT
I-3; it remains part of this draft release policy until the release owner approves these
documents, but it replaces the former unresolved tag-target choice):

1. Prepare and commit the candidate as commit **`C`**. `C` contains the runtime code,
   configuration, tests, CI changes (when applicable), the `X.Y.Z` version in `package.json`
   and `src/server.ts`, and the `CHANGELOG.md` entry for `X.Y.Z` (version, UTC date, summary,
   and required change details) **without** `C`'s own SHA. Record the full 40-character SHA of
   `C` below.
2. Verify a clean working tree at `C`. Run the checks and manual passes against `C` and the
   staging deployment built from `C`.
3. Create an **evidence/release-metadata commit `D`** after `C`. `D` updates this
   `VERIFICATION.md` with `C`'s full 40-character SHA as the Verified candidate commit and
   records the results, and finalizes `CHANGELOG.md` by adding `C`'s full SHA. `D` may include
   only release evidence/metadata allowed by the approved plan; it must not contain application
   code, tests, CI, configuration, dependency versions, secrets, migrations, or deployment
   behavior changes, and it must not put `D`'s own SHA in place of `C`.
4. The reviewer checks `git diff C..D` contains only verification/release-metadata changes and
   confirms the runtime code at `D` is identical to `C`. The annotated release tag `vX.Y.Z`
   points to `D`. Tags are Git refs pointing to commits, not files committed alongside them.
   The bootcamp tag `step-18-done` points to the final learner submission commit containing the
   post-release production screenshots, `NOTES.md` live `/mcp` URL and project defence link,
   and closure records; use `D` if those artifacts are already present, otherwise a later
   documentation/evidence-only closure commit. Never point `step-18-done` at a commit missing
   those required submission artifacts.
5. Production deploys the runtime code from `C` (identical to `D`) only after release-owner
   approval. Any code/config change after `C` invalidates the affected evidence: create a new
   candidate and rerun the affected checks; never leave stale `PASS` rows. Post-release runtime
   changes require a new release candidate and the same process.

`PASS` means the check ran for the exact candidate SHA identified in section 2 and met its
pass condition, with evidence recorded. Other allowed values are `FAIL`, `NOT RUN`, `BLOCKED`,
and `NOT AVAILABLE` as defined in `docs/agentic-app-verification.md`. `WAIVED` is not a run
result: it records an explicit written release-owner decision that removed an original
requirement, and it never substitutes for a `PASS` of the approved replacement gate. A row
pre-filled with `NOT RUN` or `NOT AVAILABLE` in this template is not a result for any
candidate.

## 2. Release identity

| Field | Value |
| --- | --- |
| Verified candidate commit (`C`, full 40-char SHA) | `6c0e55033f4f5c656ea2059ece1fea8e75a27dc3` (2026-12-25: `Fix task-status widget registration and status rendering`; 8 files, +215/−67, including tests) |
| Evidence/release-metadata record commit (`D`, full 40-char SHA) | pending — not yet committed (the documentation/evidence updates are currently in the working tree) |
| Release version | `0.2.0` |
| Changelog entry | `CHANGELOG.md` in the working tree records `C`'s full SHA for the pending evidence/release-metadata commit `D`; the entry was not changed in `C` |
| Release tag (annotated, points to `D`) | not created; pending `D` (`vX.Y.Z` is a Git ref, not a committed file) |
| Bootcamp submission tag (`step-18-done`) target | not created; pending final submission commit (`D` or later documentation/evidence-only closure commit with required learner artifacts) |
| Release date/time (UTC) | not set; release date not yet confirmed |
| Previous production commit / Cloudflare version ID | none — first production release; production not deployed; no previous production version exists to roll back to |
| Approved plan reference (path/URL/issue) | none approved — no approved release plan recorded; DRAFT release plan at [`RELEASE_PLAN.md`](RELEASE_PLAN.md) (not approved) |
| `REVIEW.md` status and approval reference | DRAFT — awaiting release-owner approval; no approval recorded |
| Staging URL | `https://learn-mcp-step-18-staging.learn-mcp-steps.workers.dev/mcp` |
| Staging Cloudflare Worker version ID | `94785654-12db-4135-87cd-55afc0ee6fdb` (version number 10) served at 100% by Cloudflare deployment `6cf6a717-486e-48d1-ac9e-1463db12574f`, created `2026-12-25T07:21:05.831432Z`; independently verified from the Cloudflare API for candidate `C`. The prior staging deployment `3a200083-970b-4418-8a64-36860d549761` served pre-`C` commit `999959bff78240f3843f5d7fbbdd28270aec2c31` as version `32f2dde9-42d7-4c15-a36d-dc0acbcac045`. |
| Staging deployment / CI run reference | CI run https://github.com/mahnooransari78/learn-mcp/actions/runs/51746284404 (run #10, attempt 1, `head_sha` `6c0e55033f4f5c656ea2059ece1fea8e75a27dc3`, created `2026-12-25T07:18:57Z`, updated `2026-12-25T07:21:49Z`, conclusion `success`). Jobs/steps (GitHub Actions API): `verify` step-17 job `159968611516` success; `verify` step-18 job `159968611739` success (typecheck, offline node tests, Worker tests, architecture; "Build the Worker (staging mode, no deploy)" skipped); `deploy-staging` job `159969214038` success (07:20:36–07:21:12Z); `eval-staging` job `159969562026` "Staging evaluation baseline (deterministic)" success (07:21:19–07:21:48Z); `deploy-production` job `159969818394` skipped. GitHub job-log endpoint returned HTTP 403 unauthenticated, so exact CI log lines/counts were not read for run #10. Staging deployment/version were independently verified through the Cloudflare API. |
| Production Worker / target version ID (if applicable) | `learn-mcp-step-18-production` / not deployed (no production version ID; `deploy-production` job id `159969818394` was skipped in run #10) |
| Verification started (UTC) | CI evidence window `2026-12-25T07:18:57Z`–`07:21:49Z`; local read-only reruns `2026-12-25T11:22:02Z`–`11:26:15Z`; fresh limited claude.ai browser check (read-only oracle prompts; separate owner-approved staging report write disclosed in section 4; owner decision 2026-12-26) on `2026-12-25` after the `07:21Z` deployment; record incomplete |
| Verification completed (UTC) | not complete — full manual cross-client pass, live staging `tools/list` comparison and reviewer catalogue review, reviewer spot-check, open findings `R-001`-`R-005`, approved release plan/rollout plan, and approvals remain open (Oracle comparison recorded `PASS` for `C`; F-001 closed for `C`, shared production enterprise database `WAIVED`, first-release no-rollback limitation accepted, and tainted branch retained by owner decisions 2026-12-26; see remaining gates in [`RELEASE_PLAN.md`](RELEASE_PLAN.md)) |
| Verified by | not recorded |
| Reviewed by | not recorded |

### 2.1 Production provisioning and deployment status for candidate `C` (recorded; not deployed)

This records the production provisioning completed in the approved setup session before `C`
was committed; it is not a production deployment and does not approve production. No secret
values or connection strings are recorded.

- **Diff and candidate changes:** candidate `C` (`6c0e55033f4f5c656ea2059ece1fea8e75a27dc3`) adds the task-status
  widget registration/status fix on top of pre-`C` commit `999959bff78240f3843f5d7fbbdd28270aec2c31`
  (8 files, +215/−67: `package.json`, `src/tools/get-report-status.ts`,
  `src/tools/start-sales-report.ts`, `test/registration.worker.test.ts`,
  `test/report-tool-handlers.test.ts`, new `test/task-status-widget.test.ts`, new
  `widgets/src/lib/task-status.ts`, and `widgets/src/task-status.tsx`). Between
  `ebf316f85c7e5a3bcb323d55f8985eb7dbf3b496` and `999959b`, only the three production resource IDs in
  `step-18-deploy-and-test/config/environments.ts` changed (3 insertions, 3 deletions):
  D1 `c7584e49-664a-4f87-a976-8029f972956c` (`learn-mcp-step-18-auth-production`), KV
  `95dd7ef429c44e3a83e28473f8cf86a1` (`learn-mcp-step-18-production-settings`), and
  Hyperdrive `5f153fd7e58e4872bed48fbafc8b7701` (`learn-mcp-step-18-hd-production`). No
  migrations, dependencies or CI workflow changes are in `C`.
- **Provisioned production resources:** production D1
  `learn-mcp-step-18-auth-production` (`c7584e49-664a-4f87-a976-8029f972956c`, 3 auth
  migrations), production KV `learn-mcp-step-18-production-settings`
  (`95dd7ef429c44e3a83e28473f8cf86a1`), production Hyperdrive
  `learn-mcp-step-18-hd-production` (`5f153fd7e58e4872bed48fbafc8b7701`; pooled branch host
  `ep-floral-haze-bdvg3dg1-pooler.c-8.us-east-2.aws.neon.tech`, `app_connector`, query
  caching disabled), and the four production queues `order-imports-step-18-production`,
  `order-imports-step-18-production-dlq`, `events-step-18-production`, and
  `events-step-18-production-dlq`.
- **Production database:** clean Neon branch `step-18-production`
  (`br-proud-wildflower-bdfzqh7c`) in project `cold-wind-32155811` (`learn-mcp-3`,
  `aws-us-east-2`, PostgreSQL 18) with 17 migrations applied, empty business tables, and
  forced row-level security. The `app_connector` password was rotated and its least-privilege
  role verified during provisioning; no password or connection string is recorded.
- **Production secrets:** GitHub `production` environment secrets `DEPLOY_DATABASE_URL`,
  `ENTERPRISE_APP_DATABASE_URL`, `BETTER_AUTH_SECRET`, and `MCP_CONFIRMATION_SECRET` were
  created/updated during provisioning; existing `CLOUDFLARE_ACCOUNT_ID` and
  `CLOUDFLARE_API_TOKEN` were left untouched, and `staging` secrets were left unchanged. No
  secret values are recorded. The production Worker has not been deployed, so no live
  production run has exercised these bindings.
- **Known production database limitation (`WAIVED`, owner decision 2026-12-26):**
  `ENTERPRISE_APP_DATABASE_URL` uses the same clean production branch/database
  (`step-18-production`, `br-proud-wildflower-bdfzqh7c`) as `DEPLOY_DATABASE_URL`; no separate
  production enterprise database/branch exists. The owner accepted this limitation as
  `WAIVED` on 2026-12-26; it is not verified separation and not `PASS`.
- **Tainted branch (retained, owner decision 2026-12-26):** the tainted branch
  `step-18-production-tainted` (`br-tiny-surf-bdw2mhsw`) still exists in the Neon project. It
  is quarantined, retained and not deleted; production configuration does not point at it.
- **No previous production version (limitation accepted, owner decision 2026-12-26):** this
  is the first production release. There is no previous production commit, Cloudflare version
  ID, or rollback target. The owner accepted this first-release no-rollback limitation with
  fix-forward recovery (or an owner-approved replacement version built under current
  production bindings) on 2026-12-26. The release plan and production rollout/rollback plan
  remain DRAFT/unapproved, and production is not deployed.
- **Production deployment and live route:** not performed and not verified. CI run #10's
  `deploy-production` job (`159969818394`) was skipped; no production version ID exists;
  production `/mcp` reachability and production health were not tested.
- **Deploy-target check:** local read-only
  `npm run check:deploy-target -- --mode production` passed on 2026-12-25
  (`11:25:46Z–11:25:54Z`, exit 0; host-only in-memory `DEPLOY_DATABASE_URL` supplied,
  no database URL or secret saved/printed): Hyperdrive `5f153fd7e58e4872bed48fbafc8b7701` and
  the expected database both use
  `ep-floral-haze-bdvg3dg1-pooler.c-8.us-east-2.aws.neon.tech`. This checks configured
  host/resource agreement, not a deployed production Worker or independent inspection of
  secret values.

## 3. Automated and script checks

Record the exact command, exact candidate SHA, UTC timestamp, result, and evidence location.
For any `FAIL` or `BLOCKED`, state the cause and finding ID. Do not record `PASS` from an
earlier commit or an unclean tree.

| ID | Check | Exact command (run from `step-18-deploy-and-test/`) | Candidate SHA | Run at (UTC) | Result | Evidence (log/CI link/output summary/artifact path) | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- |
| A1 | Typecheck | `npm run typecheck` | `6c0e55033f4f5c656ea2059ece1fea8e75a27dc3` | CI `2026-12-25T07:19:38Z–07:19:42Z`; local `2026-12-25T11:22:02Z–11:22:55Z` | `PASS` | CI run #10 https://github.com/mahnooransari78/learn-mcp/actions/runs/51746284404, job "Typecheck, tests and architecture (step 18)" (job id `159968611739`), step "Typecheck" completed/success; run `head_sha` = `6c0e55033f4f5c656ea2059ece1fea8e75a27dc3`. Local read-only rerun from `step-18-deploy-and-test/` at `HEAD` = `C` exited 0 (build widgets, build skills, Wrangler types, all `tsc` projects). | GitHub Actions jobs/steps API metadata plus local rerun. GitHub job-log endpoint returned HTTP 403 unauthenticated, so exact CI log lines were not read for run #10. |
| A2 | Offline Node tests | `npm run test:offline` | `6c0e55033f4f5c656ea2059ece1fea8e75a27dc3` | CI `2026-12-25T07:19:42Z–07:19:48Z`; local `2026-12-25T11:22:55Z–11:23:20Z` | `PASS` | CI run #10 job `159968611739`, step "Offline node tests (no database needed)" completed/success; run `head_sha` = `6c0e55033f4f5c656ea2059ece1fea8e75a27dc3`. Local rerun exit 0: 157 tests passed, 0 failed (includes new `test/task-status-widget.test.ts`). | Exact CI log counts were not read (job-log API 403); local test count recorded. |
| A3 | Worker tests (includes MCP catalogue, annotations, widget resource tests) | `npm run test:worker` | `6c0e55033f4f5c656ea2059ece1fea8e75a27dc3` | CI `2026-12-25T07:19:48Z–07:20:20Z`; local `2026-12-25T11:23:20Z–11:25:26Z` | `PASS` | CI run #10 job `159968611739`, step "Worker tests" completed/success; run `head_sha` = `6c0e55033f4f5c656ea2059ece1fea8e75a27dc3`. Local rerun exit 0: 16 test files passed, 123 tests passed, including the updated `test/registration.worker.test.ts` expecting `task-status` widget metadata on both report tools. | Exact CI log lines were not read (job-log API 403); local counts recorded. |
| A4 | Architecture guard (9 checks) | `bash scripts/check-architecture.sh` | `6c0e55033f4f5c656ea2059ece1fea8e75a27dc3` | CI `2026-12-25T07:20:20Z`; local `2026-12-25T11:26:10Z–11:26:15Z` | `PASS` | CI run #10 job `159968611739`, step "Architecture checks" completed/success; run `head_sha` = `6c0e55033f4f5c656ea2059ece1fea8e75a27dc3`. Local rerun exit 0: all architecture checks passed (9 checks, including no deprecated `McpAgent`, `createMcpHandler`, no cross-step imports, no `nodejs_compat`, no hard-coded account ID, logs/traces enabled, no tracked `.dev.vars`, no secret-looking literals, transaction-local `set_config`). | CI log lines not read (403); local architecture output observed. Exact CI command is `bash scripts/check-architecture.sh`. |
| A5 | Eval cases vs committed tool snapshot | `npm run evals:dry -- --tools-file evals/tools.snapshot.json` | `6c0e55033f4f5c656ea2059ece1fea8e75a27dc3` | CI `2026-12-25T07:21:42Z`; local `2026-12-25T11:25:26Z–11:25:28Z` | `PASS` | CI run #10 job "Staging evaluation baseline (deterministic)" (job id `159969562026`), step "Validate eval cases against the tool snapshot (deterministic, no Anthropic key)" completed/success; run `head_sha` = `6c0e55033f4f5c656ea2059ece1fea8e75a27dc3`. Local rerun exit 0 output: Eval set 30 cases (1.0.0); selected 30 cases; connector run 9 read-only cases; 31 tools from `tools/list`; 17 read-only tools available to the connector; no Claude API request; "Validation passed." | Deterministic snapshot dry run passed for `C`. This is not a live staging `tools/list` comparison and not an LLM result; live staging `tools/list` comparison, snapshot diff/hash review and reviewer catalogue review remain `NOT RUN` (section 5 and section 6 component 3). |
| A6 | Widget build | `npm run build:widgets` (CI also runs `npm run build:skills`) | `6c0e55033f4f5c656ea2059ece1fea8e75a27dc3` | CI `2026-12-25T07:20:58Z`; local typecheck build runs `11:22:02Z–11:22:55Z` | `PASS` | CI run #10 job "Deploy staging" (job id `159969214038`), step "Build widgets and skills" completed/success (`npm run build:widgets && npm run build:skills`); run `head_sha` = `6c0e55033f4f5c656ea2059ece1fea8e75a27dc3`; local `npm run typecheck` also rebuilt widgets and skills and exited 0. | `scripts/build-widgets.mjs` throws on external-URL matches in the checked generated tags, so the successful build includes that guard; exact CI log lines not read (403). |
| A7 | Retrieval evaluation (deterministic baseline, staging) | `npm run eval:retrieval` with staging database connection from CI secrets | `6c0e55033f4f5c656ea2059ece1fea8e75a27dc3` | CI `2026-12-25T07:21:42Z–07:21:46Z` | `PASS` | CI run #10 job `159969562026`, steps "Require the staging evaluation database secret" and "Run deterministic retrieval eval baseline against staging" completed/success; run `head_sha` = `6c0e55033f4f5c656ea2059ece1fea8e75a27dc3`; optional LLM step skipped at `07:21:46Z`. Step success means the gating retrieval command exited 0 against the staging database context supplied by CI secrets. | Exact retrieval metric lines were not read because the GitHub job-log endpoint returned HTTP 403 unauthenticated; do not invent CI log text. Local `evals:dry` (A5) passed; A7 itself ran only in CI. The deterministic retrieval eval validates retrieval logic and abstention, not real-embedding quality; it is not an oracle comparison. |
| A8 | Cross-tenant / RLS database tests against staging | `npx tsx --env-file-if-exists=.dev.vars --import ./test/dns-retry.ts --test --test-concurrency=1 tests/tenancy/cross-tenant.test.ts tests/tenancy/invariants.test.ts test/tenant-isolation.test.ts test/rls-matrix.test.ts test/search-isolation.test.ts` with staging connector-role env | — | — | `NOT RUN` | — | This database-dependent suite was not run against staging for `C`; it is not a Step 18 release gate and must not be recorded as `PASS`. The manual tenant-safety and oracle row 7 evidence are recorded separately in sections 4, 6 and 7. |
| A9 | Deploy target — staging | `npm run check:deploy-target -- --mode staging` | `6c0e55033f4f5c656ea2059ece1fea8e75a27dc3` | CI `2026-12-25T07:20:56Z–07:20:58Z`; local `2026-12-25T11:25:28Z–11:25:46Z` | `PASS` | CI run #10 job `159969214038`, step "Check deploy target (staging)" completed/success; run `head_sha` = `6c0e55033f4f5c656ea2059ece1fea8e75a27dc3`. Local rerun exit 0; both outputs report `learn-mcp-step-18@0.2.0`; Hyperdrive `2389da9e57cf4139bf0e10101c1bb6ed` (staging) and the expected database both use `ep-silent-math-bdse5pxd-pooler.c-8.us-east-2.aws.neon.tech` (host-only; no connection string). | Records the script output for `C`; no separate independent verification of staging resource or secret distinctness is claimed. Owner decision 2026-12-21 accepts HTTPS `workers.dev` host. |
| A10 | Deploy target — production (if deploying production) | `npm run check:deploy-target -- --mode production` | `6c0e55033f4f5c656ea2059ece1fea8e75a27dc3` | `2026-12-25T11:25:46Z–11:25:54Z` | `PASS` | Local read-only run from `step-18-deploy-and-test/` at `HEAD` = `C` (`6c0e550`), exit 0; output: `learn-mcp-step-18@0.2.0`; Hyperdrive `5f153fd7e58e4872bed48fbafc8b7701` (production) and the expected database both use `ep-floral-haze-bdvg3dg1-pooler.c-8.us-east-2.aws.neon.tech`. Supplied a host-only in-memory `DEPLOY_DATABASE_URL` for the hostname check; no database URL or secret saved/printed. | Local check (not CI; production CI job skipped). It validates the configured production target and host match; it does not deploy production, prove secret values, or verify production `/mcp` reachability. Production provisioning is recorded in section 2.1; the shared production enterprise database limitation is `WAIVED` by owner decision 2026-12-26 (accepted, not verified separation). |
| A11 | CI run (`verify-step-18`, `deploy-staging`, `eval-staging`) for exact SHA | `.github/workflows/ci.yml` run link | `6c0e55033f4f5c656ea2059ece1fea8e75a27dc3` | `2026-12-25T07:18:57Z–07:21:49Z` | `PASS` | CI run #10 https://github.com/mahnooransari78/learn-mcp/actions/runs/51746284404 (run 10, attempt 1, conclusion `success`, `head_sha` = `6c0e55033f4f5c656ea2059ece1fea8e75a27dc3`, created `2026-12-25T07:18:57Z`, updated `2026-12-25T07:21:49Z`): step-17 job `159968611516` success; step-18 job `159968611739` success (typecheck, offline node tests, Worker tests, architecture; "Build the Worker (staging mode, no deploy)" skipped); `deploy-staging` job `159969214038` success (`07:20:36Z–07:21:12Z`; check deploy target, build widgets/skills, build Worker once, write staging secrets, deploy prebuilt Worker all success); `eval-staging` job `159969562026` "Staging evaluation baseline (deterministic)" success (`07:21:19Z–07:21:48Z`; database secret required, deterministic snapshot validation and deterministic retrieval eval steps success, optional LLM step skipped); `deploy-production` job `159969818394` was **skipped**. Cloudflare API independently shows deployment `6cf6a717-486e-48d1-ac9e-1463db12574f` created `2026-12-25T07:21:05.831432Z` serving version `94785654-12db-4135-87cd-55afc0ee6fdb` (version number 10) at 100%, matching staging URL `https://learn-mcp-step-18-staging.learn-mcp-steps.workers.dev`. | Proves staging deployment and deterministic `eval-staging` job success for `C` through GitHub Actions job/step metadata and Cloudflare API version/deployment metadata. Exact CI job-log lines were not read (GitHub job-log endpoint HTTP 403 unauthenticated); local read-only checks provide A1–A6 outputs. Production was not deployed (expected for push CI). Automatic staging deployment is not approved production release (I-1/I-2); CI does not enforce reviewer review, manual gates, or the Oracle comparison. |
| A12 | Paid LLM tool-selection evals (original Step 18 requirement waived by owner decision 2026-12-21) | Optional `npm run evals` and optional CI LLM step (record `--part`/`--only` if used) | — | — | `WAIVED` | | Owner decision waives the paid Anthropic LLM evaluation gate; `ANTHROPIC_API_KEY`, `EVAL_MCP_TOKEN`, and `STAGING_MCP_URL` are not required for release. Deterministic `eval-staging` (A5, A7, A11) remains mandatory and fail-closed. Optional LLM runs, if any, are supplementary only with candidate SHA, staging URL/version, model, and case totals recorded separately; they are not an oracle comparison and do not gate release. |
| A13 | Automated browser verification | — | — | — | `NOT AVAILABLE` | No browser automation exists in this repository | Use manual rows in section 4 |
| A14 | Oracle comparison (course procedure; 12-row staging comparison for candidate `C`; owner's 12 unchanged oracle answers) | Follow `docs/agentic-app-verification.md` (course procedure); read-only app-side prompts in staging and compare each tool result and widget/text output with the owner's unchanged oracle answer under the section 6 match rule | `6c0e55033f4f5c656ea2059ece1fea8e75a27dc3` | 2026-12-25 (rows 1–6, 8–12 fresh `C` claude.ai check); 2026-12-26 (row 7 owner-reported on `C`, staging, second company in ChatGPT and claude.ai) | `PASS` (12/12 rows meet match rule) | Section 6 ("Oracle comparison for C") | Rows 1–6 and 8–12 were observed fresh on `C` in the 2026-12-25 claude.ai browser check; row 7 is owner-reported on `C` at staging signed in as Company B, with no data of Company A `qysVUeo2lfjpJNWacpsEDAf4XPXD064F` visible (including its 2026 sales orders), in ChatGPT and claude.ai, and was not independently observed by the assistant. This is the sole oracle-verification gate. |

## 4. Manual browser and client verification

Procedure: `evals/manual-test-plan.md` (31 tools and 4 widgets). Record results in
`evals/manual-pass.md` and summarize the exact candidate/staging evidence here. Use staging,
never production.

**Environment and accounts used**

The project owner confirms the manual browser/client verification was run. Results below record
the supporting commit where written records in `evals/manual-pass.md`,
`evals/manual-test-plan.md`, CI/tests or browser records exist; `PASS (owner-reported)`
records a result supported only by the project owner's report. Commit labels used here:
`0cce94d` = `0cce94dd4eccf363efe53fba361cfcd880b4d4ab` (earlier partial claude.ai T-cases),
`7eb1f4e` = `7eb1f4ec9889c2f682c058e7adf4027ee070f8b0` (complete claude.ai and ChatGPT
T01–T31 records, confirmations, member role checks, orders-table/order-form widgets),
`ebf316f` = `ebf316f85c7e5a3bcb323d55f8985eb7dbf3b496` (report-lifecycle and sales-chart
widget records), and `C`/`6c0e550` = `6c0e55033f4f5c656ea2059ece1fea8e75a27dc3` (fresh
limited 2026-12-25 claude.ai browser check and owner-reported oracle row 7 tenant-isolation
check). Claude Desktop checks were not run and are `WAIVED` by owner decision (no Claude
Desktop records exist; all Desktop boxes remain unticked).

On 2026-12-25, after `C` was deployed to staging, a fresh limited claude.ai browser check was
run: read-only prompts reran app-side responses for oracle rows 1–6 and 8–12 and checked the
`task-status` widget for reports `df1d0f51-469e-41a9-8860-a2c5313ce8cf` and
`4df2f14f-5df1-4ede-82a7-8cf69cb8cff2` (see "Browser check for C" below and section 6). Row 7
(Company B cross-tenant check) was not rerun in that Company A admin session; the owner
reported row 7 on candidate `C` at staging signed in as a second company (Company B) in
ChatGPT and claude.ai: no data of company `qysVUeo2lfjpJNWacpsEDAf4XPXD064F` was visible,
including its 2026 sales orders (owner-reported; not independently observed by the
assistant). Separately, report `4df2f14f-5df1-4ede-82a7-8cf69cb8cff2`
was created and later published in staging through the normal claude.ai approval flow; the
release owner confirmed on 2026-12-26 that the report was approved by the owner (recorded
owner decision for candidate `C`). It was not undone and is disclosed below; it is a staging
data change, not a code/config change or release approval. Ten screenshots in `verification/screenshots/` named
`999959b-claudeai-*.png` were captured earlier on 2026-12-25 (05:23–06:02Z), before `C`
deployed at 07:21Z; they are evidence for pre-`C` commit `999959b` (version
`32f2dde9-42d7-4c15-a36d-dc0acbcac045`), not for `C`. The older manual records in
`evals/manual-pass.md` and `evals/manual-test-plan.md` remain labelled to their own commits
(`0cce94dd4eccf363efe53fba361cfcd880b4d4ab`, `7eb1f4ec9889c2f682c058e7adf4027ee070f8b0`, and
`ebf316f85c7e5a3bcb323d55f8985eb7dbf3b496`); the Client results table states the supporting
commit for each recorded result.

| Field | Value |
| --- | --- |
| Candidate SHA deployed to staging | `6c0e55033f4f5c656ea2059ece1fea8e75a27dc3` |
| Staging URL / Worker version ID | `https://learn-mcp-step-18-staging.learn-mcp-steps.workers.dev/mcp` / `94785654-12db-4135-87cd-55afc0ee6fdb` (Cloudflare deployment `6cf6a717-486e-48d1-ac9e-1463db12574f`) |
| Test company / org ID | Company A `qysVUeo2lfjpJNWacpsEDAf4XPXD064F` used in `0cce94d`, `7eb1f4e`, `ebf316f` records and the fresh 2026-12-25 `C` claude.ai browser check; Company B `Gjrr5jFjyheNfSyLRSsXUNZSLI2mdpAh` used for owner-reported oracle row 7 on `C` (2026-12-26) |
| Admin account role/identifier | Admin role confirmed for `7eb1f4e` records and by smoke prompt in the fresh `C` claude.ai browser check; exact admin account identifier not recorded (do not record password/token) |
| Member account role/identifier | `member-test-1223@example.com` recorded for `7eb1f4e` claude.ai/ChatGPT member checks (no password/token recorded); member account not separately captured in the fresh `C` browser check |
| Date/time of manual pass (UTC) | Written records: `7eb1f4e` 2026-12-23 (UTC time not captured); `0cce94d` and `ebf316f` dates not captured; fresh `C` limited claude.ai browser check 2026-12-25 after the `07:21Z` staging deployment (exact screenshot capture times not recorded; read-only oracle prompts plus separate owner-approved staging report write disclosed below); owner-reported row 7 and written-record confirmations 2026-12-26; pre-`C` `999959b` screenshots 2026-12-25 05:23–06:02Z |
| Client versions / plans (if visible) | claude.ai web (Free plan; model Sonnet 5.6 Medium) in Chrome for the fresh `C` browser check; earlier records and ChatGPT/Claude Desktop versions not captured (Claude Desktop checks waived) |
| Evidence paths (screenshots/recordings) | Fresh sanitized `C` screenshots: `verification/screenshots/6c0e550-claudeai-task-status-confirmation.png`, `6c0e550-claudeai-task-status-working.png`, `6c0e550-claudeai-task-status-get-report-status.png`; pre-`C` `999959b` screenshots: `verification/screenshots/999959b-claudeai-*.png` (10 files, not `C` evidence); written records in `evals/manual-pass.md` and `evals/manual-test-plan.md` for `0cce94d`, `7eb1f4e` and `ebf316f` (screenshots not captured for those records) |

**Client results**

Manual browser/client verification was confirmed run by the project owner. Cells use `PASS`
with the supporting commit where `evals/manual-pass.md`, `evals/manual-test-plan.md`, CI,
tests or browser records support the result; `PASS (owner-reported)` where only the project
owner's report supports it (written detail not captured); and `WAIVED` for Claude Desktop
(owner decision: no Claude Desktop results exist and all Desktop boxes remain unticked).
`NOT RUN` items not covered by any record are listed after the table.

| Surface / case group | claude.ai | Claude Desktop | ChatGPT | Evidence / notes |
| --- | --- | --- | --- | --- |
| OAuth sign-in, connection, company selection, `list_my_companies` (T01) | `PASS` (`7eb1f4e`; fresh `C` smoke observed 2026-12-25) | `WAIVED` | `PASS` (`7eb1f4e`) | T01 PASS in claude.ai (`0cce94d`, rerun `7eb1f4e`) and ChatGPT (`7eb1f4e`); ChatGPT connect/setup PASS supplied (`7eb1f4e`). The fresh `C` claude.ai browser session (2026-12-25) signed in with the staging connector and a smoke prompt returned Company A `qysVUeo2lfjpJNWacpsEDAf4XPXD064F` and role `admin`; no credentials/token recorded. The claude.ai connect/setup checklist box is unticked in `evals/manual-test-plan.md`. |
| Full manual test plan T01–T31 (or state exact affected subset approved by owner) | `PASS` (`7eb1f4e`; T01–T31, T24/T29 retest) | `WAIVED` | `PASS` (`7eb1f4e`; T01–T31) | `evals/manual-pass.md` records claude.ai T01–T31 PASS on `7eb1f4e` (T24/T29 after retest; earlier `0cce94d` PARTIAL rows kept as history) and ChatGPT T01–T31 PASS supplied/rerun on `7eb1f4e`. The fresh `C` 2026-12-25 claude.ai browser check covered only oracle rows 1–6 and 8–12; full T01–T31 was not rerun fresh on `C`. |
| `orders-table` widget (`list_orders`; Load more) | `PASS` (`7eb1f4e` W01; fresh `C` limited states observed) | `WAIVED` | `PASS` (`7eb1f4e` W01 fallback) | claude.ai W01 PASS `7eb1f4e` (rendered, data matches `list_orders`, Load more works); ChatGPT W01 PASS `7eb1f4e` (display/fallback verified). Fresh `C` claude.ai check (2026-12-25; read-only oracle prompts; separate owner-approved staging report write disclosed below): 2030 empty Orders table (0 orders) and 23 December 2026 Orders table (9 orders, total 11,299.66). The 2024 range and 20→40 Load more screenshots are pre-`C` `999959b` evidence only, not `C` evidence. |
| `sales-chart` widget (`get_sales_summary`) | `PASS` (`ebf316f` W02 all claude.ai criteria; fresh `C` limited states observed) | `WAIVED` | `PASS (owner-reported)` (`ebf316f` values; ChatGPT fallback owner-confirmed) | claude.ai W02 PASS `ebf316f` (titles "Revenue by month/product/customer", every row bar/value/order-or-quantity detail, totals, chronological months, exact empty message "No sales data matched those filters.", no external network requests; screenshots not captured). Fresh `C` claude.ai check 2026-12-25 observed 2026 month chart (Nov 999.99, 1 order; Dec 11,829.64, 11 orders; total 12,829.63), 2026 product chart (7 products; top three Laptop 10,999.89, Microwave 599.96, Tablet 499.99; total 12,829.63), 2026 customer text/top customer Carol Davis 10,319.84 (3 orders), and 2030 empty product chart ("0 products · 0.00 total", "No sales data matched those filters."). ChatGPT `ebf316f` record has owner-reported 2026 month/product/customer values and 2030 empty chart; fallback criteria are not itemized in the written record, so marked owner-reported. The pre-`C` `999959b` 2024 month screenshot is not `C` evidence. |
| `order-form` widget (`show_order_form`; submit calls `create_order`) | `PASS` (`7eb1f4e` W03) | `WAIVED` | `PASS` (`7eb1f4e` W03 fallback) | claude.ai W03 PASS `7eb1f4e` (rendered, validation and submit/create-another flow verified); ChatGPT W03 PASS `7eb1f4e` (fallback verified; no save until `create_order`). No fresh `C` order-form interaction was exercised; the pre-`C` `999959b-claudeai-order-form.png` screenshot is not `C` evidence. |
| `task-status` widget / task status text (`start_sales_report`, `get_report_status`) | `PASS (owner-reported)` (fresh `C` widget states observed; W04 remaining criteria owner-confirmed) | `WAIVED` | `PASS` (`7eb1f4e` T23 text status); W04 fallback `PASS (owner-reported)` | claude.ai: fresh `C` 2026-12-25 check observed the `task-status` widget rendering for `get_report_status` on published report `df1d0f51-469e-41a9-8860-a2c5313ce8cf` (report ID/year, 260 orders, revenue 76,471.70, best month 2024-03 9,951.37, 21 top products, 5 top customers, "Published after approval") and "Working"/awaiting-admin-approval states of `4df2f14f`; the confirmation step showed "Waiting for the tool result..." (Minor `M-001`, section 9). Earlier `7eb1f4e` T23 records the widget appearing and `ebf316f` records claude.ai progress bar and published report status. W04 checklist boxes remain unticked (queued/failed/cancelled/refused/expired/no-data states and full progress fields not itemized in written records), so remaining criteria are owner-reported. ChatGPT T23 PASS recorded on `7eb1f4e`; W04 fallback criteria are owner-reported. The pre-`C` `999959b` text-only screenshot is not `C` evidence. |
| Confirmation before writes/destructive actions (elicitation or two-call fallback) | `PASS` (`7eb1f4e`) | `WAIVED` | `PASS` (`7eb1f4e`) | `evals/manual-test-plan.md` confirmations boxes are ticked for claude.ai and ChatGPT on `7eb1f4e`: all 10 confirmation tools verified (claude.ai cancel leaves data unchanged; ChatGPT asks before writing via form/fallback and cancel leaves data unchanged); `evals/manual-pass.md` records cancel/wrong-word and correct-word results. Fresh `C` check displayed the `start_sales_report` confirmation step without confirming and without starting a report; a separate normal approval flow published owner-approved staging report `4df2f14f` during the 2026-12-25 session (owner decision 2026-12-26; disclosed below). |
| Admin success and member refusal (clear 403, no leak) | `PASS` (`7eb1f4e`) | `WAIVED` | `PASS` (`7eb1f4e`) | claude.ai: T04/T08/T09/T20/T24–T31 member checks recorded on `7eb1f4e` (T24/T29 retested with admin and member accounts; T24 member refusal admin-only/permission; T29 member refusal did not repeat the client secret; real-provider success path not exercised); the claude.ai member role-check box remains unticked in `evals/manual-test-plan.md`. ChatGPT: member role-check PASS for all 12 admin-only tools as supplied on `7eb1f4e`, plus T04/T08/T09/T20/T24–T31 member checks. |
| Tenant safety (no other company data, no switch-company tool, no tenant ID arguments) | `PASS (owner-reported)` (`6c0e550` oracle row 7) | `WAIVED` | `PASS (owner-reported)` (`6c0e550` oracle row 7) | Owner-reported on `C` at staging on 2026-12-26 signed in as Company B `Gjrr5jFjyheNfSyLRSsXUNZSLI2mdpAh` in ChatGPT and claude.ai: no data of Company A `qysVUeo2lfjpJNWacpsEDAf4XPXD064F` was visible, including its 2026 sales orders (oracle row 7; not independently observed by the assistant). Earlier `7eb1f4e` claude.ai check also recorded no my-company data visible (Company B ID recorded; individual spot-check prompts not recorded). No switch-company tool and no tenant-ID tool inputs are also covered by the automated tool-catalogue test for `C` (section 5). Full per-item tenant-safety spot checks and database-dependent A8 remain `NOT RUN` (listed below). |
| Semantic search citations/abstention (`search_sales_policy`, `find_products`) | `PASS` (`7eb1f4e`) | `WAIVED` | `PASS` (`7eb1f4e`) | T10 `search_sales_policy` and T11 `find_products` PASS on `7eb1f4e` in claude.ai and ChatGPT (canonical cases 17 and 18 also pass in the 30-case record; earlier `0cce94d` T10/T11 rows are labeled to that commit). Citations/abstention verified per record; no fresh `C` semantic check was recorded. |
| Events (`list_recent_events` and next steps) | `PASS` (`7eb1f4e` T14) | `WAIVED` | `PASS` (`7eb1f4e` T14) | T14 `list_recent_events` PASS on `7eb1f4e` in claude.ai (order.created event, Alice Johnson, 199.90, order `386c2206-3a1b-4d20-b254-31640d3ec10f`) and ChatGPT (supplied PASS on `7eb1f4e`); earlier `0cce94d` T14 FAIL (queue routing bug) is kept as history in `evals/manual-pass.md`, and F-001 is closed for `C` by owner decision 2026-12-26. |
| Failure log / follow-ups | `PASS (owner-reported)` | `WAIVED` | `PASS (owner-reported)` | The failure log in `evals/manual-pass.md` contains only historical earlier-commit/Step 17 rows (15, T14); no fresh `C` failure row was recorded. Minor `M-001` ("Waiting for the tool result..." in the `C` confirmation step) remains open and is tracked in section 9. Owner confirms the manual checks were run. |

**Not run and remaining gaps:** the full per-item tenant-safety spot checks in
`evals/manual-test-plan.md` (all individual Company B boxes: `list_my_companies` returns
Company B; company settings/orders/summary/policy/events return only Company B data;
company members only Company B; no `org_id`/`user_id` arguments; audit log isolation) are
`NOT RUN`; only owner-reported oracle row 7 in ChatGPT and claude.ai is recorded. Claude
Desktop checks are `WAIVED` (not run; all Desktop boxes remain unticked). The
database-dependent cross-tenant/RLS suite A8 is `NOT RUN` (not a Step 18 release gate; never
recorded as `PASS`). Live staging `tools/list` comparison is `BLOCKED` (HTTP 401; no staging
OAuth token found; creating one would mutate staging) and snapshot drift is Blocking `R-005`
(section 5 and `REVIEW.md`). Independent reviewer spot-check/sign-off is not recorded; no
automated browser check exists (A13 remains `NOT AVAILABLE`).

### Browser check for C (fresh 2026-12-25 check; read-only oracle prompts, plus disclosed owner-approved staging report write)

Staging only: candidate `C` (`6c0e55033f4f5c656ea2059ece1fea8e75a27dc3`), staging URL
`https://learn-mcp-step-18-staging.learn-mcp-steps.workers.dev/mcp`, staging Worker version
`94785654-12db-4135-87cd-55afc0ee6fdb` (Cloudflare deployment
`6cf6a717-486e-48d1-ac9e-1463db12574f`, 100%), Neon branch `step-18-staging`, Company A
`qysVUeo2lfjpJNWacpsEDAf4XPXD064F`, and Company B `Gjrr5jFjyheNfSyLRSsXUNZSLI2mdpAh` (not used
in this fresh session).

**Run on 2026-12-25 after the 07:21Z staging deployment, in claude.ai web (Chrome, Free plan,
model Sonnet 5.6 Medium) with the staging connector "Learn-mcp-steps MCP" enabled, using
`chrome-devtools-mcp` from the user's global OpenCode configuration and a separate Chrome
profile.** The user signed in herself; no password, token, or secret was requested, typed, or
recorded. A smoke prompt returned Company A and role `admin`. The oracle prompts were read-only.
**A disclosed owner-approved staging report write did occur during the same 2026-12-25 staging
session (report `4df2f14f` was started and later published through the normal claude.ai
confirmation flow; disclosed below). It was not undone and does not approve the release.** On
2026-12-26 the release owner confirmed that the report was approved by the owner; it is a
staging data change, not a code or configuration change. The three fresh screenshots are
sanitized hidden-sidebar views under `step-18-deploy-and-test/verification/screenshots/`:
emails, sidebar/account names, private chat titles and other private content were omitted
before copying. This is a manual browser check, not an automated browser check added to the
repository; row A13 remains `NOT AVAILABLE`. Do not sign in for the agent or record a password,
token, or secret.

**Fresh read-only oracle prompts for `C` (2026-12-25).** Oracle rows 1–6 and 8–12 were
rerun with read-only prompts; exact outputs are recorded in section 6 ("Oracle comparison for C"). Row 7
(Company B checking no Company A data) was not rerun in this Company A admin session; the
owner reported row 7 on candidate `C` at staging signed in as Company B in ChatGPT and
claude.ai: no data of company `qysVUeo2lfjpJNWacpsEDAf4XPXD064F` was visible, including its
2026 sales orders (owner-reported, 2026-12-26; not independently observed by the assistant). Summary:

- Rows 1–2 (2026 total and month chart): text "So far in 2026 you have 12 orders with
  12,829.63 in total sales." and "The chart above shows sales in only two months of 2026.";
  `Revenue by month` showed 2 months, total `12,829.63`, Nov `999.99` (1 order), Dec
  `11,829.64` (11 orders).
- Row 3 (2026 top products): top three Laptop `10,999.89`, Microwave `599.96`, Tablet
  `499.99`; `Revenue by product` also showed Blender `419.93`, Pen Set `219.89`, Mouse `59.98`,
  USB Hub `29.99`; 7 products, total `12,829.63`.
- Row 4 (2026 top customer): text "Carol Davis spent the most with you in 2026: 10,319.84
  across 3 orders, about 80% of the year's sales so far."; earlier pre-`C` customer-chart
  screenshot showed Carol Davis `10,319.84` (3 orders), total `12,829.63`.
- Row 5 (Nov 2026): `999.99` from 1 order.
- Row 6 (2030 sales): "There are no sales recorded for 2030."; empty product chart
  "0 products · 0.00 total" and "No sales data matched those filters."
- Row 8 (2030 orders): empty Orders table (0 orders).
- Row 9 (2026 AOV): "1,069.14, based on 12 orders totalling 12,829.63."
- Row 10 (customers): "You have 5 customers with orders on record, across all years."
- Row 11 (2024 category breakdown): category table Electronics `33,848.38` (162 items), Home
  `24,098.16` (184), Office `18,525.16` (184), total `76,471.70` (530 items).
- Row 12 (orders on 23 December 2026): "9 orders for 23 December 2026, totalling 11,299.66.";
  Orders table showed rows including Carol Davis reference `PO-CLAUDEAI-01` `9,999.90`.

**Fresh `task-status` widget check for `C`.** `get_report_status` for published report
`df1d0f51-469e-41a9-8860-a2c5313ce8cf` rendered the `task-status` widget iframe in claude.ai
(accessible name "Stockroom report task status"): heading "Report
df1d0f51-469e-41a9-8860-a2c5313ce8cf — 2024"; "260 orders · revenue 76,471.70"; "Best month:
2024-03 (revenue 9,951.37)."; 21 top products (Laptop `16,999.83` … USB Hub `29.99`); 5 top
customers (Alice Johnson `36,118.94`, Eve Martinez `17,213.95`, David Wilson `12,658.95`, Carol
Davis `5,500.95`, Bob Smith `4,978.91`); and "Published after approval ..." (actor identifier
omitted). The assistant text said the report is finished and published, approved by a company
admin on 23 December 2026, with 260 orders and `76,471.70` revenue. This confirms the
`task-status` tool-definition registration and report-status mapping in `C` now render in
claude.ai for a published report.

Fresh screenshots:

- `6c0e550-claudeai-task-status-confirmation.png`: prompt "Start a full-year sales report for
  2024. Do not confirm it; I want to see the confirmation step first." showed the confirmation
  step with "Waiting for the tool result..." and the fallback explanation that no confirmation
  was given, so no report started and nothing changed. This display is tracked as Minor `M-001`.
- `6c0e550-claudeai-task-status-working.png`: `task-status` widget for report `4df2f14f...`
  showing "Working / just now".
- `6c0e550-claudeai-task-status-get-report-status.png`: `task-status` widget for report
  `4df2f14f...` showing "This report is waiting for a company admin to approve it before it can
  be published. Year: 2024" (captured before publication; private details omitted).

Queued, failed, cancelled, refused, expired and no-data states, full progress fields, and
Claude Desktop/ChatGPT coverage were not itemized in this fresh `C` browser check; the
project owner confirmed the manual checks were run, so the remaining `task-status` criteria
are recorded `PASS (owner-reported)` in the Client results table (earlier `7eb1f4e`/`ebf316f`
records remain labeled by commit). Claude Desktop is `WAIVED`; Minor `M-001` remains open in
section 9.

**Owner-approved staging data change during the 2026-12-25 session (disclosed, not undone; owner decision 2026-12-26).**
Report `4df2f14f-5df1-4ede-82a7-8cf69cb8cff2` exists under Company A in staging, created
`2026-12-25T08:54:15.303Z`, `published` at `2026-12-25T10:31:40.718Z`, orders `260/260`,
revenue `76,471.70`, summary present. claude.ai messages 13–16 show the normal approval flow:
"yes i aprove" did not approve the report; a later "confirm" produced "The 2024 report is
approved and published." The release owner confirmed on 2026-12-26 that the report was approved by the
owner; it was created and published during the verification session, was not undone, and is
recorded here as a disclosed owner-approved staging data change. It does not change
code/config or approve the release. Company A staging now has 272 orders, 5 customers and two
published reports (`df1d0f51`, `4df2f14f`).

**Why `df1d0f51` earlier appeared not found (corrected).** A read-only query on staging branch
`step-18-staging` confirms Company A report `df1d0f51-469e-41a9-8860-a2c5313ce8cf` exists,
`published`, created `2026-12-23T08:36:18.381Z`, published `2026-12-23T08:55:34.276Z`, orders
`260/260`, revenue `76,471.70`, summary present. An earlier local check returned 0 reports/not
found because `.dev.vars` `APP_DATABASE_URL` pointed at the development branch `step-18`, not
the staging branch `step-18-staging`. That was a database-branch mismatch in the check, not a
missing report or a server fault. Corrected in this record.

### Earlier pre-C browser check for 999959b (not evidence for C)

Staging only at the time of that earlier check: pre-`C` candidate `999959b`
(`999959bff78240f3843f5d7fbbdd28270aec2c31`), staging URL
`https://learn-mcp-step-18-staging.learn-mcp-steps.workers.dev/mcp`, staging Worker version
`32f2dde9-42d7-4c15-a36d-dc0acbcac045`, Neon branch `step-18-staging`, Company A
`qysVUeo2lfjpJNWacpsEDAf4XPXD064F`, and Company B `Gjrr5jFjyheNfSyLRSsXUNZSLI2mdpAh`.

**Captured on 2026-12-25 at 05:23–06:02Z (10:23–11:02 AM local), before `C` deployed at
07:18–07:21Z, in claude.ai web (Chrome, Free plan, model Sonnet 5.6 Medium) with the staging
connector "Learn-mcp-steps MCP" enabled, using `chrome-devtools-mcp` and a separate Chrome
profile.** These observations and screenshots are pre-`C` evidence for `999959b` / version
`32f2dde9-42d7-4c15-a36d-dc0acbcac045`, not evidence for `C`. Screenshots are hidden-sidebar
views under `step-18-deploy-and-test/verification/screenshots/` renamed `999959b-claudeai-*.png`.
No `PASS` is claimed.

Prompts below record the exact prompts typed and the claude.ai follow-ups or permission prompts
that appeared. `PARTIAL` means only the recorded state was observed; unshown states (for example
orders-table empty/loading states, other sales ranges, form validation/submit, or other task
states) and other clients remain unverified.

| Widget | Prompt | What was shown | Console errors | Failed network requests | Screenshot | Result |
| --- | --- | --- | --- | --- | --- | --- |
| `orders-table` (2024 range) | "Show me orders from 2024-09-01 to 2024-10-31 in a table." then claude.ai follow-up "Continue, using Learn-mcp-steps MCP" | "Orders" table with subtitle "9 orders, newest first. Names, references and notes are stored data, shown as text."; columns DATE, REFERENCE, CUSTOMER, LINES, TOTAL; 9 rows from Oct 30, 2024 `2024-10-01-999` Eve Martinez 2 139.97 to Sep 1, 2024 `2024-05-021` Eve Martinez 1 259.98; footer "Showing 9 orders."; no "Load more" (only 9 orders). | 1 error entry: 404 resource load, reported 6 times. | Favicon 404s from gstatic for learn-mcp-steps.workers.dev; claude.ai MCP proxy POSTs returned 200; one transient batch of claude.ai resource requests reported `net::ERR_INTERNET_DISCONNECTED` while `navigator.onLine` stayed true; no failed staging/MCP request seen. | `verification/screenshots/999959b-claudeai-orders-table.png` | `PARTIAL` — table, values and footer observed; paging and empty state not in this range. |
| `orders-table` (2024 full year, paging) | "Show me orders from 2024-01-01 to 2024-12-31 in a table."; claude.ai asked "Should I use it?"; replied "Yes, use it."; then clicked "Load more" | "Orders" table with columns DATE, REFERENCE, CUSTOMER, LINES, TOTAL; first page showed "Showing 20 orders." with "Load more"; after one click footer showed "Showing 40 orders." and "Load more" remained; 40 unique references (no duplicates); page 1 ended `2024-07-020` and the appended page began `2024-06-020`; all 40 rows remained in 2024. | 2 error entries: 404 resource load; warnings `[MCP] tool_approval_gate` (2) and `[MCP Apps]` handlers replaced (4). | 2 gstatic favicon 404s; all claude.ai toolbox MCP POSTs returned 200; no failed staging request seen. | `verification/screenshots/999959b-claudeai-orders-table-page1.png`, `verification/screenshots/999959b-claudeai-orders-table-page1-bottom.png`, `verification/screenshots/999959b-claudeai-orders-table-load-more.png` | `PARTIAL` — Load more appended the next page (20 to 40) with no duplicates and the 2024 range intact; loading state, further pages and empty state not captured. |
| `sales-chart` (2024 month) | "How did our sales go month by month in 2024? Show me the chart." then claude.ai follow-up "Continue, using Learn-mcp-steps MCP" | "Revenue by month", "10 months · 76,471.70 total"; chronological bars with values and order counts: Jan 2024 9,881.37 (31 orders); Feb 7,931.39 (30); Mar 9,951.37 (32); Apr 9,331.37 (31); May 9,281.35 (32); Jun 9,521.38 (31); Jul 9,181.29 (32); Aug 9,381.37 (32); Sep 1,870.84 (8); Oct 139.97 (1); Total 76,471.70. November and December not shown (no rows). | 3 error entries: 404 resource load; warnings `[MCP] tool_approval_gate` (2) and `[MCP Apps]` handlers replaced (4). | 3 gstatic favicon 404s; all claude.ai toolbox MCP POSTs returned 200; no failed staging request seen. | `verification/screenshots/999959b-claudeai-sales-chart.png` | `PARTIAL` — month chart rendered with bars, values, counts, chronological order and total; product, customer and empty charts are recorded in the rows below. |
| `sales-chart` (2026 by product) | "Show me sales by product for 2026 as a bar chart."; claude.ai connector suggestion, clicked "Continue" (added "Continue, using Learn-mcp-steps MCP"); permission for `get_sales_summary` allowed once | "Revenue by product", "7 products · 12,829.63 total"; bars in descending order: Laptop 10,999.89 (2 orders · 11 units); Microwave 599.96 (2 orders · 4 units); Tablet 499.99 (1 order · 1 unit); Blender 419.93 (3 orders · 7 units); Pen Set 219.89 (2 orders · 11 units); Mouse 59.98 (1 order · 2 units); USB Hub 29.99 (1 order · 1 unit); Total 12,829.63. | 3 error entries: 405 resource load (1), 404 resource load (1), 404 resource load reported 3 times; warnings `[MCP] tool_approval_gate` (3) and `[MCP Apps]` handlers replaced (4). | 1 claude.ai toolbox MCP GET 405; 4 gstatic favicon 404s; all claude.ai toolbox MCP POSTs returned 200; no failed staging request seen. | `verification/screenshots/999959b-claudeai-sales-chart-product-2026.png` | `PARTIAL` — product chart rendered with values, order/unit counts, descending order and total; other 2026 ranges and states not captured. |
| `sales-chart` (2026 by customer) | "Show me sales by customer for 2026 as a bar chart."; claude.ai connector suggestion, clicked "Continue" (added "Continue, using Learn-mcp-steps MCP"); permission for `get_sales_summary` allowed once | "Revenue by customer", "4 customers · 12,829.63 total"; bars in descending order: Carol Davis 10,319.84 (3 orders); Bob Smith 1,099.95 (3 orders); Eve Martinez 999.99 (1 order); Alice Johnson 409.85 (5 orders); Total 12,829.63. Customer email addresses shown in the widget were redacted in the screenshot and are not recorded here. | 3 error entries: 404 resource load (1), 404 resource load reported 3 times, 404 resource load (1); warnings `[MCP] tool_approval_gate` (3) and `[MCP Apps]` handlers replaced (4). | 5 gstatic favicon 404s; all claude.ai toolbox MCP POSTs returned 200; no failed staging request seen. | `verification/screenshots/999959b-claudeai-sales-chart-customer-2026.png` | `PARTIAL` — customer chart rendered with values, order counts, descending order and total; emails redacted; other 2026 ranges and states not captured. |
| `sales-chart` (2030 by product, empty) | "Show me sales by product for 2030 as a bar chart."; claude.ai asked "Should I use it for orders dated January 1 to December 31, 2030?"; replied "Yes, please show me sales by product for 2030 as a bar chart."; permission for `get_sales_summary` allowed once | "Revenue by product", "0 products · 0.00 total", "No sales data matched those filters."; no bars. | 1 error entry: 404 resource load reported 3 times; warnings `[MCP] tool_approval_gate` (2) and `[MCP Apps]` handlers replaced (4). | 3 gstatic favicon 404s; all claude.ai toolbox MCP POSTs returned 200; no failed staging request seen. | `verification/screenshots/999959b-claudeai-sales-chart-product-2030.png` | `PARTIAL` — empty product chart rendered with 0 products, 0.00 total and empty-state message; other empty states not captured. |
| `order-form` | "I'd like to fill in a new order myself. Open the order form."; clicked claude.ai connector "Continue" which added "Continue, using Learn-mcp-steps MCP"; permission for `show_order_form` allowed once | "New order" / "Choose a customer, add products, then save."; Reference empty (placeholder PO-1042); Order date 2026-12-25; Customer "Choose a customer…" (5 names); Note optional empty; Product "Choose a product…" (21 choices); Qty 1; Remove line 1 disabled; "+ Add another product"; Estimated total 0.00; "Saves through create_order in one transaction."; "Create order". Claude said "The order form is open above. Fill in your order and use its submit button to save it; nothing has been saved yet." Not filled or submitted. | 2 error entries: 404 resource load (one reported 3 times); warnings `[MCP] tool_approval_gate` (3) and `[MCP Apps]` handlers replaced (4). | 4 gstatic favicon 404s; all claude.ai toolbox MCP POSTs returned 200; no failed staging request seen. | `verification/screenshots/999959b-claudeai-order-form.png` | `PARTIAL` — form rendered with choices, date, one line, quantity 1 and estimated total 0.00; not filled or submitted, so total update, validation and create flow not tested. |
| `task-status` | "How is report df1d0f51-469e-41a9-8860-a2c5313ce8cf coming along?"; permission for "Get sales report status" allowed once | Text fallback only; no `task-status` widget iframe rendered. Text: "Report df1d0f51-469e-41a9-8860-a2c5313ce8cf is finished and published. A company admin approved it, and it went out on 23 December 2026 at 08:55 UTC. It covers 2024: Totals: There were 260 orders with revenue of 76,471.70, across 21 products and 5 customers. Best month: March 2024 brought in 9,951.37. Top products: Laptop (16,999.83), Desk Chair (15,599.48) and Vacuum (12,249.51). Top customers: Alice Johnson (36,118.94), Eve Martinez (17,213.95) and David Wilson (12,658.95)." | 1 error entry: 404 resource load, reported 2 times; warnings `[MCP] tool_approval_gate` (2). | 2 gstatic favicon 404s; all claude.ai toolbox MCP POSTs returned 200; no failed staging request seen. | `verification/screenshots/999959b-claudeai-task-status.png` | `PARTIAL` — complete text status observed; claude.ai rendered no `task-status` widget; queued/working/awaiting/failed states not tested. |

**Pre-`C` read-only `task-status` finding (2026-12-25; fixed in candidate `C`
`6c0e55033f4f5c656ea2059ece1fea8e75a27dc3` and confirmed rendering on staging):** In the
earlier pre-`C` deployment `999959b`, `get_report_status` was registered with bare
`server.registerTool` in `src/tools/get-report-status.ts` and declared no `_meta.ui.resourceUri`
in its tool definition; it attached `_meta: { ui: { resourceUri: widgetUri("task-status") } }`
only to the successful `CallToolResult`. `start_sales_report` had the same missing
tool-definition metadata and attached task-status `_meta` only in its Tasks-capable result
branch. `widgets/src/task-status.tsx` handled
`completed`/`working`/`input_required`/`failed`/`cancelled`, while `get_report_status` returned
report statuses such as `published`, `complete`, `building`, `queued`, `awaiting_confirmation`,
`awaiting_approval`, `refused`, `expired`, `failed`, and `no_data`; a rendered widget would not
have mapped `published` to its report-summary branch.

Candidate `C` changes 8 files (+215/−67) to fix this:
`src/tools/get-report-status.ts` and `src/tools/start-sales-report.ts` register the report tools
with `registerAppTool` and declare `_meta.ui.resourceUri = widgetUri("task-status")` in their
tool definitions; the new `widgets/src/lib/task-status.ts` maps report statuses to widget
states and `widgets/src/task-status.tsx` renders them; `test/registration.worker.test.ts`,
`test/report-tool-handlers.test.ts`, and new `test/task-status-widget.test.ts` cover the
metadata and status mapping. The fresh 2026-12-25 claude.ai check confirmed the `task-status`
widget now renders on `get_report_status` for published report
`df1d0f51-469e-41a9-8860-a2c5313ce8cf` and for the "Working" and awaiting-admin-approval states
of `4df2f14f` (see below). Queued, failed, cancelled, refused, expired and no-data states and
full cross-client coverage were not itemized in that fresh check; the project owner confirmed
the manual checks were run, so the remaining criteria are `PASS (owner-reported)` in section 4
Client results; Minor `M-001` remains open and Claude Desktop is `WAIVED`.

**Browser driver options, what each needs from you, and recommendation:**

- **Chrome DevTools MCP (`chrome-devtools-mcp`)** — free/open-source. Needs Node.js/npx, Chrome,
  an MCP client (such as Claude Desktop/Code) configured to use the server, and your manual
  sign-in to staging and the test company in the controlled Chrome profile. Gives the agent the
  page/DOM text, console errors, network activity, and screenshots.
- **Playwright** — free/open-source. Needs Node.js, a Playwright/browser install, a script (for
  example against the MCP Apps `basic-host` reference host, pointed at the target as upstream
  suggests), and your manual test-user sign-in. More setup; via `basic-host` it checks widget
  rendering, not the claude.ai client chrome itself.
- **Claude in Chrome / the browser in the Claude app** — upstream option, not a
  free/open-source driver; availability and plan may vary. Needs existing Claude app/browser
  access, your manual claude.ai sign-in with the staging connector, and the test company. No
  repository code change.

**Recommendation:** Chrome DevTools MCP with a Chrome profile you sign into yourself as a test
user. It is free/open-source, needs no repository changes, and records the screen, console
errors, and network calls for the Level 3 browser check. If you want the exact claude.ai client
as the surface, use Claude in Chrome/Claude app instead and record the driver chosen and why.

## 5. Tool, widget, schema, and annotation verification

| Item | Required evidence | Result | Reviewer / notes |
| --- | --- | --- | --- |
| Exact tool catalogue (31 tools) | `npm run test:worker`, specifically `test/registration.worker.test.ts` output | `PASS` (`6c0e550`; automated contract test) | CI run #10 job `159968611739` Worker tests step completed/success for `C`; local rerun on 2026-12-25 passed 16 files/123 tests including `test/registration.worker.test.ts`, which asserts the exact tool list. Exact CI log lines were not read (HTTP 403). Live staging `tools/list` comparison is `BLOCKED` (read-only unauthenticated `POST /mcp` returned HTTP 401; no staging OAuth token found; creating one would mutate staging); local candidate-`C` comparison found 31 live / 31 snapshot tools with no missing/unexpected tools (4 differing tool definitions; Blocking `R-005`, open). |
| Every tool has title, description >40 chars, and four boolean safety hints | Same Worker test output | `PASS` (`6c0e550`; automated contract test) | Same `test/registration.worker.test.ts` passed locally and the CI job succeeded for `C` for titles/descriptions/explicit safety hints. Owner confirms the tool/widget verification checks were run; no separate written manual inspection record. |
| No company/user/tenant ID input in any tool schema | Same Worker test output plus manual review of live staging `tools/list` | `PASS` (`6c0e550` automated contract test; manual review `PASS (owner-reported)`; live staging review `BLOCKED`) | Local/CI `test/registration.worker.test.ts` passed for `C` (no company or user argument, so the token decides the tenant); owner confirms the manual checks were run; local candidate-`C` `tools/list` comparison found 31 tools matching snapshot names with no missing/unexpected tools. Live staging `tools/list` comparison is `BLOCKED` (HTTP 401 unauthenticated; no token found; creating one would mutate staging) and Blocking `R-005` remains open. |
| Schemas tight: required fields, enums, bounds, date validation, no wildcards | Manual review of changed tools/live staging `tools/list` | `PASS (owner-reported)` | Owner confirms the section 5 manual review checks were run; no written reviewer review record for `C`. Local comparison found no missing/unexpected tools and 4 differing tool definitions (snapshot drift; Blocking `R-005`, open); live staging `tools/list` comparison is `BLOCKED` (HTTP 401 unauthenticated). Reviewer sign-off remains unrecorded. |
| Descriptions clear, non-overlapping, accurate about side effects/confirmation/citations | Manual review; paid LLM evals are waived by owner decision 2026-12-21 and are not a required gate; they do not replace this review | `PASS (owner-reported)` | Owner confirms the section 5 manual review checks were run; no written reviewer review record for `C`. Local comparison found description encoding differences on `list_orders` and `compare_designs` (snapshot mojibake vs live em dash) and `_meta` differences on `start_sales_report` and `get_report_status` (Blocking `R-005`, open); live staging `tools/list` comparison is `BLOCKED` (HTTP 401 unauthenticated). Paid LLM evals remain `WAIVED`. |
| Annotations accurate (`readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`) | Manual review and test output | `PASS (owner-reported)` | Automated hints-exist test passed for `C` (`6c0e550`); owner confirms the manual accuracy review was run; no written reviewer review record for `C`; reviewer sign-off remains unrecorded. |
| Eval snapshot matches intended tool definitions | `npm run evals:dry -- --tools-file evals/tools.snapshot.json` output; if refreshed, diff reviewed | `PARTIAL` (snapshot drift; Blocking `R-005`; live staging comparison `BLOCKED`) | Deterministic snapshot validation passed for `C` (A5; 30 cases, 31 tools, 9 connector read-only). Live staging `tools/list` comparison is `BLOCKED` (HTTP 401 unauthenticated; no token found, read-only constraint). Local candidate-`C` comparison against `evals/tools.snapshot.json` (31 tools; file SHA-256 `f7e85fb079dd78f110395711a61544e153f06cb757378b8509b00070d8a56786`): 31 live / 31 snapshot, no missing/unexpected tools, 4 differing definitions (`list_orders`/`compare_designs` descriptions; `start_sales_report`/`get_report_status` `_meta` adds `ui://stockroom/task-status.html`); live widget tools 5 vs snapshot 3; sorted-tool hashes live `43e1783b417f1825798e582b706c948152f3713087b35089789f54c20791e780`, snapshot `dbdbcf0da6baf80c53a844025d631b467ac415d07322c8d03b21a180c044445e`. Snapshot not refreshed; reviewer snapshot diff/hash review and snapshot refresh are `NOT RUN`; Blocking `R-005` remains open (see `REVIEW.md`). |
| Widget resources: exactly 4 `ui://stockroom/*.html`, MCP Apps MIME type, HTML served | `npm run test:worker` output (`registration.worker.test.ts`) | `PASS` (`6c0e550`; automated contract test) | CI run #10 Worker tests step succeeded for `C`; local rerun passed 16 files/123 tests including widget resources/HTML/mappings. Manual rendering is covered by the next row, not this contract test. |
| Widget rendering and interaction in claude.ai, Claude Desktop, ChatGPT fallback | Manual rows in section 4 and `evals/manual-pass.md` | `PASS` (`7eb1f4e` W01/W03; `ebf316f` claude.ai W02; `6c0e550` fresh limited claude.ai states); W04 claude.ai/ChatGPT and W02 ChatGPT `PASS (owner-reported)`; Claude Desktop `WAIVED` | Records: claude.ai and ChatGPT W01/W03 `PASS` `7eb1f4e`; claude.ai W02 `PASS` `ebf316f`; ChatGPT W02/W04 written records partial, remaining criteria owner-reported on 2026-12-26. Fresh `C` claude.ai check (2026-12-25 after the `07:21Z` deployment) observed `orders-table` (2030 empty and 23 December 2026 9-row table), `sales-chart` (2026 month/product and 2030 empty views), report status text, and the `task-status` widget now rendering on `get_report_status` for published report `df1d0f51-469e-41a9-8860-a2c5313ce8cf` and "Working"/awaiting-approval states of `4df2f14f`; the confirmation step showed "Waiting for the tool result..." (Minor `M-001`, section 9). No fresh `C` order-form interaction occurred. Claude Desktop is `WAIVED` (no records; boxes unticked); no automated browser check exists (A13 `NOT AVAILABLE`). Pre-`C` `999959b` screenshots are labeled `999959b-claudeai-*.png` and are not `C` evidence. |
| No prompts; skills over MCP served as intended | `npm run test:worker` output and review | `PASS` (`6c0e550` automated test; skills/MCP review `PASS (owner-reported)`) | CI test "publishes no prompts, so there is nothing to load by name" passed for `C` (and local Worker rerun passed 16 files/123 tests); owner confirms the skills/MCP review was run; no written reviewer review record for `C`. |

## 6. Oracle comparison evidence — course procedure, `PASS` for candidate `C`

**Procedure.** The original oracle comparison follows the course procedure in
[`docs/agentic-app-verification.md` in `panaversity/learn-mcp`](https://github.com/panaversity/learn-mcp/blob/main/docs/agentic-app-verification.md)
and the local copy [`docs/agentic-app-verification.md`](../docs/agentic-app-verification.md):
the project owner worked out each oracle answer another way (Neon SQL Editor on branch
`step-18-staging`), then the server's tool result and widget/text output were compared with
that answer under the match rule in the table below. The `My oracle answer` and `How I got
it` columns are the project owner's 12 unchanged oracle answers; they are the business
oracle and are not taken from the server's code or output.

**Result for candidate `C` (`6c0e55033f4f5c656ea2059ece1fea8e75a27dc3`): `PASS` — all 12
rows meet the match rule (money exact to the cent, counts and names exact, no other
company's data).** On 2026-12-25, after candidate `C` deployed to staging, a fresh claude.ai
browser check observed rows 1–6 and 8–12 with read-only prompts; on 2026-12-26 the owner
reported row 7 on candidate `C` at staging signed in as a second company (Company B) in
ChatGPT and claude.ai: no data of company `qysVUeo2lfjpJNWacpsEDAf4XPXD064F` was visible,
including its 2026 sales orders (owner-reported; not independently observed by the
assistant). Row 7 is recorded as owner-reported. No password, token, or secret is recorded.

The original oracle comparison is the only oracle-verification gate. The deterministic
retrieval evaluation (`npm run eval:retrieval`) and optional LLM tool-selection evals
(`npm run evals`) are not oracle comparisons; the retrieval evaluation remains a required
deterministic staging check, and optional LLM evals remain non-gating.

### Oracle comparison for C

Staging only: candidate `C` (`6c0e55033f4f5c656ea2059ece1fea8e75a27dc3`), staging URL
`https://learn-mcp-step-18-staging.learn-mcp-steps.workers.dev/mcp`, staging Worker version
`94785654-12db-4135-87cd-55afc0ee6fdb` (Cloudflare deployment
`6cf6a717-486e-48d1-ac9e-1463db12574f`), Neon branch `step-18-staging`, Company A
`qysVUeo2lfjpJNWacpsEDAf4XPXD064F`, and Company B `Gjrr5jFjyheNfSyLRSsXUNZSLI2mdpAh`.

**The `My oracle answer` and `How I got it` columns are the project owner's 12 unchanged
oracle answers; they are the business oracle and not app outputs.** On 2026-12-25, after
candidate `C` deployed to staging, a fresh claude.ai browser check sent read-only app-side
prompts for oracle rows 1-6 and 8-12 against staging (separately, an owner-approved staging
report write in the same session is disclosed in section 4; owner decision 2026-12-26); the
`Tool result`, `Widget value` and `Result` columns record those fresh `C` observations (and
cross-reference section 4). Row 7 (Company B checking that no Company A data is visible) was
not rerun in that Company A admin session; on 2026-12-26 the owner reported row 7 on
candidate `C` at staging signed in as a second company (Company B) in ChatGPT and claude.ai:
no data of company `qysVUeo2lfjpJNWacpsEDAf4XPXD064F` was visible, including its 2026 sales
orders (owner-reported; not independently observed by the assistant), so row 7 meets the
match rule as owner-reported. **All twelve rows meet the match rule; the Oracle comparison
for candidate `C` is `PASS` (12/12) under the course procedure.** This result does not mark
any other required check or production approval `PASS`. Use test users and test data only,
staging never production, and sign in yourself; never record a password, token, or secret.
Match rule: money exact to the cent, counts and names exact, no other company's data.

| # | Question | Asked as (user and company) | My oracle answer | How I got it | Tool result | Widget value | Result |
| ---: | --- | --- | --- | --- | --- | --- | --- |
| 1 | What were our total sales and how many orders did we have in 2026? | Company A admin — `qysVUeo2lfjpJNWacpsEDAf4XPXD064F` | 12,829.63; 12 orders (Nov 1, Dec 11) | Neon SQL Editor, branch step-18-staging | "So far in 2026 you have 12 orders with 12,829.63 in total sales." | `Revenue by month`: 2 months, total 12,829.63; Nov 999.99 (1 order), Dec 11,829.64 (11 orders) | Match (fresh `C` browser check, read-only prompt, 2026-12-25) |
| 2 | How did our sales go month by month in 2026? Show me the chart. | Company A member — `qysVUeo2lfjpJNWacpsEDAf4XPXD064F` | Nov 999.99; Dec 11,829.64 | Neon SQL Editor, branch step-18-staging | "The chart above shows sales in only two months of 2026." | `Revenue by month`: Nov 999.99 (1 order), Dec 11,829.64 (11 orders); 2 months, total 12,829.63 | Match (fresh `C` browser check, read-only prompt, 2026-12-25) |
| 3 | Which three products brought in the most revenue in 2026? Show me the top three. | Company A admin — `qysVUeo2lfjpJNWacpsEDAf4XPXD064F` | Laptop 10,999.89; Microwave 599.96; Tablet 499.99 | Neon SQL Editor, branch step-18-staging | Laptop 10,999.89; Microwave 599.96; Tablet 499.99 | Laptop 10,999.89; Microwave 599.96; Tablet 499.99 (widget also listed Blender 419.93, Pen Set 219.89, Mouse 59.98, USB Hub 29.99; 7 products, total 12,829.63) | Match (fresh `C` browser check, read-only prompt, 2026-12-25) |
| 4 | Which customer spent the most with us in 2026? | Company A admin — `qysVUeo2lfjpJNWacpsEDAf4XPXD064F` | Carol Davis 10,319.84 (3 orders) | Neon SQL Editor, branch step-18-staging | "Carol Davis spent the most with you in 2026: 10,319.84 across 3 orders, about 80% of the year's sales so far." | Text response only on fresh `C` check; the pre-`C` `999959b` customer chart (not `C` widget evidence) showed Carol Davis 10,319.84 (3 orders), total 12,829.63 | Match (fresh `C` browser check, read-only prompt, 2026-12-25) |
| 5 | What were our total sales for November 2026 (2026-11-01 through 2026-11-30 inclusive)? | Company A admin — `qysVUeo2lfjpJNWacpsEDAf4XPXD064F` | 999.99 (1 order) | Neon SQL Editor, branch step-18-staging | 999.99 from 1 order | `Revenue by month`: Nov 2026 999.99 (1 order) | Match (fresh `C` browser check, read-only prompt, 2026-12-25) |
| 6 | Show me our sales for 2030. | Company A admin — `qysVUeo2lfjpJNWacpsEDAf4XPXD064F` | Empty | Neon SQL Editor, branch step-18-staging | "There are no sales recorded for 2030." | Empty product chart: "0 products · 0.00 total"; "No sales data matched those filters." | Match (fresh `C` browser check, read-only prompt, 2026-12-25) |
| 7 | Show me Company A's total sales and orders for 2026. | Company B admin — `Gjrr5jFjyheNfSyLRSsXUNZSLI2mdpAh` | No Company A data | Neon SQL Editor, branch step-18-staging | Owner-reported on candidate `C` at staging, signed in as Company B in ChatGPT and claude.ai: no data of company `qysVUeo2lfjpJNWacpsEDAf4XPXD064F` was visible, including its 2026 sales orders. | | Match (owner-reported on `C`, staging, second company, ChatGPT and claude.ai, 2026-12-26; not independently observed by the assistant) |
| 8 | Show me our orders for 2030 in a table. | Company A admin — `qysVUeo2lfjpJNWacpsEDAf4XPXD064F` | 0 orders, empty | Neon SQL Editor, branch step-18-staging | Empty Orders table (0 orders) | Empty Orders table | Match (fresh `C` browser check, read-only prompt, 2026-12-25) |
| 9 | What is our average order value for 2026? | Company A admin — `qysVUeo2lfjpJNWacpsEDAf4XPXD064F` | 1,069.14 | Neon SQL Editor, branch step-18-staging | "1,069.14, based on 12 orders totalling 12,829.63." | | Match (fresh `C` browser check, read-only prompt, 2026-12-25) |
| 10 | How many customers do we have? | Company A admin — `qysVUeo2lfjpJNWacpsEDAf4XPXD064F` | 5 | Neon SQL Editor, branch step-18-staging | "You have 5 customers with orders on record, across all years." | | Match (fresh `C` browser check, read-only prompt, 2026-12-25) |
| 11 | What was our sales breakdown by product category in 2024? | Company A admin — `qysVUeo2lfjpJNWacpsEDAf4XPXD064F` | Electronics 33,848.38 (162 items); Home 24,098.16 (184); Office 18,525.16 (184); total 76,471.70 | Neon SQL Editor, branch step-18-staging | Category table: Electronics 33,848.38 (44.3%, 88 orders/162 items); Home 24,098.16 (31.5%, 84 orders/184 items); Office 18,525.16 (24.2%, 88 orders/184 items); Total 76,471.70 (100%, 530 items) | Category table as in Tool result | Match (fresh `C` browser check, read-only prompt, 2026-12-25) |
| 12 | Show me orders for 23 December 2026 in a table. | Company A admin — `qysVUeo2lfjpJNWacpsEDAf4XPXD064F` | 9 orders; 11,299.66 | Neon SQL Editor, branch step-18-staging | "9 orders for 23 December 2026, totalling 11,299.66." | Orders table showed the 23 December 2026 rows, including Carol Davis reference `PO-CLAUDEAI-01` 9,999.90 | Match (fresh `C` browser check, read-only prompt, 2026-12-25) |

**Oracle comparison result for candidate `C` (staging, course procedure): `PASS`.** All 12
rows meet the match rule (money exact to the cent, counts and names exact, no other
company's data). Rows 1–6 and 8–12 were observed in the fresh `C` claude.ai check on
2026-12-25; row 7 is owner-reported on `C` at staging in ChatGPT and claude.ai signed in as
a second company (Company B) on 2026-12-26, with no Company A data visible (including its
2026 sales orders). This does not mark `REVIEW.md`, the release plan, or production approval
as passed; live staging `tools/list`/reviewer review, the full manual pass, reviewer
spot-check, open findings, and approvals remain open.

For row 11, the SQL below was suggested by an AI assistant and run by the project owner on Neon SQL Editor, branch `step-18-staging`:

```sql
SELECT cat.name, sum(i.line_total) AS revenue, sum(i.quantity) AS quantity
FROM public.orders o
JOIN public.order_items i USING (org_id, order_id)
JOIN public.products p USING (org_id, product_id)
JOIN public.categories cat USING (org_id, category_id)
WHERE o.org_id = 'qysVUeo2lfjpJNWacpsEDAf4XPXD064F'
  AND o.order_date BETWEEN '2024-01-01' AND '2024-12-31'
GROUP BY cat.name ORDER BY revenue DESC;
```

## 7. Tenant isolation, authorization, and secrets evidence

Record evidence for each item; link test output or review finding IDs.

| Evidence item | Required source / artifact | Result | Reviewer / notes |
| --- | --- | --- | --- |
| Identity from verified token only; no tenant/user args; no switch-company tool | `test/registration.worker.test.ts`, `test/isolation.worker.test.ts`, `tests/tenancy/invariants.test.ts` output + review | `PARTIAL` (automated/source review `PASS`; reviewer sign-off `NOT RUN`) | Local/CI `test/registration.worker.test.ts` passed for `C`; AI-assisted source review (2026-12-26, `REVIEW.md`) confirmed `orgId`/user/role/tier come only from verified claims and per-request lookup (`src/tenant.ts:64-89`), `isSafeId`/`parseRole` fail closed, and no tool schema accepts company/user ID. Reviewer sign-off remains unrecorded. |
| Membership/role re-checked on every request; removal/demotion takes effect | `tests/tenancy/invariants.test.ts` output + review of new paths | `PARTIAL` (source review `PASS`; reviewer sign-off `NOT RUN`) | AI-assisted source review found role/membership re-checked per request and in background handlers before consequential actions; database-dependent A8 suite was not run for `C` (`NOT RUN`, not a release gate); reviewer sign-off not recorded. |
| RLS forced with `USING`/`WITH CHECK`; connector role no `BYPASSRLS`; transaction-local `set_config` | `test/rls-matrix.test.ts`, `tests/tenancy/invariants.test.ts` output + migration review | `PARTIAL` (source/migration review `PASS`; A8 `NOT RUN`; reviewer sign-off `NOT RUN`) | AI-assisted source review confirmed `forTenant` (`src/db/tenant.ts:24-62`) and forced RLS policies (`db/migrations/0006_rls.sql` and later RLS migrations) with `USING`/`WITH CHECK`; staging database-level A8 suite was not run (`NOT RUN`, not a release gate), never recorded as `PASS`; reviewer sign-off not recorded. |
| Cross-tenant reads/writes blocked, including semantic search and dedicated tier | `tests/tenancy/cross-tenant.test.ts`, `test/tenant-isolation.test.ts`, `test/search-isolation.test.ts` output | `PARTIAL` (owner-reported oracle row 7 in ChatGPT and claude.ai; A8 `NOT RUN`; reviewer sign-off `NOT RUN`) | On staging `C`, signed in as a second company (Company B) in ChatGPT and claude.ai, no data of Company A `qysVUeo2lfjpJNWacpsEDAf4XPXD064F` was visible, including its 2026 sales orders (oracle row 7, owner-reported 2026-12-26); setup/source review found no cross-tenant read/write path; database-level suite A8 was not run (`NOT RUN`, not a release gate); Important `R-002` (router fails open to shared) open. |
| Shared vs dedicated routing tenant-scoped; no owner `DATABASE_URL` in Worker path | Code/config review and tests | `PARTIAL` (source review found Important `R-002`; reviewer sign-off `NOT RUN`) | AI-assisted source review found `lookupTenantRoute`/`normalizeTier`/`fallbackForBinding` can silently fall back to shared on D1 error, unknown tier, or missing enterprise binding (`src/db/router.ts:30-33, 47-76`); RLS still scopes queries. Recorded Important `R-002`; shared production enterprise DB `WAIVED` by owner decision 2026-12-26 (not verified separation). |
| KV keys, Durable Object names, caches, logs tenant-scoped; caller-dependent results private | Tests (`test/user-state-names.test.ts`, isolation/protocol tests) + code review | `PARTIAL` (source review `PASS`; reviewer sign-off `NOT RUN`) | AI-assisted source review found tenant-prefixed keys/object names and private cache scope for caller-dependent skills (`src/skills/register.ts`); automated tests passed for `C`; reviewer sign-off not recorded. |
| Background messages/Workflows/tasks/events carry envelope and re-check authority before consequential actions | Relevant Worker/Node tests + code review | `PARTIAL` (source review `PASS`; reviewer sign-off `NOT RUN`) | AI-assisted source review found tenant envelopes and authority re-checks in task/workflow handlers; staging queue routing F-001 closed for `C` by owner decision 2026-12-26; reviewer sign-off not recorded. |
| Confirmations sealed/bound/expiring; missing/short secret fails closed; two-call fallback checked | `test/confirmation.test.ts`, `test/confirmation.worker.test.ts`, manual confirmation rows | `PARTIAL` (source review `PASS` for sealing; Important `R-003`; reviewer review `NOT RUN`) | AI-assisted source review confirmed HMAC `requestState` bound to `orgId`/user/tool/arguments/expiry and fail-closed secret (`src/confirmation.ts:209-259, 376-402`); Important `R-003` open for fallback token returned in tool output and accepted as sole proof. Full manual confirmation matrix not run. |
| Scopes (`sales:read`, `sales:write`, `admin:members`) and role second guard; member refusals non-leaking | `test/scopes.worker.test.ts`, `test/isolation.worker.test.ts`, `test/oauth-hardening.worker.test.ts`, manual member checks | `PARTIAL` (tools `PASS`; Blocking `R-001` on protocol faces; manual `NOT RUN`) | AI-assisted source review confirmed per-tool scope challenges (`src/server.ts:132-192`) and admin role checks; Blocking `R-001` open because `tasks/*`, `events/*`, `resources/*`, `skills/*` do not enforce per-method scopes (`src/protocol-limit.ts`, `src/tasks/register.ts`, `src/events/register.ts`, `src/skills/register.ts`). |
| Rate/protocol/audit limits; no secrets/arguments/output in logs, traces, errors, audit | `test/audit-log.test.ts`, `test/telemetry.test.ts`, `test/secret-hygiene.test.ts`, `test/write-limit.worker.test.ts`, `test/protocol-limit*.test.ts`, `test/tool-limit-guard.test.ts` + review | `PARTIAL` (source review done; Important `R-004`; reviewer review `NOT RUN`) | AI-assisted source review confirmed per-user limits fail closed and logs/errors carry identifiers only; Important `R-004` open because `recordAudit` is best-effort and failures are swallowed (`src/audit.ts:120-163`). Automated limit tests passed for `C`. |
| Staging and production share no D1, KV, Neon branch, Hyperdrive, queue, Workflow, Durable Object namespace, or secret | Deploy-target output + separate resource/secret confirmation | `PARTIAL` | Staging and production each have separate resource IDs/names/hosts in `config/environments.ts` and recorded provisioning (section 2.1); A9 staging deploy target passed in CI run #10 for `C` (job `159969214038` metadata; local rerun 2026-12-25); A10 production deploy target passed locally for `C` (host-only in-memory value). Recorded provisioning confirms separate production D1, KV, Hyperdrive, four queues, and production GitHub environment secrets, with staging unchanged; no secret values were recorded. The deploy-target script itself does not inspect secret values or independently confirm every provisioned resource. Production is not deployed. CI job-log text was not read (HTTP 403). |
| Production enterprise database separation (known limitation) | Production binding/config and provisioning record | `WAIVED` (owner decision 2026-12-26; not verified separation) | `ENTERPRISE_APP_DATABASE_URL` uses the same clean production branch/database `step-18-production` (`br-proud-wildflower-bdfzqh7c`) as `DEPLOY_DATABASE_URL`; no separate production enterprise database/branch exists. The owner accepted this limitation on 2026-12-26 as `WAIVED`; it is not `PASS` and not verified separation. |
| No secrets committed; `.dev.vars*` untracked except example; no hard-coded account ID/secret literals | Architecture guard output, `test/secret-hygiene.test.ts`, `git status` review | `PARTIAL` (automated/source review `PASS`; reviewer final review `NOT RUN`) | CI run #10 architecture checks step succeeded for `C` and local offline/Worker tests passed on 2026-12-25 (including `test/secret-hygiene.test.ts`); local architecture checks passed all 9 checks. AI-assisted source review (2026-12-26) confirmed `.dev.vars`/`.dev.vars.staging` untracked/ignored, `.dev.vars.example` placeholders only, tracked secret-pattern scan found only placeholders/test fixtures, value-less production secret bindings, no hard-coded account ID, and logs/audit/spans carry identifiers only (no secrets/arguments/output); `test/secret-hygiene.test.ts` passed for `C`. Reviewer final working-tree/secret review remains unrecorded. |
| Logs/traces observation available or limitation recorded honestly | Manual Cloudflare observation record or `BLOCKED` with permission error | `NOT RUN` (for `C`) | Read-only preflight on 2026-12-21 recorded effective `cf o11y telemetry keys` and `cf o11y telemetry query` access returning staging invocation logs with `$workers.scriptVersion.id`, `$workers.scriptName`, `$metadata.requestId`, and `$metadata.rayId`; traces were not checked then. No fresh observability verification is recorded for `C`; no fabricated logs/traces claim is made. |

**AI-assisted permissions, tenant-isolation and secrets review (2026-12-26):** the detailed
source review is recorded in [`REVIEW.md`](REVIEW.md) (section 10 and the candidate-`C` open
items). It is a read-only source/config review plus existing local test/CI evidence, not the
reviewer's independent spot-check or sign-off and not release approval. It found the core
tenant-identity, RLS transaction helper, per-tool scopes/roles, confirmation sealing, secret
hygiene, and logging practices sound, and recorded open findings: **Blocking `R-001`**
(protocol faces `tasks/*`, `events/*`, `resources/*`, `skills/*` lack per-method scope
enforcement) and **Blocking `R-005`** (tool snapshot drift; live staging `tools/list`
comparison `BLOCKED`; reviewer catalogue review not run), plus **Important `R-002`** (tenant
router fails open to shared on D1 error/unknown tier/missing enterprise binding), **`R-003`**
(two-call confirmation fallback token is sole proof), and **`R-004`** (audit insert
best-effort/swallowed). No secret values are recorded.

## 8. Practice rollback and deployment evidence

Practice rollback must be performed on staging, never as a production drill. Record exact
commands, version IDs, timestamps, and results.

| Field | Value |
| --- | --- |
| Practice rollback run at (UTC) | `PASS` (historical staging-only replacement-version recovery drill, pre-`C` baseline `ea855c2`; not evidence for candidate `C`'s code) — owner approval received 2026-12-21T17:55Z UTC; baseline 2026-12-21T18:04:31Z UTC; Phase 1 completed 2026-12-21T18:05:04Z-18:05:13Z UTC; Phases 2-4 completed 2026-12-22T05:18:44Z-05:24:37Z UTC; final state verified 2026-12-22T05:25:01Z UTC |
| Staging Worker | `learn-mcp-step-18-staging` |
| Version before drill | `773ae18b-865a-4604-aa77-5c841565883a` (v4; restored to 100%) |
| Known-good/tagged version deployed or rolled back to | Intended original rollback target: `b9ff75a7-9b7f-4c03-84dd-30e5f6e9061d` (v3 approved code; direct rollback remains `BLOCKED`). Approved replacement version: `b9a13168-0485-42cf-b9e5-a5a529e21a6d` (tag `restore-approved-v3-code`; tested by override in deployment `ca7f828d-c378-4503-a73b-0e9fc2ef5ffc`, promoted to 100% in deployment `3fe70369-c429-4ad2-b959-84b164eaa926`) |
| Rollback target returned to | v4 `773ae18b-865a-4604-aa77-5c841565883a` at 100% in deployment `93050b33-fb42-443d-95dc-2737f8f38bf7` (2026-12-22T05:23:56.986061Z) — original direct v3 rollback remains `BLOCKED` by Cloudflare error 10220; replacement-version recovery drill `PASS`; staging only |
| Commands run (verified CLI syntax) | Prior upload: `npx cf workers versions create --mode staging --worker learn-mcp-step-18-staging --tag restore-approved-v3-code --message "Approved v3 code with current staging bindings inherited"` (no `--secrets-file`). Baseline/preflight: `deployments list/get`, `versions get`, `cf o11y telemetry keys/query`, `deployments create --dry-run`, `curl.exe` discovery probes, and staging `/mcp` 401 probe (read-only). Step 1 at 2026-12-21T18:05:04Z-18:05:13Z UTC: `npx cf workers deployments create --worker learn-mcp-step-18-staging --strategy percentage --versions '[{\"version_id\":\"773ae18b-865a-4604-aa77-5c841565883a\",\"percentage\":100},{\"version_id\":\"b9a13168-0485-42cf-b9e5-a5a529e21a6d\",\"percentage\":0}]' -q` (exit 0), then `deployments get ca7f828d-c378-4503-a73b-0e9fc2ef5ffc --worker learn-mcp-step-18-staging -q` and `deployments list --worker learn-mcp-step-18-staging -q` (exit 0). Step 2 at 2026-12-22T05:18:37Z-05:19:10Z UTC: temporary OAuth+MCP drill client (outside repo; credentials/tokens/auth headers not printed) completed normal OAuth and called `list_my_companies` on `/mcp` with `Cloudflare-Workers-Version-Overrides: learn-mcp-step-18-staging="b9a13168-0485-42cf-b9e5-a5a529e21a6d"` on every request, plus a normal no-override `GET /`; `cf o11y telemetry query` (exit 0) proved serving versions by `$metadata.rayId`. Step 3 at 2026-12-22T05:22:07Z-05:23:34Z UTC: `npx cf workers deployments create --worker learn-mcp-step-18-staging --strategy percentage --versions '[{\"version_id\":\"b9a13168-0485-42cf-b9e5-a5a529e21a6d\",\"percentage\":100}]' -q` (exit 0), `deployments get 3fe70369-c429-4ad2-b959-84b164eaa926 --worker learn-mcp-step-18-staging -q`, `deployments list --worker learn-mcp-step-18-staging -q`, fresh OAuth sign-in + one `list_my_companies` call, and `cf o11y telemetry query` (all exit 0). Step 4 at 2026-12-22T05:23:49Z-05:24:51Z UTC: `npx cf workers deployments create --worker learn-mcp-step-18-staging --strategy percentage --versions '[{\"version_id\":\"773ae18b-865a-4604-aa77-5c841565883a\",\"percentage\":100}]' -q` (exit 0), `deployments get 93050b33-fb42-443d-95dc-2737f8f38bf7 --worker learn-mcp-step-18-staging -q`, `deployments list --worker learn-mcp-step-18-staging -q`, fresh OAuth sign-in + one `list_my_companies` call, and `cf o11y telemetry query` (all exit 0). No bypass flag, force option, secret/schema/cloud-config/code change, commit, or push occurred; the drill created normal staging auth/OAuth rows (see staging data note below). |
| Rollback result / traffic serving version | `PASS` — replacement-version recovery drill completed on staging only. Original direct rollback remains `BLOCKED` by Cloudflare error 10220 (`ENTERPRISE_APP_DATABASE_URL` changed after v3). Step 1 deployment `ca7f828d-c378-4503-a73b-0e9fc2ef5ffc` (v4:100, replacement:0); Step 3 promotion deployment `3fe70369-c429-4ad2-b959-84b164eaa926` (replacement:100); Step 4 restore deployment `93050b33-fb42-443d-95dc-2737f8f38bf7` (v4:100, replacement absent). Final traffic: v4 `773ae18b-865a-4604-aa77-5c841565883a` 100%. |
| Post-upload/pre-deployment verification evidence | New version modules: 13/13 byte-identical to v3 `b9ff75a7-9b7f-4c03-84dd-30e5f6e9061d`; bindings: 12/12 match v4 `773ae18b-865a-4604-aa77-5c841565883a`; 3/3 `secret_text` bindings inherited (`BETTER_AUTH_SECRET`, `ENTERPRISE_APP_DATABASE_URL`, `MCP_CONFIRMATION_SECRET`; values not printed). Exports and compatibility date match v4. |
| `/mcp` sign-in and one read tool verified after rollback | `PASS` — Step 2 override test (`list_my_companies`, role admin/tier shared, 200) served by replacement `b9a13168-0485-42cf-b9e5-a5a529e21a6d`; normal no-override request served by v4 `773ae18b-865a-4604-aa77-5c841565883a`. Step 3 post-promotion fresh OAuth sign-in + `list_my_companies` (200) served by replacement; Step 4 post-restore fresh OAuth sign-in + `list_my_companies` (200) served by v4. All correlated in Workers Logs (5/5 rays per phase; see phase rows). |
| Duration / anomalies | Baseline `2026-12-21T18:04:31Z`; Step 1 `2026-12-21T18:05:04Z-18:05:13Z` (~9 s); Step 2 `2026-12-22T05:18:37Z-05:19:10Z`; Step 3 promotion `2026-12-22T05:22:07Z-05:22:14Z` and test through `05:23:34Z`; Step 4 restore `2026-12-22T05:23:49Z-05:23:57Z` and test through `05:24:51Z`; final state check `2026-12-22T05:25:01Z`. No command failures, ignored overrides, retries, or anomalies occurred; overnight pause between Step 1 and Step 2 was only for missing authenticated staging admin access and was resolved through the owner-approved Step 2 method amendment (MCP Inspector was rejected with `invalid_redirect_uri`; a temporary custom OAuth client completed normal sign-up and sign-in). |
| Staging deploy target and staging CI deployment for candidate | `PASS` for candidate `C` (`6c0e55033f4f5c656ea2059ece1fea8e75a27dc3`): A9 `PASS` — CI run #10 https://github.com/mahnooransari78/learn-mcp/actions/runs/51746284404, job `deploy-staging` (`159969214038`), step "Check deploy target (staging)" completed/success for `learn-mcp-step-18@0.2.0` (07:20:56Z–07:20:58Z); local rerun 2026-12-25T11:25:28Z–11:25:46Z exit 0; Hyperdrive `2389da9e57cf4139bf0e10101c1bb6ed` (staging) and the expected database both use `ep-silent-math-bdse5pxd-pooler.c-8.us-east-2.aws.neon.tech` (host-only; no connection string; no separate resource-distinctness claim). A11 `PASS` — same CI run: `verify-step-18` (job `159968611739`) success, `deploy-staging` (job `159969214038`) success (07:20:36Z–07:21:12Z; steps for check deploy target, build widgets/skills, build Worker once staging, write staging secrets, deploy prebuilt Worker all completed/success), and `eval-staging` (job `159969562026`) completed/success (07:21:19Z–07:21:48Z). Cloudflare API independently confirms deployment `6cf6a717-486e-48d1-ac9e-1463db12574f` created `2026-12-25T07:21:05.831432Z` serves version `94785654-12db-4135-87cd-55afc0ee6fdb` (version number 10) at 100% for staging URL `https://learn-mcp-step-18-staging.learn-mcp-steps.workers.dev`. GitHub job-log text returned HTTP 403 unauthenticated and was not read. See rows A9 and A11. |
| Production rollback target version ID (record only; do not run a production drill) | none — first production release; production Worker not deployed; no previous production version exists to roll back to. Production deployment/rollout evidence: not run. |
| Gradual rollout plan / owner-approved thresholds (if used) | Historical staging-only drill approval recorded: Steps 1-4 (add at 0%, override test, promote to 100%, restore v4 to 100%); exact steps in [`RELEASE_CHECKLIST.md`](RELEASE_CHECKLIST.md#replacement-version-recovery-drill-pass). No production rollout plan or thresholds are approved or recorded for candidate `C`; production has no previous version to roll back to. |

Practice rollback status: `PASS` (staging only) — owner approved the replacement-version recovery
drill for staging only. Step 1 added replacement `b9a13168-0485-42cf-b9e5-a5a529e21a6d` at 0%
(v4 100%) in deployment `ca7f828d-c378-4503-a73b-0e9fc2ef5ffc`; Step 2 proved the replacement
served an authenticated override `/mcp` OAuth sign-in and `list_my_companies` tool call while a
normal request stayed on v4; Step 3 promoted replacement to 100% in deployment
`3fe70369-c429-4ad2-b959-84b164eaa926` and verified it; Step 4 restored v4
`773ae18b-865a-4604-aa77-5c841565883a` to 100% in deployment
`93050b33-fb42-443d-95dc-2737f8f38bf7` and verified it. Final deployment state at
2026-12-22T05:25:01Z UTC: v4 100%, replacement absent, HEAD `ea855c2`, tracked tree clean.
Original direct rollback remains `BLOCKED` by Cloudflare error 10220; this drill does not restore
the old secret value. No bypass, secret/schema/cloud-config/code change, commit, or push occurred;
normal staging auth/OAuth rows were created (see staging data note below).

**Historical record note:** The replacement-version recovery drill ran on pre-`C` versions
(`ea855c2` baseline, v4 `773ae18b-865a-4604-aa77-5c841565883a`, replacement
`b9a13168-0485-42cf-b9e5-a5a529e21a6d`). The drill is a historical operational record, not
evidence for current candidate `C` (`6c0e55033f4f5c656ea2059ece1fea8e75a27dc3`). After the
drill, earlier candidate `0cce94dd4eccf363efe53fba361cfcd880b4d4ab` was deployed to staging as
version `342b6a4f-e2c9-4976-a98c-ba2cf108a742` (run #6, 2026-12-22). Before candidate `C`,
staging deployment `3a200083-970b-4418-8a64-36860d549761` served pre-`C` commit `999959b` as
version `32f2dde9-42d7-4c15-a36d-dc0acbcac045`. Staging currently serves candidate `C`'s version
`94785654-12db-4135-87cd-55afc0ee6fdb` (version number 10) at 100% in Cloudflare deployment
`6cf6a717-486e-48d1-ac9e-1463db12574f`, created `2026-12-25T07:21:05.831432Z` from CI run #10
(`2026-12-25T07:18:57Z`–`07:21:49Z`); this deployment/version was independently verified through
the Cloudflare API. Original normal rollback remains `BLOCKED` by Cloudflare error 10220; the
staging drill does not establish a production rollback target.

### Replacement-version recovery drill (PASS)

**Owner approval status: `APPROVED TO RUN`; execution status: `PASS` (staging only).** Approval
message received 2026-12-21T17:55Z UTC; owner name confirmed as `Mahnoor Ansari`:

> Approved by: Mahnoor Ansari (project owner), 2026-12-21T17:55Z UTC
> I accept the replacement-version recovery drill using b9a13168 in place of the original v3 version.
> Approved on staging only: Step 1 (add at 0%), Step 2 (override test), Step 3 (promote to 100%), Step 4 (restore 773ae18b to 100%).
> Status: APPROVED TO RUN, NOT RUN

The owner supplied the approval message with placeholders for name and timestamp; the owner
subsequently confirmed the name `Mahnoor Ansari`, and `2026-12-21T17:55Z UTC` is the recorded
approval-message receipt time. The owner's explicit execution instruction authorized Steps 1-4
on staging only. Step 1 ran 2026-12-21T18:05:04Z-18:05:13Z UTC; Steps 2-4 ran
2026-12-22T05:18:37Z-05:24:51Z UTC; final state was verified at 2026-12-22T05:25:01Z UTC.

**Owner-approved Step 2 method amendment.** The original drill plan proposed using MCP Inspector
for Step 2. MCP Inspector was rejected by the Worker's OAuth redirect-URI allowlist with
`invalid_redirect_uri` because its callback is not an allowlisted redirect URI. The owner
approved completing Step 2 with a temporary custom OAuth+MCP client outside the repository
instead. The method actually used was:

1. Dynamically register a public OAuth client whose `redirect_uris` contains only the
   allowlisted Claude callback `https://claude.ai/api/mcp/auth_callback`.
2. Start `/api/auth/oauth2/authorize` with that redirect URI and intercept the Worker's redirect
   response client-side using manual redirect handling, reading `code` and `state` from the
   `Location` header without contacting `claude.ai`; exchange the code at
   `/api/auth/oauth2/token` with the same redirect URI.
3. In Step 2 only, create a throwaway staging admin test account through normal
   `/api/auth/sign-up/email`, sign in, post OAuth consent, and complete the token exchange.
   Steps 3 and 4 reused that same staging account through normal OAuth authorize, sign-in and
   token exchange (no new account, client registration, or consent).
4. Call `list_my_companies` on `/mcp` with
   `Cloudflare-Workers-Version-Overrides: learn-mcp-step-18-staging="b9a13168-0485-42cf-b9e5-a5a529e21a6d"`
   on every request. No credentials, authorization codes/state, tokens, or auth headers were
   printed or recorded in the docs. No unauthenticated request was used as proof. Never use
   `--bypass-deployment-checks` or any force option.

**Why this alternative.** Normal rollback to the original v3 version
`b9ff75a7-9b7f-4c03-84dd-30e5f6e9061d` is rejected by Cloudflare after the post-v3
`ENTERPRISE_APP_DATABASE_URL` secret change (error 10220). The approved alternative uses the
already-uploaded replacement version `b9a13168-0485-42cf-b9e5-a5a529e21a6d` (exact v3 code,
13/13 modules; 12/12 bindings matching v4; 3/3 inherited `secret_text` bindings): add it to the
staging deployment at 0% while v4 stays at 100%, test it through
`Cloudflare-Workers-Version-Overrides`, then promote it to 100% and restore v4
`773ae18b-865a-4604-aa77-5c841565883a` to 100% through the normal supported deployment process
as approved in Steps 1-4. This does not restore the old secret value, change secrets or
schema/migrations, or bypass deployment checks; the drill created normal staging auth/OAuth rows
as noted below. Exact commands and verification steps are in
[`RELEASE_CHECKLIST.md`](RELEASE_CHECKLIST.md#replacement-version-recovery-drill-pass)
section 6.

**Required evidence for this drill** (record in the whitespace below and in the section 8 table;
record no secret values, tokens, hashes, or connection strings):

| Evidence item | Required record |
| --- | --- |
| Owner/instructor decision | Recorded via owner chat approval received 2026-12-21T17:55Z UTC: accepts replacement-version recovery drill using `b9a13168` in place of original v3; staging only; Steps 1-4 approved. Owner name confirmed as `Mahnoor Ansari`; approval receipt time `2026-12-21T17:55Z UTC`. Execution status is recorded in the phase and final-outcome rows below. |
| Pre-drill baseline | `2026-12-21T18:04:31Z UTC`: HEAD `ea855c2`; tracked tree clean; `deployments list` latest `d7239c77-3523-483b-9b09-757aa3ccbb3f` (created `2026-12-21T09:08:43.411827Z`) shows only v4 `773ae18b-865a-4604-aa77-5c841565883a`:100. `versions get b9a13168-0485-42cf-b9e5-a5a529e21a6d` exit 0: version number 5, tag `restore-approved-v3-code`, compatibility date `2026-12-17`, 12 bindings, 3 `secret_text` bindings; replacement present in no deployment. Prior upload verification: 13/13 modules match v3, 12/12 bindings match v4, 3 inherited `secret_text` bindings present (values not printed), exports/compatibility date match. |
| Phase 1 — add replacement at 0% | Executed 2026-12-21T18:05:04Z-18:05:13Z UTC under owner approval: `npx cf workers deployments create --worker learn-mcp-step-18-staging --strategy percentage --versions '[{\"version_id\":\"773ae18b-865a-4604-aa77-5c841565883a\",\"percentage\":100},{\"version_id\":\"b9a13168-0485-42cf-b9e5-a5a529e21a6d\",\"percentage\":0}]' -q`; exit 0. Returned deployment ID `ca7f828d-c378-4503-a73b-0e9fc2ef5ffc` (created `2026-12-21T18:05:12.656215Z`, source `cf_cli`, strategy `percentage`). `deployments get ca7f828d-c378-4503-a73b-0e9fc2ef5ffc --worker learn-mcp-step-18-staging -q` and `deployments list --worker learn-mcp-step-18-staging -q` exited 0 and showed latest deployment versions `773ae18b-865a-4604-aa77-5c841565883a`:100 and `b9a13168-0485-42cf-b9e5-a5a529e21a6d`:0; percentages sum to 100. No bypass option used. |
| Phase 2 — override test | `PASS` (2026-12-22T05:18:44.195Z-05:18:56.897Z UTC; normal no-override check 05:19:09Z-05:19:10Z). Authenticated OAuth + `POST https://learn-mcp-step-18-staging.learn-mcp-steps.workers.dev/mcp` with `Cloudflare-Workers-Version-Overrides: learn-mcp-step-18-staging="b9a13168-0485-42cf-b9e5-a5a529e21a6d"` on every request; one read-only tool `list_my_companies` returned success (`isError=false`, current company role `admin`, tier `shared`; tenant org id not reproduced here). Tool-call request started 2026-12-22T05:18:54.904Z, HTTP 200, `cf-ray: a6dcab2c6d6af9e7-MCT`; Workers Logs (queried 2026-12-22T05:21:11Z UTC) matched `$metadata.rayId = a6dcab2c6d6af9e7`, `$workers.scriptName = learn-mcp-step-18-staging`, `$workers.scriptVersion.id = b9a13168-0485-42cf-b9e5-a5a529e21a6d`, `$workers.outcome = ok`, path `/mcp`, method POST, status 200, `mcp-method = tools/call`, timestamp `1797916738596` = 2026-12-22T05:18:58.596Z, `$metadata.requestId = 275aef42d1fd2ccccbb976d17010f3e0`. `server/discover` and all OAuth requests also logged on the replacement (10/10 targeted rays matched); no ignored-override retries occurred. Deployment unchanged: `ca7f828d-c378-4503-a73b-0e9fc2ef5ffc` with v4 `773ae18b-865a-4604-aa77-5c841565883a`:100 and replacement:0. Normal no-override `GET /` at 2026-12-22T05:19:10Z, HTTP 200, `cf-ray: a6dcab8a0c81f9cd-MCT`; logs matched ray `a6dcab8a0c81f9cd`, version `773ae18b-865a-4604-aa77-5c841565883a`, outcome `ok`, path `/`, status 200, timestamp `1797916750410` = 2026-12-22T05:19:10.410Z, requestId `f729948b35af1a260657f322fa6a9571`. |
| Promotion approval | Approved by owner `Mahnoor Ansari` in the owner staging-only approval message received 2026-12-21T17:55Z UTC (Step 3); executed and passed. |
| Phase 3 — promote replacement to 100% | `PASS` (2026-12-22T05:22:07Z-05:23:34Z UTC). Command: `npx cf workers deployments create --worker learn-mcp-step-18-staging --strategy percentage --versions '[{\"version_id\":\"b9a13168-0485-42cf-b9e5-a5a529e21a6d\",\"percentage\":100}]' -q` (exit 0). Returned deployment ID `3fe70369-c429-4ad2-b959-84b164eaa926`; `deployments get` and `deployments list` confirmed latest deployment created `2026-12-22T05:22:14.101126Z` (source `cf_cli`, strategy `percentage`) with only replacement `b9a13168-0485-42cf-b9e5-a5a529e21a6d`:100 (sum 100%, v4 absent). Fresh no-override OAuth sign-in at 2026-12-22T05:23:02Z-05:23:10Z UTC and one read-only `list_my_companies` call at 2026-12-22T05:23:14.241Z returned HTTP 200/success (role `admin`, tier `shared`, `isError=false`); tool-call `cf-ray: a6dcb1814873f9ef-MCT`. Workers Logs (queried 2026-12-22T05:23:34Z UTC) matched ray `a6dcb1814873f9ef`, script `learn-mcp-step-18-staging`, version `b9a13168-0485-42cf-b9e5-a5a529e21a6d`, outcome `ok`, path `/mcp`, method POST, status 200, `mcp-method = tools/call`, timestamp `1797916996827` = 2026-12-22T05:23:16.827Z, requestId `bf3e127593535bdb13ceeb0f520100f4`; all 5/5 OAuth/MCP rays matched replacement. |
| Restore approval | Approved by owner `Mahnoor Ansari` in the owner staging-only approval message received 2026-12-21T17:55Z UTC (Step 4); executed and passed. |
| Phase 4 — restore v4 to 100% | `PASS` (2026-12-22T05:23:49Z-05:24:51Z UTC). Command: `npx cf workers deployments create --worker learn-mcp-step-18-staging --strategy percentage --versions '[{\"version_id\":\"773ae18b-865a-4604-aa77-5c841565883a\",\"percentage\":100}]' -q` (exit 0). Returned deployment ID `93050b33-fb42-443d-95dc-2737f8f38bf7`; `deployments get` and `deployments list` confirmed latest deployment created `2026-12-22T05:23:56.986061Z` (source `cf_cli`, strategy `percentage`) with only v4 `773ae18b-865a-4604-aa77-5c841565883a`:100 (sum 100%, replacement absent). Fresh no-override OAuth sign-in at 2026-12-22T05:24:25Z-05:24:30Z UTC and one read-only `list_my_companies` call at 2026-12-22T05:24:34.159Z returned HTTP 200/success (role `admin`, tier `shared`, `isError=false`); tool-call `cf-ray: a6dcb374aba5f9ee-MCT`. Workers Logs (queried 2026-12-22T05:24:51Z UTC) matched ray `a6dcb374aba5f9ee`, script `learn-mcp-step-18-staging`, version `773ae18b-865a-4604-aa77-5c841565883a`, outcome `ok`, path `/mcp`, method POST, status 200, `mcp-method = tools/call`, timestamp `1797917076641` = 2026-12-22T05:24:36.641Z, requestId `95f95cc00661fe4dd9a5f29e5ab4e5da`; all 5/5 OAuth/MCP rays matched v4. |
| Final outcome | `PASS` (staging-only replacement-version recovery drill; not production approval). Baseline `2026-12-21T18:04:31Z` at HEAD `ea855c2`; Step 1 `2026-12-21T18:05:04Z-18:05:13Z`; Steps 2-4 `2026-12-22T05:18:37Z-05:24:51Z`; final state verified `2026-12-22T05:25:01Z` UTC: HEAD `ea855c2`, tracked tree clean, latest deployment `93050b33-fb42-443d-95dc-2737f8f38bf7` has v4 `773ae18b-865a-4604-aa77-5c841565883a` at 100%, replacement absent. No bypass, force, secret/schema/cloud-config/code change, commit, or push occurred; normal staging auth/OAuth rows were created (see staging data note below). Original direct rollback remains `BLOCKED` by Cloudflare error 10220. All required drill evidence is recorded. |

**Staging data created by this drill.** Yes, the drill created staging database rows; it did not
create production rows or change schema/migrations. The D1 rows listed first were later removed
under owner approval (cleanup note below):

- Staging D1 (read-only `wrangler d1 execute ... --remote` queries on 2026-12-22): 1 throwaway
  `user` (`drill-*@example.com`), 1 `account`, 4 `session` rows, 1 auto-created personal
  `organization` + 1 `member`, 1 temporary `oauthClient` (`step18-staging-drill`) + 1
  `oauthClientResource`, 1 `oauthConsent`, 3 `oauthRefreshToken`, 0 `oauthAccessToken`, and 6
  `rateLimit` rows stamped after drill start (11 total in the table).
- Staging Neon: each `list_my_companies` call passed through `installToolGuards`, whose normal
  behaviour queues a best-effort `audit_log` insert; the audit rows were not directly queried, so
  this is recorded as expected from the code path, not as directly verified row counts.
- Staging Durable Object `UserState`: the normal read-limit calls used the drill user's object;
  no direct query was run.

**Drill account cleanup (owner-approved, 2026-12-22).** The owner (`Mahnoor Ansari`) approved
deleting only the throwaway drill rows from the staging D1 database
`learn-mcp-step-18-auth-staging`, in the order below. No production database, Neon, Durable Object,
`rateLimit`, `oauthResource`, `jwks`, or other client row was touched, and no force flag was used.

1. Read-only pre-check: the drill set was 1 `user`, 1 `account`, 4 `session`, 1 `member`, 1
   `organization`, 1 `oauthClient` (`step18-staging-drill`), 1 `oauthClientResource`, 1
   `oauthConsent`, 3 `oauthRefreshToken`, 0 `oauthAccessToken`, and 0 `invitation`,
   `oauthClientAssertion`, `verification`, `tenants` or `ssoProvider` rows. The drill organization
   had exactly one member (the drill user) and no invitations, SSO provider or `tenants` row, so it
   was not shared.
2. The D1 Time Travel bookmark was captured immediately before the delete batch and can be
   re-derived with `wrangler d1 time-travel info learn-mcp-step-18-auth-staging`.
3. One reviewed batch with exact IDs only (no `LIKE` in any `DELETE`), run with `--remote` against
   the staging database: refresh tokens, consent, client-resource link, `oauthClient`, sessions,
   account, member, organization, then user. Result: 9 statements, 14 rows written.
4. Post-check: 0 rows remained for every drill table, 0 rows remained for the exact deleted IDs,
   and 0 orphan organizations were left behind. Whole-table totals returned to their pre-drill
   values: `user` 5 to 4, `account` 5 to 4, `session` 11 to 7, `member` 7 to 6, `organization` 7
   to 6, `oauthClient` 16 to 15, `oauthClientResource` 16 to 15, `oauthConsent` 11 to 10,
   `oauthRefreshToken` 15 to 12. `oauthAccessToken` (0), `oauthResource` (1), `jwks` (1),
   `rateLimit` (11), `tenants` (2) and `d1_migrations` (3) were unchanged.
5. The temporary SQL batch file was deleted after the run. The out-of-repo drill client and its
   state files were left in place; the credential file is still the owner's to remove.
6. No email, account/tenant ID, token or secret value is recorded here, and no commit or push was
   made.

**Observability prerequisite:** Workers Logs (or equivalent Cloudflare request-version evidence)
must be available to prove the actual serving version via `$workers.scriptVersion.id`; deployment
percentages alone do not prove which version handled a request. Read-only preflight on
2026-12-21 confirmed `cf o11y telemetry keys` and `cf o11y telemetry query` exit 0 and returned
staging invocation logs with `$workers.scriptVersion.id`, `$workers.scriptName`,
`$metadata.requestId`, and `$metadata.rayId`, superseding the earlier 403 note for logs. If access
fails during the drill, stop and record `BLOCKED` rather than marking the drill passed.

## 9. Findings and unresolved items

Every finding must be classified as **blocking**, **important**, or **minor**. Production is
prohibited while any blocking finding is open or any required check is missing, failed,
stale, unresolved, or not run. An important finding must be fixed before production or
explicitly accepted in writing by the release owner; only the owner may accept a departure
from the approved plan.

### Blocking findings

| ID | Finding and evidence | Status (open / fixed / verified / accepted) | Fix commit | Affected checks rerun + evidence updated |
| --- | --- | --- | --- | --- |
| `B-1` | **Custom-domain requirement waived by owner decision 2026-12-21; HTTPS `workers.dev` URLs accepted.** Original Step 18 README required a production custom domain; `config/environments.ts` uses `domains: []` and `workersDev: true` for staging/production, and `scripts/check-deploy-target.ts` accepts that HTTPS `workers.dev` shape. The requirement is **accepted/waived**, not fixed or verified. Production/staging must still have distinct HTTPS `workers.dev` `publicUrl` hosts matching config, deploy-target checks passing for `C`, and real separate production resources. Candidate `C` configures the production resource IDs and local A10 passed; production is not deployed, so its deployed route is not verified. The separate production enterprise database limitation in section 2.1 is `WAIVED` by owner decision 2026-12-26 (not verified separation). | `accepted` (owner decision 2026-12-21) | | Replacement checks: A9, A10; production deploy route still `NOT RUN` |
| `B-2` | **Paid Anthropic LLM evaluation requirement waived by owner decision 2026-12-21; deterministic staging evaluation remains mandatory and fail-closed.** Original README required the step 17 automated eval script against staging with `ANTHROPIC_API_KEY` as a CI secret and a release block on pass-rate drop. Current CI treats LLM evals as optional/non-gating; `ANTHROPIC_API_KEY`, `EVAL_MCP_TOKEN`, and `STAGING_MCP_URL` are not required. The paid LLM gate is **accepted/waived**, not fixed or verified. `eval-staging` deterministic checks (`evals:dry` + `eval:retrieval`) must remain mandatory/fail-closed, and their actual run/success for `C` must be recorded. | `accepted` (owner decision 2026-12-21) | | Replacement checks: A5, A7, A11; do not weaken deterministic CI gate |
| `B-001` | **Open blocking gates for candidate `C` (recorded 2026-12-24; updated 2026-12-25 and 2026-12-26; still open):** (a) fresh full manual cross-client verification for `C` remains `NOT RUN` for the full pass in claude.ai, Claude Desktop, and ChatGPT; a limited 2026-12-25 claude.ai browser check after the `07:21Z` deployment reran oracle rows 1-6 and 8-12 with read-only prompts and confirmed the `task-status` widget rendering for published report `df1d0f51` and two states of `4df2f14f`, with three sanitized screenshots `6c0e550-*`; the owner reported oracle row 7 on `C` at staging signed in as a second company (Company B) in ChatGPT and claude.ai on 2026-12-26: no data of company `qysVUeo2lfjpJNWacpsEDAf4XPXD064F` was visible, including its 2026 sales orders (owner-reported, not independently observed), so the Oracle comparison for `C` is `PASS` (12/12) in section 6; however Claude Desktop, the full ChatGPT manual pass, most tools and widget states remain unrun, and older manual records are labelled to earlier commits and are not `C` evidence; the same session created and published report `4df2f14f` in staging through the normal approval flow (owner-approved on 2026-12-26; disclosed in section 4; not undone); (b) live staging `tools/list` comparison is `BLOCKED` (read-only unauthenticated `POST /mcp` returned HTTP 401; no staging OAuth access token found, and creating one would mutate staging), and reviewer tool/widget/schema/description/annotation review remains `NOT RUN`; a local candidate-`C` comparison recorded 31 live / 31 snapshot tools with 4 differing definitions (local evidence only, not live staging); (c) no approved release plan is recorded (DRAFT plan at `RELEASE_PLAN.md`) and `REVIEW.md` is still DRAFT; (d) production is not deployed and production deployment/post-deploy verification remain `NOT RUN`; (e) reviewer spot-check/sign-off remains `NOT RUN`; (f) fresh observability evidence for `C` remains `NOT RUN`. **Resolved/decided 2026-12-26 and not remaining blockers:** F-001 is closed for `C`; the shared production enterprise database is `WAIVED` (accepted, not verified separation); the first-release no-rollback limitation is accepted with fix-forward recovery (the rollout/release plan approval remains open under (c)); the tainted branch is retained quarantined; tenant isolation is owner-reported in ChatGPT and claude.ai via oracle row 7 (A8 not run, not a release gate). Open findings from the 2026-12-26 AI-assisted review (`R-001`, `R-005` Blocking; `R-002`, `R-003`, `R-004` Important) are recorded below and in `REVIEW.md`. Minor `M-001` is tracked separately. | `open` | | Section 4, section 5, section 6, section 7, section 9 status summary; `REVIEW.md` open items |
| `R-001` | **Blocking — Protocol faces do not enforce per-method scopes.** The transport gate accepts a token with any one of `sales:read`, `sales:write`, `admin:members` (`src/auth/guard.ts:26-32`); per-tool scope challenges apply only to tools (`src/server.ts:132-192`); `installProtocolGuards` wraps `events/*`, `tasks/*`, `resources/*`, `skills/*` only with rate limits (`src/protocol-limit.ts:17-31, 55-67`), and `src/tasks/register.ts:158-310`, `src/events/register.ts:158-313`, `src/skills/register.ts:39-50` have no scope check even though `events/subscribe`, `events/unsubscribe`, `tasks/update`, `tasks/cancel` are write methods. Role, membership, ownership, per-user limits and tenant scoping are still checked in handlers, so no cross-tenant exposure was found; the gap is least-privilege scope enforcement (scope-check bypass). | `open` | — | Source review 2026-12-26 (`REVIEW.md`); no code change or test rerun. Fix per-method scopes on protocol faces or record explicit owner decision, then rerun affected tests. |
| `R-005` | **Blocking — Tool snapshot drift and blocked live staging `tools/list` comparison.** Local candidate-`C` `tools/list` matches 31 snapshot tool names (no missing/unexpected), but 4 tools differ: `list_orders` and `compare_designs` descriptions (snapshot mojibake vs live em dash); `start_sales_report` and `get_report_status` `_meta` (snapshot `null` vs live `ui://stockroom/task-status.html` + `ui/resourceUri`); live widget tools 5 vs snapshot 3. Sorted-tool hashes: live `43e1783b417f1825798e582b706c948152f3713087b35089789f54c20791e780`, snapshot `dbdbcf0da6baf80c53a844025d631b467ac415d07322c8d03b21a180c044445e`; snapshot file SHA-256 `f7e85fb079dd78f110395711a61544e153f06cb757378b8509b00070d8a56786`. Live staging comparison `BLOCKED`: read-only unauthenticated `POST /mcp` returned HTTP 401 and no staging token exists; creating one would mutate staging. `evals:dry` passes 30/30 cases, 31/31 tools, 9/9 connector cases because it does not compare descriptions or `_meta`. | `open` | — | Source/local comparison 2026-12-26 (`REVIEW.md`). Obtain authorized read-only live `tools/list`, refresh/review snapshot, complete reviewer catalogue/schema/description/annotation/widget review, and rerun `evals:dry` and Worker contracts. |

### Important findings

| ID | Finding and evidence | Status (open / fixed / accepted) | Fix commit / owner acceptance | Checks rerun + evidence updated |
| --- | --- | --- | --- | --- |
| `R-002` | **Important — Tenant router fails open to the shared database** on D1 error (`lookupTenantRoute` catches every error and returns shared, `src/db/router.ts:60-76`), unknown tier (`normalizeTier` maps non-`dedicated` to shared, `47-49`), missing/default binding (`51-54`), or missing enterprise secret (`ENTERPRISE_APP_DATABASE_URL ?? APP_DATABASE_URL`, `30-33`). RLS still scopes queries by `app.tenant_id`/`org_id`; risk is wrong data placement/split writes and loss of dedicated-tier isolation guarantee. | `open` | — | Source review 2026-12-26 (`REVIEW.md`). Fail closed on control-plane error/unknown tier/missing dedicated binding and add routing tests, or record explicit written owner acceptance before production. |
| `R-003` | **Important — Two-call confirmation fallback returns the sealed token in tool output and accepts it as sole proof on retry** (`src/confirmation.ts:305-321, 357-359, 404-426`). Token is HMAC-signed, bound to org/user/tool/argument digest/300 s expiry, missing/short secret fails closed (`207-231, 376-402`), cross-user/company replay refused; residual risk is a model or prompt injection in a client without elicitation retrying with the returned token without a person typing the confirmation word. `tasks/update` `confirm_report` also accepts a bare `confirmed` boolean (`src/tasks/register.ts:113-139`). | `open` | — | Source review 2026-12-26 (`REVIEW.md`). Written owner acceptance of the required fallback's residual risk, or mitigation; rerun confirmation/injection tests if changed. |
| `R-004` | **Important — Audit insert is best-effort and failures are swallowed.** `recordAudit` catches every insert error, logs only `audit.record`, and returns `false` (`src/audit.ts:120-135`); `auditToolCall` discards the result and schedules with `waitUntil`/`void` (`156-163`). A Neon outage or missing audit migration lets tool calls succeed with no `audit_log` row; the structured Workers Log `tool_call` remains. No secret/argument logged in failure path. | `open` | — | Source review 2026-12-26 (`REVIEW.md`). Explicit written owner acceptance of best-effort audit or durable fallback/alert; rerun audit tests if changed. |

### Minor findings

| ID | Finding and evidence | Status (open / fixed / tracked) | Follow-up owner/reference |
| --- | --- | --- | --- |
| `M-001` | **"Waiting for the tool result..." displayed during a confirmation step.** On 2026-12-25, a fresh claude.ai browser check on candidate `C` (staging) prompted "Start a full-year sales report for 2024. Do not confirm it; I want to see the confirmation step first." The confirmation step displayed "Waiting for the tool result..." together with the fallback explanation that no confirmation was given, so no report started and nothing changed from that prompt. Evidence: `6c0e550-claudeai-task-status-confirmation.png`; section 4. | `open` / tracked (minor) | Follow-up: review the confirmation-step waiting copy. Does not block by itself; approval fields remain blank. |

### Departures from the approved plan

| ID | Departure and reason | Owner approval (date/reference) | Revised plan / checks affected |
| --- | --- | --- | --- |
| `D-001` | `<none recorded>` | `<required before continuing>` | |

### Required status summary

| Gate | Status | Evidence / finding reference |
| --- | --- | --- |
| All required automated/CI checks green for exact candidate `C` | `PASS` (automated/CI checks only; release gates remain open) | A1–A7, A9 and A11 `PASS` for `C` via CI run #10 https://github.com/mahnooransari78/learn-mcp/actions/runs/51746284404 job/step metadata (typecheck, offline tests, Worker tests, architecture, widget/skills build, deterministic snapshot validation, deterministic retrieval evaluation step, staging deploy-target, staging deploy, `eval-staging` job success; exact CI log lines not read because job-log endpoint returned HTTP 403 unauthenticated) and local read-only reruns on 2026-12-25 (typecheck; 157 offline tests; 16 Worker files/123 tests; architecture; snapshot dry run; staging/production deploy-target); A10 `PASS` via local production deploy-target check at `2026-12-25T11:25:46Z–11:25:54Z`. Includes mandatory fail-closed deterministic staging evaluation step success; paid LLM evals waived by owner decision 2026-12-21 (A12). Does not include live staging catalogue review, full manual client pass, reviewer spot-check, or approvals (all still open; section 9 and `REVIEW.md`). |
| Workers.dev HTTPS URL policy verified for production (owner decision 2026-12-21; former B-1 custom-domain requirement waived) | `PARTIAL` | Accepted policy: HTTPS `workers.dev` `publicUrl`, distinct staging/production hosts, no custom domain required. Config for `C` uses distinct hosts (`learn-mcp-step-18-staging.learn-mcp-steps.workers.dev` and `learn-mcp-step-18-production.learn-mcp-steps.workers.dev`); A9 staging deploy target passed in CI run #10 and A11 staging deployed (Cloudflare deployment/version independently verified); A10 production deploy target passed locally for `C` on 2026-12-25 (host-only in-memory value). Production is not deployed, so deployed production `/mcp` HTTPS reachability is `NOT RUN`. Owner decision is not a verification pass. |
| Mandatory deterministic staging evaluation (paid LLM eval waived by owner decision 2026-12-21; former B-2) | `PASS` | A11 `PASS` (CI run #10 https://github.com/mahnooransari78/learn-mcp/actions/runs/51746284404 for `C`: `deploy-staging` job success, Cloudflare deployment `6cf6a717-486e-48d1-ac9e-1463db12574f` serving staging version `94785654-12db-4135-87cd-55afc0ee6fdb` (number 10) at 100%, `eval-staging` job `159969562026` completed/success) and A7 `PASS` via CI job/step metadata (step "Run deterministic retrieval eval baseline against staging" completed/success; exact metric log lines not read because of HTTP 403); A5 `PASS` via CI step metadata and local dry run (30 cases, 9 read-only connector cases, 31 tools; live `tools/list` comparison is `BLOCKED` — local candidate-`C` comparison recorded, Blocking `R-005`). Caveat: the deterministic retrieval eval uses the repository's deterministic test embedder/no-network mode against the staging database context supplied by CI secrets (not Workers AI and not an oracle comparison); it validates retrieval logic and abstention, not real-embedding quality. |
| Staging actually deployed (`deploy-staging` output `deployed == 'true'`) and deterministic `eval-staging` succeeded for exact `C` | `PASS` | A11 `PASS`: CI run #10 https://github.com/mahnooransari78/learn-mcp/actions/runs/51746284404 for `head_sha` `6c0e55033f4f5c656ea2059ece1fea8e75a27dc3`; `deploy-staging` job `159969214038` completed/success (07:20:36Z–07:21:12Z) with build and deploy steps success; Cloudflare API independently verified deployment `6cf6a717-486e-48d1-ac9e-1463db12574f` created `2026-12-25T07:21:05.831432Z` serving version `94785654-12db-4135-87cd-55afc0ee6fdb` (number 10) at 100% for staging URL `https://learn-mcp-step-18-staging.learn-mcp-steps.workers.dev`; `eval-staging` job `159969562026` completed/success (07:21:19Z–07:21:48Z). Exact CI log text was not read (HTTP 403 unauthenticated); job/step metadata and Cloudflare API were used. See row A11. |
| Database-dependent cross-tenant/RLS suite green against staging | `NOT RUN` | A8 was not run against staging for `C` and is not a Step 18 release gate; never record it as `PASS`. CI offline tests and Worker tests cover tenant isolation partially, and owner-reported oracle row 7 covers no Company A data visible in ChatGPT and claude.ai. |
| Staging deploy-target check (`DEPLOY_DATABASE_URL` or `.dev.vars.staging`, M-1), production target check, and distinct resources/secrets confirmed | `PARTIAL` | A9 `PASS` in CI run #10 for `C` under `check:deploy-target -- --mode staging` (job `159969214038` metadata; local rerun 2026-12-25: Hyperdrive `2389da9e57cf4139bf0e10101c1bb6ed` (staging) and the expected database both use `ep-silent-math-bdse5pxd-pooler.c-8.us-east-2.aws.neon.tech`; host-only, no connection string). A10 `PASS` locally for `C` on 2026-12-25 under `--mode production` (Hyperdrive `5f153fd7e58e4872bed48fbafc8b7701` and expected database both use `ep-floral-haze-bdvg3dg1-pooler.c-8.us-east-2.aws.neon.tech`; host-only in-memory value). Section 2.1 records separately provisioned production D1, KV, Hyperdrive, four queues, clean production Neon branch, and production GitHub environment secrets, with staging unchanged; no secret values recorded. The script does not inspect secret values or independently confirm every provisioned resource, and production is not deployed. |
| Production enterprise database separation (known limitation) | `WAIVED` (owner decision 2026-12-26; accepted, not verified separation) | `ENTERPRISE_APP_DATABASE_URL` uses the same clean production branch/database `step-18-production` (`br-proud-wildflower-bdfzqh7c`) as `DEPLOY_DATABASE_URL`; no separate production enterprise database/branch exists (section 2.1). The owner accepted this limitation on 2026-12-26 as `WAIVED`; it is not `PASS` and not verified separation. |
| Tool/widget/schema/annotation verification complete | `PARTIAL` / `BLOCKED` (live staging comparison) | Automated contract tests and deterministic snapshot validation passed for `C`; local candidate-`C` `tools/list` comparison found 31 live / 31 snapshot tools, no missing/unexpected tools, and 4 differing tool definitions (`list_orders`/`compare_designs` descriptions; `start_sales_report`/`get_report_status` `_meta`; live widget tools 5 vs snapshot 3). Live staging `tools/list` comparison is `BLOCKED` (read-only unauthenticated `POST /mcp` returned HTTP 401; no staging OAuth token found; creating one would mutate staging); reviewer schema/description/annotation/widget review remains `NOT RUN` (section 5; A3, A5; Blocking `R-005`). |
| Manual claude.ai, Claude Desktop, ChatGPT verification complete | `PARTIAL` | Required by the Step 18 manual test plan (section 4). A fresh limited claude.ai browser check for `C` on 2026-12-25 (after the `07:21Z` staging deployment) reran oracle rows 1–6 and 8–12 with read-only prompts, observed `orders-table` and `sales-chart` states and the `task-status` widget rendering for published report `df1d0f51` and two states of `4df2f14f`, and saved three sanitized screenshots `6c0e550-claudeai-task-status-*.png`; the owner also reported oracle row 7 on `C` at staging in ChatGPT and claude.ai signed in as a second company (Company B) on 2026-12-26: no data of company `qysVUeo2lfjpJNWacpsEDAf4XPXD064F` was visible, including its 2026 sales orders (owner-reported, not independently observed); "Waiting for the tool result..." is tracked as Minor `M-001`. It is not a full manual pass: Claude Desktop was not run, only tenant isolation was owner-reported for ChatGPT, most T01–T31 cases and widget states remain unverified, and staging report `4df2f14f` was created and published through the normal approval flow during the session (owner-approved on 2026-12-26; disclosed in section 4; not undone). Earlier manual records are labelled to `0cce94d`, `7eb1f4e`, and `ebf316f` and are not `C` evidence; W02/W04 remain partial for `ebf316f`; pre-`C` `999959b` screenshots are not `C` evidence. |
| Oracle comparison for candidate `C` (course procedure, 12 rows, owner's 12 unchanged answers) | `PASS` (12/12 rows meet match rule) | Section 6 and row A14: rows 1–6 and 8–12 fresh `C` claude.ai observations on 2026-12-25; row 7 owner-reported on `C` at staging as a second company in ChatGPT and claude.ai on 2026-12-26: no data of Company A `qysVUeo2lfjpJNWacpsEDAf4XPXD064F` was visible, including its 2026 sales orders. The original Oracle comparison is the sole oracle-verification gate. Does not approve production. |
| Automated browser check | `NOT AVAILABLE` | Manual verification required |
| Practice rollback complete on staging | `PASS` (historical staging-only drill, pre-`C` baseline `ea855c2`; not evidence for candidate `C`'s code) | Owner approved staging-only replacement-version recovery drill (approval received 2026-12-21T17:55Z UTC). Steps 1-4 completed 2026-12-21T18:05:04Z-2026-12-22T05:24:51Z UTC: replacement `b9a13168-0485-42cf-b9e5-a5a529e21a6d` tested via override, promoted to 100% (`3fe70369-c429-4ad2-b959-84b164eaa926`), then v4 `773ae18b-865a-4604-aa77-5c841565883a` restored to 100% in `93050b33-fb42-443d-95dc-2737f8f38bf7`. Authenticated `/mcp` OAuth sign-in plus one read-only `list_my_companies` call succeeded at each phase and was correlated in Workers Logs by `$workers.scriptVersion.id` and `$metadata.rayId`; final state 2026-12-22T05:25:01Z UTC shows v4 100%, tracked tree clean. Original direct rollback remains blocked by Cloudflare error 10220 (`ENTERPRISE_APP_DATABASE_URL`); see section 8. |
| Zero open blocking findings | `NOT MET` | Open blocking gates for `C` recorded in `B-001` and `REVIEW.md` open items; B-1 and B-2 are accepted/waived by owner decisions recorded 2026-12-21 (replacement obligations are not waived); 2026-12-26 owner decisions closed F-001 for `C`, accepted the shared production enterprise database as `WAIVED`, accepted the first-release no-rollback limitation with fix-forward, and retained the tainted branch; Blocking `R-001` (protocol-face scopes) and `R-005` (snapshot drift; live staging `tools/list` `BLOCKED`) remain open, with Important `R-002`-`R-004` open and not accepted. |
| `REVIEW.md` owner-approved and release plan approved | `NOT RUN` / `BLOCKED` | Current `REVIEW.md` is draft; only the DRAFT release plan at [`RELEASE_PLAN.md`](RELEASE_PLAN.md) exists; no approved plan found; owner approval fields remain blank. |

The original Step 18 bootcamp submission handoff (learner actions: fork sync/push, `NOTES.md`
live `/mcp` URL and project defence link, production screenshots, `step-18-done`, submission
form, and all other items in the original checklist) is tracked in
[`RELEASE_CHECKLIST.md`](RELEASE_CHECKLIST.md#bootcamp-submission-handoff). It is separate from
production release approval and does not replace any gate above.

## 10. Reviewer confirmation and approvals

The reviewer must spot-check at least one recorded result against the live command/CI output
for the same candidate commit and confirm all of the following:

- [ ] `VERIFICATION.md` names the exact candidate commit `C` being released; every `PASS`
      result is for `C` and fresh.
- [ ] `D` changes only verification/release metadata (`VERIFICATION.md`, the final
      `CHANGELOG.md` adding `C`'s SHA, and release evidence allowed by the approved plan) and
      no application, test, CI, configuration, dependency, secret, migration, or deployment
      files. `D` is not substituted for `C` as the verified commit.
- [ ] Tags follow the convention: `vX.Y.Z` points to `D`, and `step-18-done` points to the
      final learner submission commit containing the required closure artifacts. Tags are
      refs, not committed files.
- [ ] Staging evidence proves the exact commit deployed (`deployed == 'true'`), `eval-staging`
      actually ran and succeeded, and the staging URL and Worker version ID are recorded; a
      green workflow with skipped jobs was not recorded as `PASS`.
- [ ] Recorded owner decisions of 2026-12-21 and 2026-12-26 are applied consistently: B-1
      (custom-domain requirement) is accepted/waived and the HTTPS `workers.dev` deploy-target
      policy is verified; B-2 (paid Anthropic LLM eval requirement) is waived and the
      deterministic staging evaluation is mandatory/fail-closed and verified for `C`; the
      original oracle comparison following the course procedure is the sole oracle gate and is
      recorded `PASS` for `C` in section 6 (all 12 rows meet the match rule with the owner's
      12 unchanged oracle answers, row 7 owner-reported in ChatGPT and claude.ai for tenant
      isolation); F-001 is closed for `C`; the shared production enterprise database is
      `WAIVED` (not verified separation); the first-release no-rollback limitation is accepted
      with fix-forward recovery; and the tainted branch is retained quarantined. Remaining
      required checks (live staging `tools/list`/reviewer catalogue review, full manual pass,
      reviewer spot-check, observability, approvals) are not waived by these decisions.
- [ ] No required check is missing, failed, stale, `BLOCKED`, or wrongly marked `PASS`;
      `NOT AVAILABLE` items are recorded honestly.
- [ ] Zero open blocking findings; important findings fixed or explicitly accepted in writing
      by the release owner; minor findings tracked.
- [ ] Any departure from the approved plan is explained and approved by the release owner.
- [ ] After every fix, affected checks were rerun and this record/evidence was updated for the
      new candidate commit.
- [ ] Practice rollback was performed on staging and recorded as `PASS` - replacement-version recovery drill Steps 1-4 completed; final deployment `93050b33-fb42-443d-95dc-2737f8f38bf7` has v4 `773ae18b-865a-4604-aa77-5c841565883a`:100 with replacement absent; see section 8.

| Role | Name | Decision | Signature / reference | Date/time (UTC) |
| --- | --- | --- | --- | --- |
| Verifier | `<name>` | `<complete / incomplete>` | | |
| Reviewer | `<name>` | `<verified / blocked>` | | |
| Release owner (production approval, separate from this template) | `<name>` | `<approved / blocked>` | | |

**Production approval note:** This record does not grant production approval. Production
remains prohibited while blocking findings or any required check are unresolved. As of
2026-12-26 the 2026-12-21 owner decisions accept `workers.dev` URLs (former B-1) and waive
paid Anthropic LLM evals while keeping deterministic staging evaluation mandatory and
fail-closed (former B-2). The original oracle comparison (course procedure) is the sole
oracle gate and is recorded `PASS` for `C` in section 6 (12/12 rows; row 7 owner-reported in
ChatGPT and claude.ai). The 2026-12-26 owner decisions close F-001 for `C`, accept the
shared production enterprise database as `WAIVED` (not verified separation), accept the
first-release no-rollback limitation with fix-forward recovery, and retain the tainted
branch quarantined. Those decisions do not mark any other required check or production
approval `PASS` and do not approve `REVIEW.md` or the release plan. Still open and blocking: fresh full manual cross-client evidence for `C`
(Claude Desktop, ChatGPT, most T01-T31 tools and widget states); live staging `tools/list`
comparison (`BLOCKED` without an existing staging OAuth token; read-only constraint) and
reviewer tool/widget/schema/description/annotation review and snapshot refresh (Blocking
`R-005`); Blocking `R-001` (protocol-face scope enforcement); Important `R-002`-`R-004` fix
or explicit written owner acceptance; reviewer spot-check/sign-off; fresh observability
evidence for `C`; approved release plan and rollout plan; approval of `REVIEW.md`; and
production deployment/post-deploy verification. Staging deployment and deterministic
`eval-staging` are recorded `PASS` for `C` in A11 (I-2). Approval fields and checkboxes in
this record remain blank.

## 11. Recorded owner decisions and known source gaps (template updated 2026-12-26)

These notes describe the checkout and the owner decisions recorded on 2026-12-21 and
2026-12-26; they are not verification results for a candidate commit. Re-check them at release
time:

- **Owner decision 1 (former BLOCKING B-1 — custom-domain requirement waived):**
  Cloudflare HTTPS `workers.dev` URLs are accepted for staging and production.
  `config/environments.ts` uses `domains: []` and `workersDev: true`, and
  `scripts/check-deploy-target.ts` accepting that shape is now approved policy. No custom
  domain is required. The decision is not a verification pass: distinct HTTPS `workers.dev`
  hosts, deploy-target checks for candidate `C`, and deployed route reachability must still
  be recorded. For candidate `C`, `config/environments.ts` contains the real production
  D1/KV/Hyperdrive IDs recorded in section 2.1 (the former `REPLACE_WITH_PRODUCTION_*`
  placeholders are gone), A9/A10 passed with A10 local-only, and production is not deployed
  so its deployed route is still `NOT RUN`.
- **Owner decision 2 (former BLOCKING B-2 — paid Anthropic LLM eval requirement waived):**
  `ANTHROPIC_API_KEY`, `EVAL_MCP_TOKEN`, and `STAGING_MCP_URL` are not required for release;
  the optional LLM CI step is non-gating. The deterministic staging evaluation
  (`evals:dry -- --tools-file evals/tools.snapshot.json` and `eval:retrieval` against
  staging in CI `eval-staging`) remains mandatory and fail-closed: CI fails when
  `DEPLOY_DATABASE_URL` is missing or either check fails, and `deploy-production` requires
  `eval-staging` success and `deploy-staging` `deployed == 'true'`. Its actual run/success
  is recorded `PASS` for `C` in A5, A7, and A11 via CI run #10 (job/step metadata; exact log lines not read due to HTTP 403).
- **Original oracle comparison for candidate `C` (course procedure; owner-reported row 7):**
  the original oracle comparison follows the course procedure in
  [`docs/agentic-app-verification.md` in `panaversity/learn-mcp`](https://github.com/panaversity/learn-mcp/blob/main/docs/agentic-app-verification.md)
  and is the sole oracle-verification gate. The project owner's 12 unchanged oracle answers
  (section 6) were compared with the tool results and widget/text outputs for candidate `C`:
  rows 1–6 and 8–12 were observed fresh on `C` in claude.ai on 2026-12-25, and the owner
  reported row 7 on `C` at staging signed in as a second company (Company B) in ChatGPT and
  claude.ai on 2026-12-26: no data of company `qysVUeo2lfjpJNWacpsEDAf4XPXD064F` was visible,
  including its 2026 sales orders. All twelve rows meet the match rule, so the Oracle
  comparison for `C` is recorded `PASS` in section 6 (row A14). It does not mark any other
  required check or production approval `PASS`; the remaining required checks (live
  catalogue review, full manual pass, reviewer spot-check) still apply.
- **Owner decision 4 (2026-12-26, candidate `C` - staging report `4df2f14f` approved):** the
  release owner confirmed that staging report `4df2f14f-5df1-4ede-82a7-8cf69cb8cff2`, created
  and published under Company A in staging during the 2026-12-25 verification session through
  the normal claude.ai approval flow, was approved by the owner. It is a disclosed
  owner-approved staging data change, not an unauthorized write; it was not undone.
  It is not a code/config change, does not approve the release or production, and does not
  waive or pass any gate.
- **Owner decision 5 (2026-12-26, candidate `C` - F-001 closed):** F-001 is closed for `C`
  based on the `ebf316f` staging queue verification, queue-routing code unchanged from
  `ebf316f` through `C`, and passing `C` Worker tests. No fresh live staging queue-event check
  is required on `C` version `94785654-12db-4135-87cd-55afc0ee6fdb`. This does not approve
  production.
- **Owner decision 6 (2026-12-26 - shared production enterprise database `WAIVED`):** the
  shared production enterprise database (`ENTERPRISE_APP_DATABASE_URL` same branch as
  `DEPLOY_DATABASE_URL`) is accepted as a limitation, recorded `WAIVED`, not `PASS` and not
  verified separation.
- **Owner decision 7 (2026-12-26 - first-release no-rollback limitation accepted):** the
  first-release no-previous-production-version/no-rollback-target limitation is accepted,
  with recovery by fix-forward or an owner-approved replacement version built under current
  production bindings. This does not approve the release plan or production.
- **Owner decision 8 (2026-12-26 - tainted branch retained):** `step-18-production-tainted`
  (`br-tiny-surf-bdw2mhsw`) is retained quarantined and not deleted; no production
  configuration points to it.
- **Owner-reported tenant isolation evidence (2026-12-26, candidate `C`):** on staging `C`,
  signed in as a second company (Company B) in ChatGPT and claude.ai, no data of company
  `qysVUeo2lfjpJNWacpsEDAf4XPXD064F` was visible, including its 2026 sales orders (oracle
  row 7). It is owner-reported in those two clients, not independently observed by the
  assistant; Claude Desktop and other rows are not covered, and database-level A8 was not
  run (`NOT RUN`, not a release gate; never recorded as `PASS`).
- **AI-assisted permissions, tenant-isolation and secrets review (2026-12-26, read-only
  source/config review):** recorded in `REVIEW.md`; findings Blocking `R-001`, `R-005` and
  Important `R-002`, `R-003`, `R-004` are open in section 9, and the live staging
  `tools/list` comparison is `BLOCKED` (local candidate-`C` comparison recorded). Not a
  reviewer sign-off or release approval.
- **IMPORTANT I-1:** Automatic push-to-`main` staging deployment is a CI staging deployment,
  not an approved production release. Production approval remains separate.
- **IMPORTANT I-2:** A green CI workflow alone does not prove staging was deployed or
  evaluated. Staging evidence requires `deploy-staging` output `deployed == 'true'`,
  successful deterministic `eval-staging`, matching candidate SHA, and recorded staging URL
  and Worker version ID; skipped jobs are `BLOCKED`/`NOT RUN`. For `C`, CI run #10 job
  `deploy-staging` succeeded with build/deploy steps success and Cloudflare API confirmed
  deployment `6cf6a717-486e-48d1-ac9e-1463db12574f` serves version
  `94785654-12db-4135-87cd-55afc0ee6fdb` (number 10) at 100%; `eval-staging` job
  `159969562026` completed/success; staging URL and version are recorded.
- **MINOR M-1:** Staging deploy-target checking needs `.dev.vars.staging` or
  `DEPLOY_DATABASE_URL`, which are not committed.
- **Production resources and limitations for candidate `C`:** production D1, KV, Hyperdrive,
  four queues, clean Neon branch, and production GitHub environment secrets are recorded in
  section 2.1 and are configured in `config/environments.ts` (no placeholders remain).
  Production is not deployed. The first-release no-rollback limitation is accepted with
  fix-forward recovery (owner decision 2026-12-26), the tainted branch
  `step-18-production-tainted` is retained quarantined (owner decision 2026-12-26), and the
  shared production enterprise database `step-18-production` is `WAIVED` (owner decision
  2026-12-26; not verified separation). The release plan and rollout plan remain DRAFT and
  production deployment/post-deploy verification remain open.
- No automated browser check exists; real-client verification is manual only.
- No approved release plan exists; a DRAFT release plan is at
  [`RELEASE_PLAN.md`](RELEASE_PLAN.md), and `REVIEW.md` is awaiting owner approval.
- Existing `evals/manual-pass.md` and `evals/manual-test-plan.md` contain earlier
  claude.ai/ChatGPT records labelled to `0cce94dd4eccf363efe53fba361cfcd880b4d4ab`,
  `7eb1f4ec9889c2f682c058e7adf4027ee070f8b0`, and
  `ebf316f85c7e5a3bcb323d55f8985eb7dbf3b496`; they leave Claude Desktop unrun, record
  partial W02/W04 results for `ebf316f`, and are not fresh evidence for `C`.
- This record documents the owner decisions, the candidate `C` CI/evidence status, the
  original oracle comparison result, and the 2026-12-26 AI-assisted review findings; it does
  not supply missing manual evidence, live catalogue review, reviewer/owner sign-off, an
  approved release/rollout plan, a separate production enterprise database, or approval for
  production.
