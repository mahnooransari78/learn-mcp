# Release verification record

**Record status: TEMPLATE — NOT A COMPLETED VERIFICATION. No candidate commit has been
verified by this file. Do not cite this template as evidence that any check passed.**

Use this file to record verification for one release candidate. Replace the template
placeholders with evidence for the exact candidate commit. Keep earlier completed records in
Git history; do not overwrite a completed record with a later candidate's results.

**Recorded release-owner decisions (2026-12-21):** (1) Cloudflare `workers.dev` URLs are
accepted instead of a custom domain; the original B-1 custom-domain requirement is waived.
(2) The paid Anthropic LLM evaluation requirement is waived; the deterministic staging
evaluation remains mandatory and fail-closed in CI (original B-2 waived). (3) The unavailable
original oracle comparison is waived and replaced by the owner-approved alternative
verification method in section 6. These decisions do not mark any check `PASS`; every row
remains `NOT RUN`, `BLOCKED`, `NOT AVAILABLE`, or `WAIVED` until evidence for the exact
candidate commit is recorded.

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
| Verified candidate commit (`C`, full 40-char SHA) | `0cce94dd4eccf363efe53fba361cfcd880b4d4ab` |
| Evidence/release-metadata record commit (`D`, full 40-char SHA) | `<FULL_40_CHAR_SHA>` |
| Release version | `0.2.0` |
| Changelog entry | `CHANGELOG.md` in `C` without `C`'s SHA; `D` adds `C`'s full SHA |
| Release tag (annotated, points to `D`) | `<vX.Y.Z -> D>` (tag is a Git ref, not a committed file) |
| Bootcamp submission tag (`step-18-done`) target | `<final submission commit: D or later documentation/evidence-only closure commit>` |
| Release date/time (UTC) | `<YYYY-MM-DDTHH:MM:SSZ>` |
| Previous production commit / Cloudflare version ID | `<commit / version-id or none for first release>` |
| Approved plan reference (path/URL/issue) | `<required — none found in current checkout>` |
| `REVIEW.md` status and approval reference | `<draft / owner-approved on date>` |
| Staging URL | `https://learn-mcp-step-18-staging.learn-mcp-steps.workers.dev/mcp` |
| Staging Cloudflare Worker version ID | `342b6a4f-e2c9-4976-a98c-ba2cf108a742` — CI log "Deploy complete" reports Current Version ID `342b6a4f-e2c9-4976-a98c-ba2cf108a742`, matching the Cloudflare deployments list value for the current 100% deployment `75725c79-90c0-422e-a0e6-128952441150` (created `2026-12-22T09:23:31.008274Z`, per `npx cf workers deployments list --worker learn-mcp-step-18-staging -q` on 2026-12-22) |
| Staging deployment / CI run reference | Deployment `75725c79-90c0-422e-a0e6-128952441150`; CI run https://github.com/mahnooransari78/learn-mcp/actions/runs/51020953862 (run 6, attempt 1, `head_sha` `0cce94dd4eccf363efe53fba361cfcd880b4d4ab`, created `2026-12-22T09:21:15Z`, completed `2026-12-22T09:24:31Z`, "Deploy complete") |
| Production Worker / target version ID (if applicable) | `learn-mcp-step-18-production` / `<version-id or not deployed>` |
| Verification started (UTC) | `<YYYY-MM-DDTHH:MM:SSZ>` |
| Verification completed (UTC) | `<YYYY-MM-DDTHH:MM:SSZ>` |
| Verified by | `<name>` |
| Reviewed by | `<name>` |

## 3. Automated and script checks

Record the exact command, exact candidate SHA, UTC timestamp, result, and evidence location.
For any `FAIL` or `BLOCKED`, state the cause and finding ID. Do not record `PASS` from an
earlier commit or an unclean tree.

