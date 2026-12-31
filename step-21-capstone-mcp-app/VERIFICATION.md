# Release verification record: Stockroom Inventory (Step 21)

**Record status: DRAFT — no release candidate `C` has been committed, staging/production are
not deployed, and no check below is recorded as `PASS` for a candidate commit. This file is
not a completed verification and does not approve production.**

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
| Verified candidate commit (`C`, full 40-char SHA) | pending — working tree uncommitted |
| Evidence/release-metadata commit (`D`, full 40-char SHA) | pending |
| Release version | `0.2.0` |
| Release tag (annotated, points to `D`) | not created |
| Bootcamp submission tag (`step-21-done`) target | not created |
| Staging URL | `https://learn-mcp-step-21-staging.learn-mcp-step21.workers.dev/mcp` (configured; not deployed) |
| Staging Cloudflare Worker version ID | not available (not deployed) |
| Staging deployment / CI run reference | none for step 21 |
| Production URL | `https://learn-mcp-step-21-production.learn-mcp-step21.workers.dev/mcp` (configured; not deployed) |
| Production Worker / version ID | not deployed |
| Verified by | not recorded |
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
- **Neon (business data):** unchanged from the earlier provisioning. Staging project
  `fragrant-math-67799100` branch `step-21-staging` (host
  `ep-weathered-hill-bon2br4q-pooler.c-11.us-east-2.aws.neon.tech`); production project
  `tiny-river-79786646` branch `step-21-production` (host
  `ep-jolly-bonus-bo2vuar1-pooler.c-11.us-east-2.aws.neon.tech`). Migrations `0001`-`0004`
  applied earlier and `scripts/setup-connector-role.ts` least-privilege checks passed; the
  Worker uses role `app_connector` (no `BYPASSRLS`). No Neon migrations were rerun during
  the account move.
- **Queues:** six queues provisioned in the second account: `stock-imports-step-21`,
  `-staging`, `-production` and each `-dlq`. Workflows are defined per mode in
  `config/environments.ts` and deploy with each Worker. No Workers or Workflows have been
  deployed yet.
