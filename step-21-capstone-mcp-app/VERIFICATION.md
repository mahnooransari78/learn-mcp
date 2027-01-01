# Release verification record: Stockroom Inventory (Step 21)

**Record status: DRAFT — candidate commit `C` (`d1ecbfffd8ff43463c688d53030a00f72f0fb892`) is
committed, staging and production are deployed from `C` via workflow run `53003683654`, and the
automated CI checks below passed at `C`. The 25-prompt manual client pass in claude.ai and
ChatGPT against staging and production is learner-recorded for `C`. The rollback/restore drill
passed for the staging Worker and a Neon copy branch (2026-12-31 UTC); production cutover
(Hyperdrive repoint) and production Worker rollback were not tested. Claude Desktop, oracle
comparison, post-release observation and reviewer sign-off are still open; this file is not a
completed release verification and does not claim reviewer approval.**

This record follows the check definitions, status vocabulary and `C`/`D` convention in
[`docs/agentic-app-verification.md`](../docs/agentic-app-verification.md). Use these result
values: `PASS` (ran for the exact candidate commit and met the pass condition, with evidence),
`FAIL`, `NOT RUN`, `BLOCKED` (missing prerequisite recorded), `NOT AVAILABLE` (no check
exists; never `PASS`), and `WAIVED` (explicit owner decision removing an original
requirement; never substitutes for a required replacement gate).

## 1. How to complete this record without a self-reference

1. Commit the runtime code, configuration, tests and CI changes as candidate commit **`C`**;
   record its full 40-character SHA below. Verification must run on a clean working tree at
   `C`.
2. Run the automated checks, staging deployment/evals and manual client checks against `C`
   and the staging deployment built from `C`.
3. Commit this record and any release metadata as evidence commit **`D`** after `C`, naming
   `C`'s full SHA. `D` must not change application source, tests, CI, configuration,
   dependencies, migrations or deployment behavior.
4. A `PASS` is only valid for the exact commit it was run against. A passing local run on an
   uncommitted working tree, or on another commit, is not evidence for `C`. If code or
   configuration changes after verification, create a new candidate and rerun affected
   checks; never leave a stale `PASS`.

## 2. Release identity