| ID | Check | Exact command (run from `step-18-deploy-and-test/`) | Candidate SHA | Run at (UTC) | Result | Evidence (log/CI link/output summary/artifact path) | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- |
| A1 | Typecheck | `npm run typecheck` | `0cce94dd4eccf363efe53fba361cfcd880b4d4ab` | `2026-12-22T09:22:03Z-09:22:07Z` | `PASS` | CI run https://github.com/mahnooransari78/learn-mcp/actions/runs/51020953862, job `verify-step-18` (job id 157520544474), step "Typecheck" completed/success; run `head_sha` = `0cce94dd4eccf363efe53fba361cfcd880b4d4ab` | GitHub Actions jobs API step conclusion and timestamps; exact CI command is `npm run typecheck` |
| A2 | Offline Node tests | `npm run test:offline` | `0cce94dd4eccf363efe53fba361cfcd880b4d4ab` | `2026-12-22T09:22:07Z-09:22:12Z` | `PASS` | CI run https://github.com/mahnooransari78/learn-mcp/actions/runs/51020953862, job `verify-step-18` (job id 157520544474), step "Offline node tests (no database needed)" completed/success; run `head_sha` = `0cce94dd4eccf363efe53fba361cfcd880b4d4ab` | GitHub Actions jobs API step conclusion and timestamps; exact CI command is `npm run test:offline` |
| A3 | Worker tests (includes MCP catalogue, annotations, widget resource tests) | `npm run test:worker` | `0cce94dd4eccf363efe53fba361cfcd880b4d4ab` | `2026-12-22T09:22:12Z-09:22:43Z` | `PASS` | CI run https://github.com/mahnooransari78/learn-mcp/actions/runs/51020953862, job `verify-step-18` (job id 157520544474), step "Worker tests" completed/success; run `head_sha` = `0cce94dd4eccf363efe53fba361cfcd880b4d4ab` | GitHub Actions jobs API step conclusion and timestamps; exact CI command is `npm run test:worker`; individual test counts are in the job log (not downloaded) |
| A4 | Architecture guard (9 checks) | `bash scripts/check-architecture.sh` | `0cce94dd4eccf363efe53fba361cfcd880b4d4ab` | `2026-12-22T09:22:43Z-09:22:43Z` | `PASS` | CI run https://github.com/mahnooransari78/learn-mcp/actions/runs/51020953862, job `verify-step-18` (job id 157520544474), step "Architecture checks" completed/success; run `head_sha` = `0cce94dd4eccf363efe53fba361cfcd880b4d4ab` | GitHub Actions jobs API step conclusion and timestamps; exact CI command is `bash scripts/check-architecture.sh` |
| A5 | Eval cases vs committed tool snapshot | `npm run evals:dry -- --tools-file evals/tools.snapshot.json` | `0cce94dd4eccf363efe53fba361cfcd880b4d4ab` | `2026-12-22T09:24:19Z-09:24:20Z` | `PARTIAL` | CI run https://github.com/mahnooransari78/learn-mcp/actions/runs/51020953862, job `eval-staging` (job id 157522126859), step "Validate eval cases against the tool snapshot (deterministic, no Anthropic key)" completed/success; run `head_sha` = `0cce94dd4eccf363efe53fba361cfcd880b4d4ab`. Output: 30 cases selected from 30 (eval set 1.0.0), 9 read-only connector cases, 31 tools in the snapshot, 17 read-only tools; no Claude API request. | Snapshot dry run passed, but this is not a live staging `tools/list` comparison and not an LLM result. Live staging `tools/list` comparison and registration review remain `NOT RUN` (section 5). Snapshot hash/diff not recorded. |
| A6 | Widget build | `npm run build:widgets` | `0cce94dd4eccf363efe53fba361cfcd880b4d4ab` | `2026-12-22T12:29:03Z-12:29:06Z` | `PASS` | Local run (not CI) from `step-18-deploy-and-test/` at HEAD = `0cce94dd4eccf363efe53fba361cfcd880b4d4ab`, tracked tree clean except `VERIFICATION.md` before and after. Output: built `orders-table.html`, `sales-chart.html`, `order-form.html`, `task-status.html` (4 widgets), no errors; no tracked file changed by the build. | `scripts/build-widgets.mjs` throws an error if generated HTML matches `<script|link|img|source ... src|href="http(s)://..."`, so the successful build includes that external-URL check for those tags; the build output did not print a separate "no external URL" line. |
| A7 | Retrieval evaluation (deterministic baseline, staging) | `npm run eval:retrieval` with `APP_DATABASE_URL=<staging app_connector>` | `0cce94dd4eccf363efe53fba361cfcd880b4d4ab` | `2026-12-22T09:24:20Z-09:24:26Z` | `PASS` | CI run https://github.com/mahnooransari78/learn-mcp/actions/runs/51020953862, job `eval-staging` (job id 157522126859), step "Run deterministic retrieval eval baseline against staging" completed/success; run `head_sha` = `0cce94dd4eccf363efe53fba361cfcd880b4d4ab`. Output: 10/10 on-topic found in top 3 with document and line; 2/2 off-topic abstained; "All metrics pass". Staging DB host matches the staging Hyperdrive/Neon host (host-only; hostname not reproduced). | Ran in "Embeddings mode: test (deterministic, no network)" with 36 passages in a session-local temp schema: no Workers AI and not the real staging policy data. Validates retrieval logic and abstention, not real-embedding quality. |
| A8 | Cross-tenant / RLS database tests against staging | `npx tsx --env-file-if-exists=.dev.vars --import ./test/dns-retry.ts --test --test-concurrency=1 tests/tenancy/cross-tenant.test.ts tests/tenancy/invariants.test.ts test/tenant-isolation.test.ts test/rls-matrix.test.ts test/search-isolation.test.ts` with staging connector-role env | — | — | `WAIVED` | — | **`WAIVED` by owner decision (Mahnoor Ansari):** A8 was not an original Step 18 requirement; it was added to the alternative verification method and is dropped. The database-level suite was not run against staging for `C`; never record it as `PASS`. Replaced by the manual tenant-safety cases in the cross-client test plan and the `REVIEW.md` tenant isolation review. |
| A9 | Deploy target — staging | `npm run check:deploy-target -- --mode staging` | `0cce94dd4eccf363efe53fba361cfcd880b4d4ab` | `2026-12-22T09:23:21Z-09:23:22Z` | `PASS` | CI run https://github.com/mahnooransari78/learn-mcp/actions/runs/51020953862, job `deploy-staging` (job id 157521564603), step "Check deploy target (staging)" completed/success; run `head_sha` = `0cce94dd4eccf363efe53fba361cfcd880b4d4ab`. CI step output ran for `learn-mcp-step-18@0.2.0` and printed that Hyperdrive `2389da9e57cf4139bf0e10101c1bb6ed` (staging) and the expected database use the same Neon host (host matches; hostname not reproduced here, no connection string). | Records only what the `check:deploy-target` script printed; no separate independent verification of resource distinctness is claimed. Owner decision 2026-12-21 accepts HTTPS `workers.dev` host. |
| A10 | Deploy target — production (if deploying production) | `npm run check:deploy-target -- --mode production` | `<C>` | `<UTC>` | `NOT RUN` or `BLOCKED` | | Current config has `REPLACE_WITH_PRODUCTION_*` placeholders and uses `workers.dev`. Required before production: real separate resources, HTTPS `workers.dev` `publicUrl` matching the configured Worker name, distinct production/staging hosts, and `check:deploy-target` exit 0. Owner decision 2026-12-21 accepts `workers.dev` (former B-1 custom-domain requirement waived); no custom domain is required. Placeholders still block until replaced. |
| A11 | CI run (`verify-step-18`, `deploy-staging`, `eval-staging`) for exact SHA | `.github/workflows/ci.yml` run link | `0cce94dd4eccf363efe53fba361cfcd880b4d4ab` | `2026-12-22T09:21:15Z-09:24:31Z` | `PASS` | CI run https://github.com/mahnooransari78/learn-mcp/actions/runs/51020953862 (run 6, attempt 1, conclusion `success`, `head_sha` = `0cce94dd4eccf363efe53fba361cfcd880b4d4ab`): `verify-step-18` success; `deploy-staging` success with log "Deploy complete", staging URL `https://learn-mcp-step-18-staging.learn-mcp-steps.workers.dev`, Current Version ID `342b6a4f-e2c9-4976-a98c-ba2cf108a742` (matches Cloudflare deployments list 100% deployment `75725c79-90c0-422e-a0e6-128952441150`); `eval-staging` actually ran and succeeded (job id 157522126859, steps "Validate eval cases against the tool snapshot" and "Run deterministic retrieval eval baseline against staging" completed/success). `.github/workflows/ci.yml` `eval-staging` has `needs: deploy-staging` and `if: needs.deploy-staging.result == 'success' && needs.deploy-staging.outputs.deployed == 'true'`, so its run proves `deployed == 'true'`. | `deploy-production` was skipped as expected (manual workflow only); optional LLM eval step skipped (waived by owner decision 2026-12-21). Automatic staging deployment is not approved production release (I-1/I-2); CI does not enforce review/alternative-verification/manual gates. |
| A12 | Paid LLM tool-selection evals (original Step 18 requirement waived by owner decision 2026-12-21) | Optional `npm run evals` and optional CI LLM step (record `--part`/`--only` if used) | — | — | `WAIVED` | | Owner decision waives the paid Anthropic LLM evaluation gate; `ANTHROPIC_API_KEY`, `EVAL_MCP_TOKEN`, and `STAGING_MCP_URL` are not required for release. Deterministic `eval-staging` (A5, A7, A11) remains mandatory and fail-closed. Optional LLM runs, if any, are supplementary only with candidate SHA, staging URL/version, model, and case totals recorded separately; they are not an oracle comparison and do not gate release. |
| A13 | Automated browser verification | — | — | — | `NOT AVAILABLE` | No browser automation exists in this repository | Use manual rows in section 4 |
| A14 | Oracle comparison (original requirement waived by owner decision 2026-12-21) | — | — | — | `WAIVED` | Original oracle procedure/baseline is `NOT AVAILABLE` (no procedure, baseline, command, or pass criterion exists; see section 6). Owner decision 2026-12-21 waives the original oracle comparison; never record it as `PASS`. | Required replacement is A15 and section 6. |
| A15 | Alternative verification method (owner decision 2026-12-21; replaces waived oracle comparison) | See section 6 and `docs/agentic-app-verification.md` section 3.1 | `<C>` | `<UTC>` | `NOT RUN` | | **Required replacement gate:** release-evidence triangulation passes only when the five remaining components in section 6 are `PASS` with fresh evidence for exact `C` and component 4 is `WAIVED` by owner decision; any missing/failed/stale/`BLOCKED`/unrun remaining component blocks production. |