- **Hyperdrive:** `learn-mcp-step-21-hd-dev` (`b979588b4aa54282920bb2681064099b`),
  `learn-mcp-step-21-hd-staging` (`318fec3f50884d92bdf7515b2b44dc0a`) and
  `learn-mcp-step-21-hd-production` (`bc1544b78bdf4798ac9b5876a52184e7`) provisioned from
  each branch's `app_connector` pooled URL with query caching disabled. `wrangler hyperdrive
  get` confirmed each expected host, `user=app_connector` and `cachingDisabled=true`. The
  earlier account Hyperdrive limit no longer applies; no Hyperdrive config was deleted in
  the old account.
- **Secrets and GitHub environments:** `step-21-staging` and `step-21-production` GitHub
  environments and their secrets (`CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`,
  `DEPLOY_DATABASE_URL`, `BETTER_AUTH_SECRET`, `MCP_CONFIRMATION_SECRET`) are not yet
  created; `CLOUDFLARE_ACCOUNT_ID` must be the second account ID. No secret values are
  recorded anywhere in this repository.

## 3. Check status for the candidate (draft)

| Check | Status for candidate | Command or source | Notes / missing evidence |
| --- | --- | --- | --- |
| Typecheck | NOT RUN | `npm run typecheck` | No candidate `C` yet; local working-tree run passed 2026-12-30 (see section 4) |
| Offline Node tests | NOT RUN | `npm run test:offline` | No candidate `C` yet; local working-tree run passed 83/83 (see section 4) |
| Worker tests | NOT RUN | `npm run test:worker` | No candidate `C` yet; local working-tree run passed 88/88 in 10 files (see section 4) |
| Architecture guard | NOT RUN | `bash scripts/check-architecture.sh` | No candidate `C` yet; local working-tree run passed all 9 checks (see section 4) |
| MCP catalogue / schema / description / annotation checks | NOT RUN | `test/registration.worker.test.ts` (in `npm run test:worker`); live `tools/list` review | Local test passed; live staging `tools/list` comparison and reviewer catalogue review not done (no staging deployment) |
| Widget build and server contract | NOT RUN | `npm run build:widgets`; `npm run test:worker` | Local build/tests passed; manual rendering in real clients not done (section 4) |
| Cross-tenant / RLS database tests | NOT RUN | `npm run test:db` with `APP_DATABASE_URL` (staging branch, `app_connector`) | Local run against the staging branch passed 49/49 on 2026-12-30; not tied to a candidate commit. Staging CI gate `eval-staging-step-21` has not run |
| Evaluation set validation (25 prompts) | NOT RUN | `npm run eval:manual -- validate` | Local offline validation passed (25 cases, 29 tools, 4 widgets); not tied to a candidate commit |
| Staging deployment and CI baseline | BLOCKED | `.github/workflows/ci.yml` jobs `deploy-staging-step-21` and `eval-staging-step-21` | Blocked on GitHub `step-21-staging` environment secrets and no candidate commit/push; the second-account resources are now provisioned, but no push/run has deployed step 21 |
| Deploy-target check (staging and production) | NOT RUN | `npm run check:deploy-target -- --mode staging` / `-- --mode production` | No candidate `C` yet; local working-tree check passed for development, staging and production on 2026-12-30 (expected host matched, no placeholders remain) |
| Manual browser/client pass (25 prompts) | NOT RUN | `evals/manual-eval.json`, `npm run eval:manual -- record`, `evals/manual-pass.md` | Needs deployed staging Worker and two test users (staff and manager) in the same seeded company on claude.ai, Claude Desktop and ChatGPT. No client results claimed |
| Oracle comparison (owner-collected answers vs app-side staging results) | NOT RUN | Section 5 procedure; owner chooses oracle cases and works out answers independently | Owner oracle cases/answers not yet supplied; no staging deployment to compare against |
| Logs, traces and post-release observation | NOT RUN | `wrangler.jsonc` / `cloudflare.config.ts` observability; manual Workers Logs query | Config exists and observability contract tests pass locally; no deployed staging logs/traces queried and no production run observed |
| Production deploy and rollback record | NOT RUN | Manual `Step 21 production` workflow (`.github/workflows/step-21-production.yml`) after staging gate | Blocked with staging; no production deployment, rollback drill or version IDs |
| Automated browser verification | NOT AVAILABLE | No browser automation exists in this repository | Must not be recorded as `PASS`; real-client verification is manual |

## 4. Manual browser and client verification

**Status: NOT RUN.** No deployed staging Worker exists yet, so no client pass has been run.
The manual plan is the 25-prompt set in `evals/manual-eval.json` (11 stockroom worker cases,
14 stockroom manager cases; all 29 tools and all 4 widgets; 7 primary confirmation cases plus a
staff denial of a manager-only tool). Procedure and recording commands are in
`evals/README.md`.

When run, record in `evals/manual-pass.md` and summarize here: candidate SHA, date/time UTC,
staging URL and Worker version ID, client names/versions and account roles (never passwords
or tokens), per-case results for claude.ai, Claude Desktop and ChatGPT, confirmation
behavior, widget rendering or fallback, failure notes, and links to `claude.png` /
`chatgpt.png` or other screenshots. A complete text fallback is acceptable where a client
does not render MCP Apps; no result is claimed until observed.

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
- Open blockers for verification:
  1. GitHub environments `step-21-staging` and `step-21-production` and their secrets
     (second-account `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`, staging
     `DEPLOY_DATABASE_URL`, and fresh `BETTER_AUTH_SECRET` / `MCP_CONFIRMATION_SECRET`) are
     not created; staging and production have not been deployed. This blocks the CI deploy,
     staging evaluation gate, real-client runs and production deploy.
  2. No candidate commit `C` has been committed; local working-tree results are recorded in
     `NOTES.md` but are not candidate evidence.
  3. Real-client test users (stockroom worker and stockroom manager in the same seeded
     company) and owner-selected oracle cases/answers are needed for the manual and oracle
     checks.
  4. Screenshots (`claude.png`, `chatgpt.png`), project defence recording/link, demo video
     link, `CLIENT.md` and final price/handover material depend on the real-client pass.