| Field | Value |
| --- | --- |
| Verified candidate commit (`C`, full 40-char SHA) | `d1ecbfffd8ff43463c688d53030a00f72f0fb892` |
| Evidence/release-metadata commit (`D`, full 40-char SHA) | pending (documentation update after `C`) |
| Release version | `0.2.0` |
| Release tag (annotated, points to `D`) | not created |
| Bootcamp submission tag (`step-21-done`) target | `d1ecbfffd8ff43463c688d53030a00f72f0fb892` (exists locally and on `origin`; add a versioned tag after documentation commits per `SUBMITTING.md`) |
| Staging URL | `https://learn-mcp-step-21-staging.learn-mcp-step21.workers.dev/mcp` (deployed by run `53003683654`) |
| Staging Cloudflare Worker version ID | `2540e17c-d212-4294-b219-1335d42df87b` (deployed 2026-12-31T16:57:33Z) |
| Staging deployment / CI run reference | [run `53003683654`](https://github.com/mahnooransari78/learn-mcp/actions/runs/53003683654) — `Deploy step 21 staging` and `Step 21 staging evaluation gate (deterministic)` succeeded at `C` |
| Production URL | `https://learn-mcp-step-21-production.learn-mcp-step21.workers.dev/mcp` (deployed) |
| Production Worker / version ID | `learn-mcp-step-21-production` / `454e1518-e63c-49b2-a59d-e034cad05713` (deployed 2026-12-31T17:05:58Z) |
| Verified by | CI run `53003683654` for `C`; production URL smoke checks (HTTP 401 `/mcp`, HTTP 200 OAuth discovery); learner-recorded 25-prompt manual pass in claude.ai and ChatGPT against staging and production for `C` (`evals/manual-results.json`, `evals/manual-pass.md`); Claude Desktop not run |
| Reviewed by | not recorded |

### 2.1 Provisioning status (no secrets or connection strings recorded)

All Step 21 Cloudflare resources were moved to the second Cloudflare account
`mypersonal0976@gmail.com` (`f28d68db333b99a78ca307e1a07fb805`) on 2026-12-30. Its workers.dev
subdomain is `learn-mcp-step21`. The old account's Step 21 resources were left untouched, and
no resources in earlier steps were changed.

- **D1 (auth only):** development `learn-mcp-step-21-auth-dev`
  (`2381fc1f-9136-4a29-a1d8-6c71003613c3`), staging `learn-mcp-step-21-auth-staging`
  (`f92b7fc3-b3a6-43c2-a5a0-42a8c2829af1`) and production
  `learn-mcp-step-21-auth-production` (`38db05d2-53bc-4465-92dc-c3ccca2feec4`) provisioned
  in the second account; Better Auth migration `migrations/0001_better_auth.sql` was
  applied to all three and the Better Auth tables were verified.
- **Neon (business data):** staging project `fragrant-math-67799100` branch
  `step-21-staging` (host `ep-weathered-hill-bon2br4q-pooler.c-11.us-east-2.aws.neon.tech`);
  production project `tiny-river-79786646` branch `step-21-production` (host
  `ep-jolly-bonus-bo2vuar1-pooler.c-11.us-east-2.aws.neon.tech`), with backup branch
  `backup-before-0005` (`br-fancy-thunder-boytn3vs`, state `ready`, `init_source:
  parent-data`, parent LSN `0/1D143C0`) created before the production migration; the project
  has only those two branches. On 2026-12-31, preflight showed production `_migrations` had
  `0001`-`0004`, then `db/migrations/0005_import_batches.sql` was applied with the owner
  `DATABASE_URL` at `2026-12-31T16:48:46.822Z` (`db:connector` was not run). Post-checks:
  `_migrations` has 5 rows (`0001`-`0005`); all 11 business tables have RLS enabled and
  forced; policy `import_batches_tenant` exists for `app_connector`; `app_connector` has
  `SELECT`, `INSERT`, `UPDATE` on `import_batches` only (no `DELETE` or `TRUNCATE`), has no
  `BYPASSRLS`, no superuser and no role memberships, and cannot read `_migrations`; the owner
  cannot `TRUNCATE` `import_batches`. Earlier, migrations `0001`-`0004` had been applied and
  `scripts/setup-connector-role.ts` least-privilege checks passed; the Worker uses role
  `app_connector`. No other branch was changed or deleted.
- **Queues and Workers:** six queues were provisioned in the second account:
  `stock-imports-step-21`, `-staging`, `-production` and each `-dlq`. Staging and production
  Workers were deployed by workflow run `53003683654` at `C`: staging version
  `2540e17c-d212-4294-b219-1335d42df87b` (2026-12-31T16:57:33Z) and production version
  `454e1518-e63c-49b2-a59d-e034cad05713` (2026-12-31T17:05:58Z). The production Worker has
  only that one deployment/version. Production `/mcp` returned HTTP 401 without sign-in with
  `WWW-Authenticate` pointing to `/.well-known/oauth-protected-resource/mcp`; both
  `/.well-known/oauth-protected-resource` and `/.well-known/oauth-protected-resource/mcp`
  returned HTTP 200.
- **Hyperdrive:** `learn-mcp-step-21-hd-dev` (`b979588b4aa54282920bb2681064099b`),
  `learn-mcp-step-21-hd-staging` (`318fec3f50884d92bdf7515b2b44dc0a`) and
  `learn-mcp-step-21-hd-production` (`bc1544b78bdf4798ac9b5876a52184e7`) provisioned from
  each branch's `app_connector` pooled URL with query caching disabled. `wrangler hyperdrive
  get` confirmed each expected host, `user=app_connector` and `cachingDisabled=true`. The
  earlier account Hyperdrive limit no longer applies; no Hyperdrive config was deleted in
  the old account.
- **Secrets and GitHub environments (verified for production):** the manual workflow used
  GitHub environments `step-21-staging` and `step-21-production`. `step-21-production` has
  exactly five secret names (values not recorded): `CLOUDFLARE_ACCOUNT_ID` (second account
  `f28d68db333b99a78ca307e1a07fb805`), `CLOUDFLARE_API_TOKEN`, `DEPLOY_DATABASE_URL`
  (`app_connector` URL), `BETTER_AUTH_SECRET` and `MCP_CONFIRMATION_SECRET`. The auth secrets
  are fresh and differ from development/staging. The deployed production Worker has exactly
  two secrets: `BETTER_AUTH_SECRET` and `MCP_CONFIRMATION_SECRET`. No secret values are
  recorded anywhere in this repository.

## 3. Check status for candidate `d1ecbfffd8ff43463c688d53030a00f72f0fb892`

| Check | Status for candidate | Command or source | Notes / missing evidence |
| --- | --- | --- | --- |
| Typecheck | PASS | `npm run typecheck` in workflow run `53003683654` | Job `Typecheck, tests and architecture (step 21)` succeeded at `C`, 2026-12-31 |
| Offline Node tests | PASS | `npm run test:offline` in workflow run `53003683654` | Job `Typecheck, tests and architecture (step 21)` succeeded at `C`, 2026-12-31 |
| Worker tests | PASS | `npm run test:worker` in workflow run `53003683654` | Job `Typecheck, tests and architecture (step 21)` succeeded at `C`, 2026-12-31 |
| Architecture guard | PASS | `bash scripts/check-architecture.sh` in workflow run `53003683654` | Job `Typecheck, tests and architecture (step 21)` succeeded at `C`, 2026-12-31 |
| MCP catalogue / schema / description / annotation checks (automated) | PASS | `test/registration.worker.test.ts` (in `npm run test:worker`); `npm run eval:manual -- validate` | Automated worker tests and the 25-case validation ran at `C` in run `53003683654` |
| Live staging `tools/list` comparison and reviewer catalogue review | NOT RUN | Manual reviewer check against staging | No live `tools/list` comparison, reviewer sign-off or `REVIEW.md` approval recorded |
| Widget build and server contract | PASS | `npm run build:widgets` (also run by typecheck/eval gate); `npm run test:worker` | Automated build and worker tests succeeded at `C`; exact-candidate manual widget rendering is learner-recorded PASS in claude.ai and ChatGPT against staging and production (section 4); Claude Desktop is `NOT RUN` |
| Cross-tenant / RLS database tests | PASS | `npm run test:db` with `APP_DATABASE_URL` pointing at staging branch `app_connector` | CI job `Step 21 staging evaluation gate (deterministic)` in run `53003683654` ran `test:db` and succeeded at `C`; not run against production |
| Evaluation set validation (25 prompts) | PASS | `npm run eval:manual -- validate` | Ran and succeeded at `C` in both the verify job and staging gate job; 25 cases, 29 tools, 4 widgets (committed snapshot) |
| Staging deployment and CI baseline | PASS | Workflow run `53003683654` jobs `Deploy step 21 staging` and `Step 21 staging evaluation gate (deterministic)` | Exact `C`, 2026-12-31; staging Worker version `2540e17c-d212-4294-b219-1335d42df87b`; staging URL `https://learn-mcp-step-21-staging.learn-mcp-step21.workers.dev/mcp`; deterministic eval gate succeeded |
| Deploy-target check (staging and production) | PASS | `npm run check:deploy-target -- --mode staging` / `-- --mode production` | Both steps succeeded in run `53003683654` at `C` (step 6 and step 5 of deploy jobs) |
| Manual browser/client pass (25 prompts) for exact `C`, staging and production | PASS (claude.ai and ChatGPT); NOT RUN (Claude Desktop) | `evals/manual-eval.json`, `npm run eval:manual -- record`, `evals/manual-pass.md` | Learner-recorded 25/25 pass in claude.ai and 25/25 pass in ChatGPT against staging and production for `C` on 2026-12-31 (`evals/manual-results.json`, updated 2026-12-31T17:40Z). Claude Desktop is 25 not run. Client versions and per-environment timestamps were not recorded |
| Oracle comparison (owner-collected answers vs app-side staging results) | NOT RUN | Section 5 procedure; owner chooses oracle cases and works out answers independently | Owner oracle cases/answers not supplied |
| Logs, traces and post-release observation | NOT RUN | `wrangler.jsonc` / `cloudflare.config.ts` observability; manual Workers Logs query | Config exists and observability contract tests passed at `C`; no post-release logs/traces queried and no observation record |
| Production deploy | PASS | Manual `Step 21 production` workflow (`.github/workflows/step-21-production.yml`) job `Deploy step 21 production` | Run [53003683654](https://github.com/mahnooransari78/learn-mcp/actions/runs/53003683654) at `C` concluded `success`; version `454e1518-e63c-49b2-a59d-e034cad05713` deployed 2026-12-31T17:05:58Z; `/mcp` HTTP 401 and OAuth discovery HTTP 200 verified |
| Rollback record / drill | PASS (staging + DB copy); NOT RUN (production cutover) | `wrangler rollback` on `learn-mcp-step-21-staging`; Neon copy branch `drill-restore-0005` from `backup-before-0005`; `src/db/migrate.ts` | **2026-12-31 UTC — staging Worker:** live version A `3db088d2-0e64-4bd7-b640-9a06f95198f0` (deployment `2026-12-31T17:49:29.579Z`) rolled back to earlier version B `f8725627-f945-4dde-8c49-2b87914163d1` at `2026-12-31T18:05:56.674Z` (`/mcp` HTTP 401, `/.well-known/oauth-protected-resource/mcp` HTTP 200), then rolled forward to A at `2026-12-31T18:07:30.640Z` (both checks 401/200) and confirmed live. **Database copy:** created `drill-restore-0005` (`br-damp-river-bov1w8pa`) from `backup-before-0005` (`br-fancy-thunder-boytn3vs`) in Neon project `tiny-river-79786646` at `2026-12-31T18:08:45Z`; owner connection (`neondb_owner`, `neondb`, host `ep-delicate-frost-boycwzff-pooler.c-11.us-east-2.aws.neon.tech`) preflight showed `_migrations` `0001`–`0004` and no `import_batches`; applied `0005_import_batches.sql` on 2026-12-31 UTC (exact time not captured); post-check showed `_migrations` `0001`–`0005`, all 11 business tables with RLS enabled and forced, policy `import_batches_tenant` for `app_connector`, grants `SELECT`, `INSERT`, `UPDATE` only (no `DELETE` or `TRUNCATE`), and `app_connector` without `BYPASSRLS` or superuser. Deleted `drill-restore-0005` on 2027-01-01 UTC (exact time not captured); `backup-before-0005` and `step-21-production` remained present. **NOT RUN:** production cutover/restore of `step-21-production`, Hyperdrive repoint, production Worker rollback (only one production version exists), and client/eval checks during rollback |
| Automated browser verification | NOT AVAILABLE | No browser automation exists in this repository | Must not be recorded as `PASS`; real-client verification is manual |

## 4. Manual browser and client verification

**Status: PASS for claude.ai and ChatGPT against staging and production (learner-recorded);
NOT RUN for Claude Desktop.** For candidate `C`
(`d1ecbfffd8ff43463c688d53030a00f72f0fb892`), the learner recorded a 25/25 pass in each of
claude.ai and ChatGPT against both the staging deployment
(`https://learn-mcp-step-21-staging.learn-mcp-step21.workers.dev/mcp`, Worker version
`2540e17c-d212-4294-b219-1335d42df87b`) and the production deployment
(`https://learn-mcp-step-21-production.learn-mcp-step21.workers.dev/mcp`, Worker version
`454e1518-e63c-49b2-a59d-e034cad05713`) on 2026-12-31, recorded in
`evals/manual-results.json` (updated 2026-12-31T17:40Z) and `evals/manual-pass.md`. Claude
Desktop remains 25 not run. Client versions, account roles and per-environment timestamps
were not recorded; the results are learner-recorded, not independently observed.

The manual plan is the 25-prompt set in `evals/manual-eval.json` (11 stockroom worker cases,
14 stockroom manager cases; all 29 tools and all 4 widgets; 7 primary confirmation cases plus a
staff denial of a manager-only tool). Procedure and recording commands are in
`evals/README.md`. Screenshots `claude.png` and `chatgpt.png` are committed in the step
folder; raw capture folders remain local. Claude Desktop remains to be run and recorded with
candidate SHA, date/time UTC, staging URL and Worker version ID, client versions/accounts,
confirmation behavior, widget rendering or fallback, failure notes, and screenshot references.
No unobserved Claude Desktop result is claimed.

## 5. Oracle comparison — owner procedure

The oracle comparison follows the course procedure in
[`docs/agentic-app-verification.md`](../docs/agentic-app-verification.md) section 3.1:

1. The project owner chooses the oracle cases from the client acceptance tests and works out
   each expected answer another way (for example Neon SQL Editor on the staging branch),
   keeping those answers unchanged. The assistant must not choose or compute the oracle
   answers.
2. On the live staging deployment for exact candidate `C`, the app-side prompts are run and
   the tool structured results and widget/text outputs are captured.
3. Compare each row under the match rule: money exact to the cent; counts and names exact;
   no other company's data visible. Record the candidate SHA, UTC timestamps, staging URL,
   Worker version ID, client names/versions and account roles.
4. The reviewer spot-checks the recorded values against live staging evidence. The assistant
   must not change code until the owner has read any mismatches.

No oracle cases or answers have been supplied yet, so the table is empty.

| # | Owner-chosen case / prompt | Owner oracle answer and how worked out | App-side tool result and widget/text output | Match result | Client / role / UTC |
| ---: | --- | --- | --- | --- | --- |
| 1 | pending | pending | pending | NOT RUN | pending |

The deterministic eval-set validation (`npm run eval:manual -- validate`) and the staging
database tests (`npm run test:db`) are **not** oracle comparisons and do not satisfy this
gate.

## 6. Reviewer confirmation and open blockers

- Reviewer confirmation: not recorded.
- Completed release facts for `C` (`d1ecbfffd8ff43463c688d53030a00f72f0fb892`): GitHub
  environments and secrets are configured for the workflow; run `53003683654` succeeded for
  verification, staging deploy, staging evaluation gate and production deploy; production
  `0005_import_batches.sql` is applied after backup branch `backup-before-0005`; production
  `/mcp` returns HTTP 401 and OAuth discovery returns HTTP 200; the learner recorded 25/25
  passes in claude.ai and ChatGPT against staging and production for `C`; the rollback/restore
  drill passed for the staging Worker and a Neon copy branch on 2026-12-31 UTC.
- Open blockers for full release verification and submission:
  1. Claude Desktop has not been run (25 not run); full release verification still lists it
     as an applicable client.
  2. Owner-selected oracle cases/answers are needed for the oracle comparison.
  3. Post-release logs/traces have not been queried; production cutover (Hyperdrive repoint)
     and production Worker rollback remain untested (the 2026-12-31 drill covered only the
     staging Worker and a Neon copy branch).
  4. Submission/capstone artifacts are incomplete: `CLIENT.md` is a draft with no client
     interview, live demo or acceptance-test results; no demo video link or project defence
     link is in `NOTES.md`; the existing `step-21-done` tag points to `C` before these
     documentation updates (per `SUBMITTING.md`, add a versioned tag after committing).
  5. `REVIEW.md`, release review and reviewer sign-off are not recorded.