## 4. Manual browser and client verification

Procedure: `evals/manual-test-plan.md` (31 tools and 4 widgets). Record results in
`evals/manual-pass.md` and summarize the exact candidate/staging evidence here. Use staging,
never production.

**Environment and accounts used**

| Field | Value |
| --- | --- |
| Candidate SHA deployed to staging | `<C>` |
| Staging URL / Worker version ID | `<URL> / <version-id>` |
| Test company / org ID | `<company name and ID>` |
| Admin account role/identifier | `<admin role; do not record password/token>` |
| Member account role/identifier | `<member role; do not record password/token>` |
| Date/time of manual pass (UTC) | `<UTC>` |
| Client versions / plans (if visible) | `<claude.ai / Claude Desktop / ChatGPT details>` |
| Evidence paths (screenshots/recordings) | `<paths>` |

**Client results**

| Surface / case group | claude.ai | Claude Desktop | ChatGPT | Evidence / notes |
| --- | --- | --- | --- | --- |
| OAuth sign-in, connection, company selection, `list_my_companies` (T01) | `NOT RUN` | `NOT RUN` | `NOT RUN` | |
| Full manual test plan T01–T31 (or state exact affected subset approved by owner) | `NOT RUN` | `NOT RUN` | `NOT RUN` | Record per-tool results in `evals/manual-pass.md`; do not claim earlier server results as fresh |
| `orders-table` widget (`list_orders`; Load more) | `NOT RUN` | `NOT RUN` | `NOT RUN` (readable text fallback expected) | |
| `sales-chart` widget (`get_sales_summary`) | `NOT RUN` | `NOT RUN` | `NOT RUN` (readable text fallback expected) | |
| `order-form` widget (`show_order_form`; submit calls `create_order`) | `NOT RUN` | `NOT RUN` | `NOT RUN` (fallback expected) | |
| `task-status` widget / task status text (`start_sales_report`, `get_report_status`) | `NOT RUN` | `NOT RUN` | `NOT RUN` | Where client supports Tasks/MCP Apps; otherwise text status |
| Confirmation before writes/destructive actions (elicitation or two-call fallback) | `NOT RUN` | `NOT RUN` | `NOT RUN` | Check refusal/recovery and confirmation boundary |
| Admin success and member refusal (clear 403, no leak) | `NOT RUN` | `NOT RUN` | `NOT RUN` | Use separate member connection/profile per plan |
| Tenant safety (no other company data, no switch-company tool, no tenant ID arguments) | `NOT RUN` | `NOT RUN` | `NOT RUN` | Note exact cases checked |
| Semantic search citations/abstention (`search_sales_policy`, `find_products`) | `NOT RUN` | `NOT RUN` | `NOT RUN` | Must cite or abstain; no invented policy |
| Events (`list_recent_events` and next steps) | `NOT RUN` | `NOT RUN` | `NOT RUN` | |
| Failure log / follow-ups | `NOT RUN` | `NOT RUN` | `NOT RUN` | Link to `evals/manual-pass.md` failure rows |

## 5. Tool, widget, schema, and annotation verification

| Item | Required evidence | Result | Reviewer / notes |
| --- | --- | --- | --- |
| Exact tool catalogue (31 tools) | `npm run test:worker`, specifically `test/registration.worker.test.ts` output | `NOT RUN` | |
| Every tool has title, description >40 chars, and four boolean safety hints | Same Worker test output | `NOT RUN` | |
| No company/user/tenant ID input in any tool schema | Same Worker test output plus manual review of live staging `tools/list` | `NOT RUN` | |
| Schemas tight: required fields, enums, bounds, date validation, no wildcards | Manual review of changed tools/live staging `tools/list` | `NOT RUN` | |
| Descriptions clear, non-overlapping, accurate about side effects/confirmation/citations | Manual review; paid LLM evals are waived by owner decision 2026-12-21 and are not a required gate; they do not replace this review | `NOT RUN` | |
| Annotations accurate (`readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`) | Manual review and test output | `NOT RUN` | |
| Eval snapshot matches intended tool definitions | `npm run evals:dry -- --tools-file evals/tools.snapshot.json` output; if refreshed, diff reviewed | `NOT RUN` | Record snapshot hash/commit |
| Widget resources: exactly 4 `ui://stockroom/*.html`, MCP Apps MIME type, HTML served | `npm run test:worker` output (`registration.worker.test.ts`) | `NOT RUN` | |
| Widget rendering and interaction in claude.ai, Claude Desktop, ChatGPT fallback | Manual rows in section 4 and `evals/manual-pass.md` | `NOT RUN` | No automated browser check exists |
| No prompts; skills over MCP served as intended | `npm run test:worker` output and review | `NOT RUN` | |

## 6. Oracle comparison evidence — waived by owner decision; alternative verification method

**Original result: `NOT AVAILABLE` — missing prerequisite. Owner decision (recorded
2026-12-21): `WAIVED` — the original oracle comparison requirement is waived.**

Searches of this repository and its Git history/refs found no oracle comparison procedure,
command, script, data set, baseline, pass criterion, or artifact. The originally referenced
`docs/agentic-app-verification.md` did not exist before this documentation pass and no
recoverable oracle procedure was present elsewhere.

- The deterministic retrieval evaluation (`npm run eval:retrieval`) is a retrieval baseline
  only and is **not** an oracle comparison.
- Optional LLM tool-selection evals (`npm run evals`) are **not** an oracle comparison and
  are waived/non-gating by owner decision 2026-12-21.
- The original oracle comparison must be recorded as `WAIVED` by owner decision, never
  `PASS`; do not record `PASS` for an oracle procedure that was never run.
- **Owner-approved replacement gate — release-evidence triangulation.** The owner waives the
  unavailable original oracle comparison and requires this concrete alternative verification
  method for every production release. It is a required release gate, not an oracle
  comparison, and does not replace the other required checks.

### 6.1 Alternative verification method — pass criteria

Record `PASS` for the alternative method only when the **five remaining components below** are
`PASS` and component 4 is `WAIVED` by owner decision, with fresh evidence for the exact
candidate commit `C` (full 40-character SHA) and a clean working tree, and the reviewer's
spot-check confirms the records. Record the evidence in the indicated rows/sections of this
file and in `REVIEW.md`/`evals/manual-pass.md` as applicable.

1. **Offline automated checks pass for `C`:** `npm run typecheck`, `npm run test:offline`,
   `npm run test:worker`, `bash scripts/check-architecture.sh` (all nine checks), and
   `npm run build:widgets` (all four widgets build with no external URL error). Evidence:
   rows A1–A4 and A6, with candidate SHA, UTC timestamps, exit codes, output summaries or CI
   links.
2. **Staging is actually deployed and the deterministic evaluation gate succeeds for `C`:**
   CI run for the exact candidate SHA shows `deploy-staging` succeeded with output
   `deployed == 'true'` and `eval-staging` actually ran and succeeded. `eval-staging` runs
   `npm run evals:dry -- --tools-file evals/tools.snapshot.json` (30/30 cases, 31/31 tools,
   9/9 connector cases read-only) and `npm run eval:retrieval` against the staging Neon
   branch `app_connector` role (10/10 on-topic questions return the expected document and
   line in the top three; 2/2 off-topic questions abstain). Record the staging URL,
   Cloudflare Worker version ID, and database host only (never connection strings). Missing
   `DEPLOY_DATABASE_URL`, a skipped job, or any failed deterministic check fails the gate
   and keeps production blocked (rows A5, A7, A11; I-2).
3. **Tool/widget contract and live catalogue review pass for `C`:** `test/registration.worker.test.ts`
   passes (31 tools; nonempty titles; descriptions > 40 characters; four boolean safety
   hints; no company/user/tenant ID inputs; four `ui://stockroom/...` widget resources and
   mappings; no prompts); reviewer inspects live staging `tools/list` against
   `evals/tools.snapshot.json` and the previous release for every added, removed, or changed
   tool/resource/widget; schemas are tight, descriptions accurate/non-misleading, annotations
   match side effects/confirmation, and widget mappings/fallback text are correct. If tool
   definitions changed intentionally, the refreshed snapshot diff is reviewed and its hash
   recorded; do not refresh only to hide a failure (rows A3, A5; section 5; `evals/tools.snapshot.json`).
4. **Staging database-dependent cross-tenant/RLS suite (row A8) — owner-waived; replaced by
   the manual tenant-safety cases in the cross-client test plan and the `REVIEW.md` tenant
   isolation review:** A8 was not an original Step 18 requirement; it was added to this
   alternative verification method and is dropped by owner decision (Mahnoor Ansari). The
   database-level suite was not run against staging for `C`; record component 4 as `WAIVED`,
   not `PASS`. Replacement evidence is the manual tenant-safety cases in
   `evals/manual-test-plan.md` (component 5) and the tenant isolation review in `REVIEW.md`
   (component 6).
5. **Fresh manual cross-client expected-outcome pass is complete for `C`:** complete
   `evals/manual-test-plan.md` against the staging deployment for `C` and record per-case
   results in `evals/manual-pass.md` and section 4. Cover all 31 tools and all four widgets
   in **claude.ai, Claude Desktop, and ChatGPT** (ChatGPT verifies the readable widget
   fallback where MCP Apps widgets are not supported), and all 10 confirmation tools in all
   three clients where supported. For each case record expected and observed tool plus
   arguments (no company/user IDs), widget rendering/interaction or fallback, confirmation
   before writes/destructive actions, admin success and member non-leaking refusal, tenant
   safety, semantic-search citation/abstention, Events behavior, and any failure. Include
   client names/versions, date/time UTC, account roles (never passwords/tokens), staging
   URL and Worker version ID, and screenshot/recording references. No row may be
   `NOT RUN`; do not reuse earlier-server evidence.
6. **Reviewer comparison and sign-off pass for `C`:** the reviewer independently spot-checks
   at least one recorded result from each evidence stream against the live command, CI run,
   test output, log, or artifact for the same candidate `C`; `VERIFICATION.md` matches `C`
   under the `C`/`D` convention; `REVIEW.md` and release plan approval are recorded; zero
   open blocking findings; any fix after `C` creates a new candidate and reruns affected
   checks. Record the reviewer name, date/time UTC, and spot-check evidence.

**Pass/fail rule:** the alternative verification gate is `PASS` only when the five remaining
components are `PASS` with recorded evidence for `C` and component 4 is `WAIVED` by owner
decision, the manual expected-versus-observed pass has zero unexplained discrepancies (wrong
tool/arguments, missing citation or abstention failure, missing confirmation, role/tenant
leak, broken widget/fallback, or any failed case), and the reviewer spot-check succeeds. If
any remaining component is missing, `NOT RUN`, `BLOCKED`, `FAIL`, stale for another commit,
or relies on a green workflow with skipped jobs, the alternative gate is **not passed** and
production is prohibited. Record the original oracle comparison as `WAIVED`; never record it
as `PASS`.

| Field | Value |
| --- | --- |
| Original oracle procedure / baseline source | `NOT AVAILABLE` |
| Original oracle comparison result | `WAIVED` by owner decision 2026-12-21 (never `PASS`) |
| Owner decision rationale | Original procedure/baseline unavailable; replaced by release-evidence triangulation |
| Alternative verification method result for candidate `C` | `NOT RUN` |
| Evidence rows/artifacts for components 1–6 | Component 1 (offline automated checks): `PASS` — A1–A4 `PASS` via CI run https://github.com/mahnooransari78/learn-mcp/actions/runs/51020953862 and A6 `PASS` via local `npm run build:widgets` run for `C` (`0cce94dd4eccf363efe53fba361cfcd880b4d4ab`, 4 widgets built). Component 2 (staging deployed and deterministic evaluation gate): `PASS` — A11 `PASS` (deployed, "Deploy complete", staging URL, version ID, eval-staging ran/succeeded), A7 `PASS` (10/10 on-topic, 2/2 off-topic abstain; deterministic test embedder/temp schema caveat in A7), A5 snapshot dry run passed (30/30 cases, 9 connector cases, 31 tools; row remains `PARTIAL` for the missing live staging `tools/list` comparison, which belongs to component 3); database host matches staging host. Component 3: `NOT RUN`. Component 4: `WAIVED` by owner decision (A8 dropped; not run). Components 5–6: `NOT RUN`. |
| Reviewer spot-check reference | `<reviewer/date/evidence>` |

## 7. Tenant isolation, authorization, and secrets evidence

Record evidence for each item; link test output or review finding IDs.

| Evidence item | Required source / artifact | Result | Reviewer / notes |
| --- | --- | --- | --- |
| Identity from verified token only; no tenant/user args; no switch-company tool | `test/registration.worker.test.ts`, `test/isolation.worker.test.ts`, `tests/tenancy/invariants.test.ts` output + review | `NOT RUN` | |
| Membership/role re-checked on every request; removal/demotion takes effect | `tests/tenancy/invariants.test.ts` output + review of new paths | `NOT RUN` | |
| RLS forced with `USING`/`WITH CHECK`; connector role no `BYPASSRLS`; transaction-local `set_config` | `test/rls-matrix.test.ts`, `tests/tenancy/invariants.test.ts` output + migration review | `NOT RUN` | |
| Cross-tenant reads/writes blocked, including semantic search and dedicated tier | `tests/tenancy/cross-tenant.test.ts`, `test/tenant-isolation.test.ts`, `test/search-isolation.test.ts` output | `NOT RUN` | |
| Shared vs dedicated routing tenant-scoped; no owner `DATABASE_URL` in Worker path | Code/config review and tests | `NOT RUN` | |
| KV keys, Durable Object names, caches, logs tenant-scoped; caller-dependent results private | Tests (`test/user-state-names.test.ts`, isolation/protocol tests) + code review | `NOT RUN` | |
| Background messages/Workflows/tasks/events carry envelope and re-check authority before consequential actions | Relevant Worker/Node tests + code review | `NOT RUN` | |
| Confirmations sealed/bound/expiring; missing/short secret fails closed; two-call fallback checked | `test/confirmation.test.ts`, `test/confirmation.worker.test.ts`, manual confirmation rows | `NOT RUN` | |
| Scopes (`sales:read`, `sales:write`, `admin:members`) and role second guard; member refusals non-leaking | `test/scopes.worker.test.ts`, `test/isolation.worker.test.ts`, `test/oauth-hardening.worker.test.ts`, manual member checks | `NOT RUN` | |
| Rate/protocol/audit limits; no secrets/arguments/output in logs, traces, errors, audit | `test/audit-log.test.ts`, `test/telemetry.test.ts`, `test/secret-hygiene.test.ts`, `test/write-limit.worker.test.ts`, `test/protocol-limit*.test.ts`, `test/tool-limit-guard.test.ts` + review | `NOT RUN` | |
| Staging and production share no D1, KV, Neon branch, Hyperdrive, queue, Workflow, Durable Object namespace, or secret | Deploy-target output + separate resource/secret confirmation | `NOT RUN` / `BLOCKED` | Current config still has production placeholders; secrets separation is manual evidence |
| No secrets committed; `.dev.vars*` untracked except example; no hard-coded account ID/secret literals | Architecture guard output, `test/secret-hygiene.test.ts`, `git status` review | `NOT RUN` | |
| Logs/traces observation available or limitation recorded honestly | Manual Cloudflare observation record or `BLOCKED` with permission error | `NOT RUN` | Read-only check 2026-12-21: `cf o11y telemetry keys` and `cf o11y telemetry query` exited 0 and returned staging invocation logs with `$workers.scriptVersion.id`, `$workers.scriptName`, `$metadata.requestId`, and `$metadata.rayId`; earlier logs 403 note superseded. Fresh drill evidence still required; traces not yet checked. |

## 8. Practice rollback and deployment evidence

Practice rollback must be performed on staging, never as a production drill. Record exact
commands, version IDs, timestamps, and results.

| Field | Value |
| --- | --- |
| Practice rollback run at (UTC) | `PASS` — owner approval received 2026-12-21T17:55Z UTC; baseline 2026-12-21T18:04:31Z UTC; Phase 1 completed 2026-12-21T18:05:04Z-18:05:13Z UTC; Phases 2-4 completed 2026-12-22T05:18:44Z-05:24:37Z UTC; final state verified 2026-12-22T05:25:01Z UTC |
| Staging Worker | `learn-mcp-step-18-staging` |
| Version before drill | `773ae18b-865a-4604-aa77-5c841565883a` (v4; restored to 100%) |
| Known-good/tagged version deployed or rolled back to | Intended original rollback target: `b9ff75a7-9b7f-4c03-84dd-30e5f6e9061d` (v3 approved code; direct rollback remains `BLOCKED`). Approved replacement version: `b9a13168-0485-42cf-b9e5-a5a529e21a6d` (tag `restore-approved-v3-code`; tested by override in deployment `ca7f828d-c378-4503-a73b-0e9fc2ef5ffc`, promoted to 100% in deployment `3fe70369-c429-4ad2-b959-84b164eaa926`) |
| Rollback target returned to | v4 `773ae18b-865a-4604-aa77-5c841565883a` at 100% in deployment `93050b33-fb42-443d-95dc-2737f8f38bf7` (2026-12-22T05:23:56.986061Z) — original direct v3 rollback remains `BLOCKED` by Cloudflare error 10220; replacement-version recovery drill `PASS`; staging only |
| Commands run (verified CLI syntax) | Prior upload: `npx cf workers versions create --mode staging --worker learn-mcp-step-18-staging --tag restore-approved-v3-code --message "Approved v3 code with current staging bindings inherited"` (no `--secrets-file`). Baseline/preflight: `deployments list/get`, `versions get`, `cf o11y telemetry keys/query`, `deployments create --dry-run`, `curl.exe` discovery probes, and staging `/mcp` 401 probe (read-only). Step 1 at 2026-12-21T18:05:04Z-18:05:13Z UTC: `npx cf workers deployments create --worker learn-mcp-step-18-staging --strategy percentage --versions '[{\"version_id\":\"773ae18b-865a-4604-aa77-5c841565883a\",\"percentage\":100},{\"version_id\":\"b9a13168-0485-42cf-b9e5-a5a529e21a6d\",\"percentage\":0}]' -q` (exit 0), then `deployments get ca7f828d-c378-4503-a73b-0e9fc2ef5ffc --worker learn-mcp-step-18-staging -q` and `deployments list --worker learn-mcp-step-18-staging -q` (exit 0). Step 2 at 2026-12-22T05:18:37Z-05:19:10Z UTC: temporary OAuth+MCP drill client (outside repo; credentials/tokens/auth headers not printed) completed normal OAuth and called `list_my_companies` on `/mcp` with `Cloudflare-Workers-Version-Overrides: learn-mcp-step-18-staging="b9a13168-0485-42cf-b9e5-a5a529e21a6d"` on every request, plus a normal no-override `GET /`; `cf o11y telemetry query` (exit 0) proved serving versions by `$metadata.rayId`. Step 3 at 2026-12-22T05:22:07Z-05:23:34Z UTC: `npx cf workers deployments create --worker learn-mcp-step-18-staging --strategy percentage --versions '[{\"version_id\":\"b9a13168-0485-42cf-b9e5-a5a529e21a6d\",\"percentage\":100}]' -q` (exit 0), `deployments get 3fe70369-c429-4ad2-b959-84b164eaa926 --worker learn-mcp-step-18-staging -q`, `deployments list --worker learn-mcp-step-18-staging -q`, fresh OAuth sign-in + one `list_my_companies` call, and `cf o11y telemetry query` (all exit 0). Step 4 at 2026-12-22T05:23:49Z-05:24:51Z UTC: `npx cf workers deployments create --worker learn-mcp-step-18-staging --strategy percentage --versions '[{\"version_id\":\"773ae18b-865a-4604-aa77-5c841565883a\",\"percentage\":100}]' -q` (exit 0), `deployments get 93050b33-fb42-443d-95dc-2737f8f38bf7 --worker learn-mcp-step-18-staging -q`, `deployments list --worker learn-mcp-step-18-staging -q`, fresh OAuth sign-in + one `list_my_companies` call, and `cf o11y telemetry query` (all exit 0). No bypass flag, force option, secret/schema/cloud-config/code change, commit, or push occurred; the drill created normal staging auth/OAuth rows (see staging data note below). |
| Rollback result / traffic serving version | `PASS` — replacement-version recovery drill completed on staging only. Original direct rollback remains `BLOCKED` by Cloudflare error 10220 (`ENTERPRISE_APP_DATABASE_URL` changed after v3). Step 1 deployment `ca7f828d-c378-4503-a73b-0e9fc2ef5ffc` (v4:100, replacement:0); Step 3 promotion deployment `3fe70369-c429-4ad2-b959-84b164eaa926` (replacement:100); Step 4 restore deployment `93050b33-fb42-443d-95dc-2737f8f38bf7` (v4:100, replacement absent). Final traffic: v4 `773ae18b-865a-4604-aa77-5c841565883a` 100%. |
| Post-upload/pre-deployment verification evidence | New version modules: 13/13 byte-identical to v3 `b9ff75a7-9b7f-4c03-84dd-30e5f6e9061d`; bindings: 12/12 match v4 `773ae18b-865a-4604-aa77-5c841565883a`; 3/3 `secret_text` bindings inherited (`BETTER_AUTH_SECRET`, `ENTERPRISE_APP_DATABASE_URL`, `MCP_CONFIRMATION_SECRET`; values not printed). Exports and compatibility date match v4. |
| `/mcp` sign-in and one read tool verified after rollback | `PASS` — Step 2 override test (`list_my_companies`, role admin/tier shared, 200) served by replacement `b9a13168-0485-42cf-b9e5-a5a529e21a6d`; normal no-override request served by v4 `773ae18b-865a-4604-aa77-5c841565883a`. Step 3 post-promotion fresh OAuth sign-in + `list_my_companies` (200) served by replacement; Step 4 post-restore fresh OAuth sign-in + `list_my_companies` (200) served by v4. All correlated in Workers Logs (5/5 rays per phase; see phase rows). |
| Duration / anomalies | Baseline `2026-12-21T18:04:31Z`; Step 1 `2026-12-21T18:05:04Z-18:05:13Z` (~9 s); Step 2 `2026-12-22T05:18:37Z-05:19:10Z`; Step 3 promotion `2026-12-22T05:22:07Z-05:22:14Z` and test through `05:23:34Z`; Step 4 restore `2026-12-22T05:23:49Z-05:23:57Z` and test through `05:24:51Z`; final state check `2026-12-22T05:25:01Z`. No command failures, ignored overrides, retries, or anomalies occurred; overnight pause between Step 1 and Step 2 was only for missing authenticated staging admin access and was resolved through the owner-approved Step 2 method amendment (MCP Inspector was rejected with `invalid_redirect_uri`; a temporary custom OAuth client completed normal sign-up and sign-in). |
| Staging deploy target and staging CI deployment for candidate | `PASS` for candidate `C` (`0cce94dd4eccf363efe53fba361cfcd880b4d4ab`): A9 `PASS` — CI run https://github.com/mahnooransari78/learn-mcp/actions/runs/51020953862, job `deploy-staging`, step "Check deploy target (staging)" success for `learn-mcp-step-18@0.2.0`; Hyperdrive `2389da9e57cf4139bf0e10101c1bb6ed` (staging) and the expected database use the same Neon host (host matches; no connection string; no separate resource-distinctness claim). A11 `PASS` — same CI run: `verify-step-18` success, `deploy-staging` success with "Deploy complete", staging URL `https://learn-mcp-step-18-staging.learn-mcp-steps.workers.dev`, Current Version ID `342b6a4f-e2c9-4976-a98c-ba2cf108a742`, and deterministic `eval-staging` actually ran and succeeded; Cloudflare deployments list shows deployment `75725c79-90c0-422e-a0e6-128952441150` serving that version at 100%. See rows A9 and A11. |
| Production rollback target version ID (record only; do not run a production drill) | `<version-id or none>` |
| Gradual rollout plan / owner-approved thresholds (if used) | Owner approval recorded in this section: staging only, Steps 1-4 (add at 0%, override test, promote to 100%, restore v4 to 100%); exact steps in [`RELEASE_CHECKLIST.md`](RELEASE_CHECKLIST.md#replacement-version-recovery-drill-pass) |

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
`b9a13168-0485-42cf-b9e5-a5a529e21a6d`). Staging now serves candidate `C`'s version
`342b6a4f-e2c9-4976-a98c-ba2cf108a742` at 100% in deployment
`75725c79-90c0-422e-a0e6-128952441150`. The drill is a historical operational record, not
evidence for candidate `C` (`0cce94dd4eccf363efe53fba361cfcd880b4d4ab`).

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
| `B-1` | **Custom-domain requirement waived by owner decision 2026-12-21; HTTPS `workers.dev` URLs accepted.** Original Step 18 README required a production custom domain; `config/environments.ts` uses `domains: []` and `workersDev: true` for staging/production, and `scripts/check-deploy-target.ts` accepts that HTTPS `workers.dev` shape. The requirement is **accepted/waived**, not fixed or verified. Production/staging must still have distinct HTTPS `workers.dev` `publicUrl` hosts matching config, deploy-target checks passing for `C`, and real separate production resources (placeholders still block). | `accepted` (owner decision 2026-12-21) | | Replacement checks: A9, A10, A15; replace placeholders and run target checks |
| `B-2` | **Paid Anthropic LLM evaluation requirement waived by owner decision 2026-12-21; deterministic staging evaluation remains mandatory and fail-closed.** Original README required the step 17 automated eval script against staging with `ANTHROPIC_API_KEY` as a CI secret and a release block on pass-rate drop. Current CI treats LLM evals as optional/non-gating; `ANTHROPIC_API_KEY`, `EVAL_MCP_TOKEN`, and `STAGING_MCP_URL` are not required. The paid LLM gate is **accepted/waived**, not fixed or verified. `eval-staging` deterministic checks (`evals:dry` + `eval:retrieval`) must remain mandatory/fail-closed, and their actual run/success for `C` must be recorded. | `accepted` (owner decision 2026-12-21) | | Replacement checks: A5, A7, A11, A15; do not weaken deterministic CI gate |
| `B-001` | `<add candidate-specific blocker here>` | `open` | | |

### Important findings

| ID | Finding and evidence | Status (open / fixed / accepted) | Fix commit / owner acceptance | Checks rerun + evidence updated |
| --- | --- | --- | --- | --- |
| `I-001` | `<none recorded>` | | | |

### Minor findings

| ID | Finding and evidence | Status (open / fixed / tracked) | Follow-up owner/reference |
| --- | --- | --- | --- |
| `M-001` | `<none recorded>` | | |

### Departures from the approved plan

| ID | Departure and reason | Owner approval (date/reference) | Revised plan / checks affected |
| --- | --- | --- | --- |
| `D-001` | `<none recorded>` | `<required before continuing>` | |

### Required status summary

| Gate | Status | Evidence / finding reference |
| --- | --- | --- |
| All required automated/CI checks green for exact candidate `C` | `PARTIAL` | A1–A4 `PASS`, A6 `PASS`, A7 `PASS`, A9 `PASS`, A11 `PASS`; A5 `PARTIAL`, so not all required checks are green. Includes mandatory fail-closed deterministic staging evaluation (A5, A7, A11); paid LLM evals waived by owner decision 2026-12-21. |
| Workers.dev HTTPS URL policy verified for production (owner decision 2026-12-21; former B-1 custom-domain requirement waived) | `NOT RUN` / `BLOCKED` | Accepted policy: HTTPS `workers.dev` `publicUrl`, distinct staging/production hosts, no custom domain required; production placeholders still block until resources configured; run A9/A10 |
| Mandatory deterministic staging evaluation (paid LLM eval waived by owner decision 2026-12-21; former B-2) | `PASS` | A11 `PASS` (CI run https://github.com/mahnooransari78/learn-mcp/actions/runs/51020953862: `deploy-staging` "Deploy complete", version `342b6a4f-e2c9-4976-a98c-ba2cf108a742`, `eval-staging` actually ran and succeeded) and A7 `PASS` (10/10 on-topic in top 3 with document and line, 2/2 off-topic abstained, "All metrics pass"); A5 snapshot dry run passed (30/30 cases, 9 connector cases, 31 tools; row remains `PARTIAL` for missing live `tools/list` comparison). Caveat from A7: retrieval eval ran in "Embeddings mode: test (deterministic, no network)" with 36 passages in a session-local temp schema — no Workers AI and not the real staging policy data; it validates retrieval logic and abstention, not real-embedding quality. |
| Staging actually deployed (`deploy-staging` output `deployed == 'true'`) and deterministic `eval-staging` succeeded for exact `C` | `PASS` | A11 `PASS`: CI run https://github.com/mahnooransari78/learn-mcp/actions/runs/51020953862 for `head_sha` `0cce94dd4eccf363efe53fba361cfcd880b4d4ab`; `deploy-staging` success with "Deploy complete", staging URL `https://learn-mcp-step-18-staging.learn-mcp-steps.workers.dev`, Current Version ID `342b6a4f-e2c9-4976-a98c-ba2cf108a742` (matches Cloudflare 100% deployment `75725c79-90c0-422e-a0e6-128952441150`); `eval-staging` ran and succeeded (its workflow `if` requires `deploy-staging.outputs.deployed == 'true'`). See row A11. |
| Database-dependent cross-tenant/RLS suite green against staging | `WAIVED` | **`WAIVED` by owner decision (Mahnoor Ansari):** A8 was not an original Step 18 requirement; it was added to the alternative verification method and is dropped. Replaced by the manual tenant-safety cases in the cross-client test plan and the `REVIEW.md` tenant isolation review. Residual risk: the database-level RLS suite was not run against staging for `C`; CI offline tests and Worker tests still cover tenant isolation partially. |
| Staging deploy-target check (`DEPLOY_DATABASE_URL` or `.dev.vars.staging`, M-1) and distinct resources/secrets confirmed | `PARTIAL` | A9 `PASS` per the `check:deploy-target -- --mode staging` CI step output for `learn-mcp-step-18@0.2.0` (Hyperdrive `2389da9e57cf4139bf0e10101c1bb6ed` (staging) and the expected database use the same Neon host; host matches, no connection string; no separate resource-distinctness claim). Separate confirmation of distinct resources and secrets is `NOT RUN`. |
| Tool/widget/schema/annotation verification complete | `NOT RUN` | Required by alternative verification method component 3 (A3, A5, section 5) |
| Manual claude.ai, Claude Desktop, ChatGPT verification complete | `NOT RUN` | Required by alternative verification method component 5 (section 4) |
| Original oracle comparison (waived by owner decision 2026-12-21) | `WAIVED` | Original procedure/baseline `NOT AVAILABLE`; never record original oracle `PASS` |
| Alternative verification method for waived oracle (owner decision 2026-12-21) | `NOT RUN` | Section 6; the five remaining components required (`PASS`), component 4 `WAIVED` by owner decision; any missing/failed/unrun remaining component blocks production |
| Automated browser check | `NOT AVAILABLE` | Manual verification required |
| Practice rollback complete on staging | `PASS` | Owner approved staging-only replacement-version recovery drill (approval received 2026-12-21T17:55Z UTC). Steps 1-4 completed 2026-12-21T18:05:04Z-2026-12-22T05:24:51Z UTC: replacement `b9a13168-0485-42cf-b9e5-a5a529e21a6d` tested via override, promoted to 100% (`3fe70369-c429-4ad2-b959-84b164eaa926`), then v4 `773ae18b-865a-4604-aa77-5c841565883a` restored to 100% in `93050b33-fb42-443d-95dc-2737f8f38bf7`. Authenticated `/mcp` OAuth sign-in plus one read-only `list_my_companies` call succeeded at each phase and was correlated in Workers Logs by `$workers.scriptVersion.id` and `$metadata.rayId`; final state 2026-12-22T05:25:01Z UTC shows v4 100%, tracked tree clean. Original direct rollback remains blocked by Cloudflare error 10220 (`ENTERPRISE_APP_DATABASE_URL`); see section 8. |
| Zero open blocking findings | `NOT RUN` | B-1 and B-2 accepted/waived by owner decision 2026-12-21; no candidate-specific findings resolved or verification run yet |
| `REVIEW.md` owner-approved and release plan approved | `NOT RUN` / `BLOCKED` | Current `REVIEW.md` is draft; no approved plan found |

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
- [ ] Recorded owner decisions of 2026-12-21 are applied consistently: B-1 (custom-domain
      requirement) is accepted/waived and the HTTPS `workers.dev` deploy-target policy is
      verified; B-2 (paid Anthropic LLM eval requirement) is waived and the deterministic
      staging evaluation is mandatory/fail-closed and verified for `C`; the original oracle
      comparison is waived (recorded `WAIVED`, not `PASS`) and the owner-approved alternative
      verification method is verified for `C`.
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

**Production approval note:** This template does not grant production approval. Production
remains prohibited while blocking findings or any required check are unresolved, including
production resource placeholders or deploy-target failure under the accepted HTTPS
`workers.dev` policy, staging not actually deployed or deterministic `eval-staging` not
successful for the exact candidate commit (I-2), the alternative verification method for the
waived oracle comparison not passing, incomplete manual client evidence, unapproved
`REVIEW.md`/plan, or any other required check missing/failed/stale. The recorded owner
decisions of 2026-12-21 accept `workers.dev` URLs (former B-1), waive paid Anthropic LLM evals
while keeping deterministic staging evaluation mandatory and fail-closed (former B-2), and
waive the original oracle comparison while requiring the alternative verification method.
Those decisions do not mark any check `PASS` or approve production.

## 11. Recorded owner decisions and known source gaps (template updated 2026-12-21)

These notes describe the checkout and the owner decisions recorded on 2026-12-21; they are
not verification results for a candidate commit. Re-check them at release time:

- **Owner decision 1 (former BLOCKING B-1 — custom-domain requirement waived):**
  Cloudflare HTTPS `workers.dev` URLs are accepted for staging and production.
  `config/environments.ts` uses `domains: []` and `workersDev: true`, and
  `scripts/check-deploy-target.ts` accepting that shape is now approved policy. No custom
  domain is required. The decision is not a verification pass: distinct HTTPS `workers.dev`
  hosts, deploy-target checks for candidate `C`, and deployed route reachability must still
  be recorded. Production IDs remain `REPLACE_WITH_PRODUCTION_*` placeholders until real
  separate resources are configured and are still blocking.
- **Owner decision 2 (former BLOCKING B-2 — paid Anthropic LLM eval requirement waived):**
  `ANTHROPIC_API_KEY`, `EVAL_MCP_TOKEN`, and `STAGING_MCP_URL` are not required for release;
  the optional LLM CI step is non-gating. The deterministic staging evaluation
  (`evals:dry -- --tools-file evals/tools.snapshot.json` and `eval:retrieval` against
  staging in CI `eval-staging`) remains mandatory and fail-closed: CI fails when
  `DEPLOY_DATABASE_URL` is missing or either check fails, and `deploy-production` requires
  `eval-staging` success and `deploy-staging` `deployed == 'true'`. Its actual run/success
  for `C` remains a required evidence item.
- **Owner decision 3 (original oracle comparison waived):** no original oracle procedure or
  baseline was found (`NOT AVAILABLE`); the original oracle comparison is `WAIVED` by owner
  decision and must never be marked `PASS`. The required replacement is the owner-approved
  alternative verification method in section 6, which is `NOT RUN` until the five remaining
  evidence components are recorded for `C` (component 4 is `WAIVED` by owner decision).
- **IMPORTANT I-1:** Automatic push-to-`main` staging deployment is a CI staging deployment,
  not an approved production release. Production approval remains separate.
- **IMPORTANT I-2:** A green CI workflow alone does not prove staging was deployed or
  evaluated. Staging evidence requires `deploy-staging` output `deployed == 'true'`,
  successful deterministic `eval-staging`, matching candidate SHA, and recorded staging URL
  and Worker version ID; skipped jobs are `BLOCKED`/`NOT RUN`.
- **MINOR M-1:** Staging deploy-target checking needs `.dev.vars.staging` or
  `DEPLOY_DATABASE_URL`, which are not committed.
- Production IDs in `config/environments.ts` are still `REPLACE_WITH_PRODUCTION_*`
  placeholders and must be replaced with real, separate production resources.
- No automated browser check exists; real-client verification is manual only.
- No written approved release plan was found, and `REVIEW.md` is awaiting owner approval.
- Existing `evals/manual-pass.md` records earlier claude.ai/ChatGPT runs, leaves Claude
  Desktop unrun, and records a Workers Logs/traces 403 permission limitation; it is not fresh
  evidence for a new candidate commit.
- This documentation records the owner decisions and the alternative verification method;
  it does not supply missing verification evidence, approvals, or the non-documentation work
  (production resources, target checks, staging evidence, manual pass, practice rollback,
  alternative-method completion) still required before production.
