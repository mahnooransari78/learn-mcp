# Release plan: Stockroom sales assistant (step 18), version `0.2.0`

> **STATUS: DRAFT — NOT APPROVED.**
> This is a draft release plan prepared on 2026-12-26 from the repository evidence. It is
> not release-owner-approved policy, it does not authorize a production deployment, and it
> does not fill, sign, or tick any approval field. Production remains prohibited while any
> required check or gate below is open.

**Recorded release-owner decisions (2026-12-26, candidate `C`):**

- Staging report `4df2f14f-5df1-4ede-82a7-8cf69cb8cff2`, created and published under
  Company A in staging during the 2026-12-25 verification session through the normal claude.ai
  approval flow, was approved by the owner. It is a disclosed owner-approved staging data
  change, not a code or configuration change; it was not undone.
- **F-001 is closed for `C`** (based on the `ebf316f` staging verification, queue-routing code
  unchanged from `ebf316f` through `C`, and passing `C` Worker tests; no fresh live staging
  queue-event check on `C` is required).
- **Original oracle comparison (course procedure) is the sole oracle gate and is `PASS`
  for `C`:** all 12 rows meet the match rule with the project owner's 12 unchanged oracle
  answers (worked out in Neon SQL Editor on branch `step-18-staging`). Rows 1–6 and 8–12
  were observed fresh on `C` in claude.ai on 2026-12-25; row 7 is owner-reported on `C` at
  staging in ChatGPT and claude.ai on 2026-12-26, signed in as a second company (Company B):
  no data of Company A `qysVUeo2lfjpJNWacpsEDAf4XPXD064F` was visible, including its 2026
  sales orders (owner-reported, not independently observed by the assistant). It follows the
  course procedure in
  [`docs/agentic-app-verification.md` in `panaversity/learn-mcp`](https://github.com/panaversity/learn-mcp/blob/main/docs/agentic-app-verification.md).
- **Shared production enterprise database accepted (`WAIVED`)**; not verified separation.
- **First-release no-rollback limitation accepted (fix-forward)**; recovery is fix-forward or
  an owner-approved replacement version built under current production bindings.
- **Tainted branch retained** quarantined: `step-18-production-tainted`
  (`br-tiny-surf-bdw2mhsw`); no production configuration points to it.
- **Tenant isolation (owner-reported in ChatGPT and claude.ai):** on staging `C`, signed in
  as a second company (Company B) in ChatGPT and claude.ai, no data of Company A
  `qysVUeo2lfjpJNWacpsEDAf4XPXD064F` was visible, including its 2026 sales orders (oracle
  row 7; owner-reported 2026-12-26, not independently observed). Only those two client rows
  are covered; Claude Desktop and other rows remain unrun. The database-level A8 suite was
  not run for `C` (`NOT RUN`, not a Step 18 release gate; never recorded `PASS`).

None of these decisions approves this draft, the release, or production. The 2026-12-26
AI-assisted permissions, tenant-isolation and secrets review recorded in `REVIEW.md` adds
open findings **Blocking `R-001`** (protocol-face scope enforcement) and **Blocking `R-005`**
(snapshot drift; live staging `tools/list` comparison `BLOCKED`), plus **Important `R-002`**
(tenant router fails open to shared), **`R-003`** (two-call confirmation fallback token sole
proof) and **`R-004`** (audit insert best-effort/swallowed).

## 1. Release identity and scope

| Field | Value |
| --- | --- |
| Release | `learn-mcp-step-18` version `0.2.0` (Stockroom sales assistant) |
| Candidate commit `C` | `6c0e55033f4f5c656ea2059ece1fea8e75a27dc3` — `Fix task-status widget registration and status rendering` (8 files, +215/−67) |
| Evidence/release-metadata commit `D` | not yet committed; per the `C`/`D` convention in `VERIFICATION.md` section 1, `D` may contain only verification/evidence/release metadata (including `CHANGELOG.md` finalization with `C`'s full SHA) and no runtime, test, CI, configuration, dependency, secret, migration, or deployment change |
| Release tag | annotated `v0.2.0` to point to `D`; not created |
| Staging | `https://learn-mcp-step-18-staging.learn-mcp-steps.workers.dev/mcp`, Worker version `94785654-12db-4135-87cd-55afc0ee6fdb` (version 10) at 100% in Cloudflare deployment `6cf6a717-486e-48d1-ac9e-1463db12574f`, created `2026-12-25T07:21:05.831432Z` |
| CI evidence | GitHub Actions run #10 `https://github.com/mahnooransari78/learn-mcp/actions/runs/51746284404`, `head_sha` `6c0e55033f4f5c656ea2059ece1fea8e75a27dc3`: `verify-step-18`, `deploy-staging`, and `eval-staging` succeeded; `deploy-production` was skipped |
| Production | `learn-mcp-step-18-production`; **not deployed**; no production Worker version ID exists yet |
| Scope | Version 0.2.0 changes in `CHANGELOG.md`: mode-based Cloudflare configuration and separate resources, CI deployment and deterministic evaluation gates, release/rollback documentation, OAuth sign-in fixes, and candidate `C`'s `task-status` widget registration and status rendering fix. Tool names and input schemas are unchanged (31 tools, 4 widgets); the 17 Neon migrations and 3 D1 migrations are unchanged from step 17; the release adds no migration. |
| Out of scope | Any code/config/test/CI change after `C` (would create a new candidate and require rerunning affected checks); production rollout executed without approval; post-release closure items (production screenshots, `NOTES.md` live URL/defence link, `step-18-done`, submission form). |

Evidence references: [`VERIFICATION.md`](VERIFICATION.md), [`REVIEW.md`](REVIEW.md),
[`RELEASE_CHECKLIST.md`](RELEASE_CHECKLIST.md), [`RELEASE.md`](RELEASE.md),
[`CHANGELOG.md`](CHANGELOG.md), and
[`docs/agentic-app-verification.md`](../docs/agentic-app-verification.md).

## 2. First-release rollout and rollback limitation (required disclosure)

- **No previous production version exists.** Production has never been deployed
  (`deploy-production` job `159969818394` was skipped in CI run #10; no production commit,
  Cloudflare version ID, or production deployment exists). Therefore **the first production
  release has no previous production version and no production rollback target**.
- **All-or-nothing first cutover.** Because there is no previous production version to
  split traffic with, no percentage rollout applies to this first release
  (`RELEASE_CHECKLIST.md` section 4: for a first production release, deploy to staging,
  verify, then deploy production at 100% and watch continuously). The first production
  deployment puts candidate `C` (identical runtime code to `D`) at 100% on
  `learn-mcp-step-18-production`.
- **Emergency rollback limitation for the first release.** The normal emergency rollback
  procedure in [`RELEASE.md`](RELEASE.md) requires a known-good previous production version
  ID. For this first release **no such version exists**, so an emergency rollback to an
  earlier production version is unavailable. If a production release defect occurs, the
  recovery options are: (a) **fix forward** with a new candidate commit, full verification,
  and a new approved production deployment; or (b) only with explicit release-owner
  approval, upload a **replacement version built under the current production bindings**
  from known-good code and promote it at 100% through the normal supported deployment
  process (the pattern proven in the historical staging-only replacement-version recovery
  drill in `VERIFICATION.md` section 8). Never use `--bypass-deployment-checks` or any force
  option; never change secrets or run destructive SQL during recovery without owner
  approval. A Worker rollback/replacement does not roll back Neon or D1; the release adds
  no migration, so the existing production schema remains compatible.
- **Secret and binding compatibility.** Production secrets/bindings were provisioned before
  `C` (`VERIFICATION.md` section 2.1). No secret change is part of this release. If secrets
  are rotated after deployment, the old version may be blocked from redeployment by
  Cloudflare deployment checks (the staging drill hit error `10220` in that situation); plan
  secret rotation and rollback-target compatibility before any post-release change.
- **Owner acceptance status.** On 2026-12-26 the release owner recorded acceptance of the
  first-release no-previous-version/no-rollback limitation with fix-forward recovery (see the
  recorded decisions above); the approval field remains blank. The release owner must still
  explicitly approve this plan (including the rollout steps below) and then separately record
  production approval. Neither approval is recorded in this draft.

### Proposed production rollout steps (PROPOSAL — pending release-owner approval; not executed)

1. Complete every blocking gate in section 3 and record its evidence in `VERIFICATION.md`
   and `REVIEW.md`; confirm zero open blocking findings.
2. Create evidence/release-metadata commit `D` after `C` (only evidence/docs/metadata), review
   `git diff C..D`, finalize `CHANGELOG.md` with `C`'s full SHA, and confirm the runtime code
   at `D` is identical to `C`; create annotated tag `v0.2.0` pointing to `D` in GitHub Desktop
   (learner/owner; never by an AI agent on the learner's behalf).
3. Confirm `REVIEW.md`, this plan, the first-release rollback limitation, and the release
   gate in `RELEASE_CHECKLIST.md` are owner-approved, with owner production approval
   recorded separately from the review.
4. Verify the production deploy target for `C` immediately before deployment:
   `npm run check:deploy-target -- --mode production` (host-only; no connection string
   recorded) and confirm the configured production Worker/resources match `config/environments.ts`.
5. Trigger the manual production workflow (`deploy-production` via `workflow_dispatch` for
   `main` at the approved commit) through GitHub Actions, or follow the approved
   `cf`/Wrangler production deployment procedure; require all deployment checks to pass and
   record the deployment and Worker version IDs. Do not bypass checks.
6. Watch production logs/traces/metrics continuously immediately after cutover
   (`RELEASE_CHECKLIST.md` section 5; triggers in section 5 are proposals pending owner
   approval): `tool_call` error rates, unexpected exceptions, cross-tenant/auth failures,
   queue/DLQ backlogs, and latency.
7. Smoke-test production `/mcp` over HTTPS: OAuth sign-in with a test account, one read-only
   tool call, and tenant-safety confirmation; confirm the serving Worker version ID in
   Cloudflare logs; record results in `VERIFICATION.md`.
8. If a defect or rollback trigger occurs, stop and follow section 2 and [`RELEASE.md`](RELEASE.md)
   (first-release limitation: fix forward or owner-approved replacement version; never force
   or bypass checks). Record the incident and follow-up honestly.
9. Post-release closure (`RELEASE_CHECKLIST.md` section 7): update `CHANGELOG.md`/evidence,
   production `claude.png`/`chatgpt.png` where applicable, `NOTES.md` live `/mcp` URL and
   project defence link, create `step-18-done` on the final submission commit, and submit
   via the bootcamp form (learner actions; not production approval).

## 3. Remaining gates, responsible actors, and production-blocking status

Status is for candidate `C` as recorded in `VERIFICATION.md` and `REVIEW.md` on 2026-12-26.
"Blocks production?" is **Yes** for every required gate not yet satisfied. This table does
not fill or imply any approval.

| # | Remaining gate | Current status for `C` | Responsible actor | Blocks production? |
| ---: | --- | --- | --- | --- |
| 1 | Fresh full manual cross-client pass against staging: complete `evals/manual-test-plan.md` (T01–T31, all 31 tools, all 4 widgets, all 10 confirmation tools) in claude.ai, Claude Desktop, and ChatGPT; record per-case results in `evals/manual-pass.md` and `VERIFICATION.md` section 4, including client versions, UTC times, roles, screenshots/recordings. | `NOT RUN` for the full pass / `PARTIAL` (only the limited 2026-12-25 claude.ai check and task-status states; Claude Desktop, most ChatGPT cases, most tools and widget states unrun; tenant-safety rows in ChatGPT and claude.ai are owner-reported; earlier records are labelled to earlier commits; owner-approved staging report `4df2f14f` disclosed, owner decision 2026-12-26) | Verifier (performs manual pass); Reviewer (checks records and signs off) | **Yes** |
| 2 | Live staging `tools/list` comparison against `evals/tools.snapshot.json`, snapshot diff/hash review, and reviewer review of schemas, descriptions, annotations, widget mappings/fallback text (Blocking finding `R-005`). | `BLOCKED` / `PARTIAL` - read-only unauthenticated `POST /mcp` returned HTTP 401 and no staging OAuth access token exists; creating one would mutate staging. Local candidate-`C` comparison recorded: 31 live / 31 snapshot tools, no missing/unexpected tools, 4 differing tool definitions (`list_orders`/`compare_designs` descriptions; `start_sales_report`/`get_report_status` `_meta`), live widget tools 5 vs snapshot 3; snapshot refresh and reviewer catalogue/schema/description/annotation/widget review `NOT RUN`. Automated contract tests and deterministic snapshot dry run `PASS` for `C`. | Reviewer (live comparison/review); Verifier (supplies authorized read-only staging output) | **Yes** |
| 3 | Original oracle comparison (course procedure, sole oracle-verification gate): 12 rows using the project owner's 12 unchanged oracle answers worked out in Neon SQL Editor on branch `step-18-staging`, compared with app-side tool results and widget/text outputs for exact candidate `C`. | `PASS` (12/12 rows meet the match rule: money exact to the cent, counts and names exact, no other company's data). Rows 1–6 and 8–12 observed fresh on `C` in claude.ai on 2026-12-25; row 7 owner-reported on `C` at staging in ChatGPT and claude.ai on 2026-12-26, signed in as a second company (Company B): no data of Company A `qysVUeo2lfjpJNWacpsEDAf4XPXD064F` visible, including its 2026 sales orders (not independently observed). Recorded in `VERIFICATION.md` section 6. Does not approve production. | Verifier (records); Reviewer (spot-checks) | No (`PASS` recorded; remaining obligations are in gates 1, 2, 4) |
| 4 | Reviewer independent spot-check of at least one recorded result from each evidence stream against the live command/CI/test/log/artifact for exact `C`; confirm `VERIFICATION.md` matches `C` under the `C`/`D` convention; zero open blocking findings. | `NOT RUN` - reviewer spot-check reference not recorded | Reviewer | **Yes** |
| 5 | Reviewer tenant-isolation, authorization, and secrets review, including the `VERIFICATION.md` section 7 evidence items (`PARTIAL`) and final working-tree/secret-hygiene review. | `PARTIAL` - automated tests and local architecture checks passed; AI-assisted read-only source review recorded 2026-12-26 (tenant identity/RLS/tool scopes/confirmation sealing/secrets hygiene passed; sees findings `R-001`-`R-005` in gates 15-16); reviewer independent review and final secret review not recorded. Tenant isolation is owner-reported in ChatGPT and claude.ai via oracle row 7: signed in as a second company (Company B), no data of Company A `qysVUeo2lfjpJNWacpsEDAf4XPXD064F` was visible, including its 2026 sales orders (not independently observed); Claude Desktop and other rows remain unrun; A8 was not run (`NOT RUN`, not a release gate). | Reviewer | **Yes** |
| 6 | Observability evidence for `C`: record a fresh logs/traces observation for staging candidate `C` or record the honest limitation (a pre-`C` 2026-12-21 read-only logs preflight exists; no fresh `C` observation recorded). | `NOT RUN` for `C` | Verifier (observes/records); Reviewer (reviews) | **Yes** |
| 7 | Production enterprise database separation: `ENTERPRISE_APP_DATABASE_URL` currently uses the same clean production branch `step-18-production` (`br-proud-wildflower-bdfzqh7c`) as `DEPLOY_DATABASE_URL`. | `WAIVED` by owner decision 2026-12-26 (accepted, not verified separation; not `PASS`) | Release owner (decision recorded); database/infrastructure operator (separate branch optional later) | No (owner-accepted limitation; no separate branch exists) |
| 8 | First-release production rollout/rollback plan approval, including the no-previous-production-version/rollback-target limitation in section 2. | No-rollback limitation accepted with fix-forward recovery by owner decision 2026-12-26; section 2 rollout steps remain a `DRAFT` proposal and are not approved | Release owner | **Yes** (rollout plan approval remains open; the limitation itself is accepted) |
| 9 | Approval of this release plan (`RELEASE_PLAN.md`), with approval reference/date recorded in the appropriate approval fields (left blank in this draft). | `DRAFT` — not approved | Release owner | **Yes** |
| 10 | Approval of `REVIEW.md`. | `DRAFT` — not approved | Release owner | **Yes** |
| 11 | F-001 closure confirmation for `C`: confirm whether `ebf316f` staging verification plus unchanged queue-routing code and passing `C` Worker tests close F-001, or require a fresh live staging queue-event check on `C`. | Closed for `C` by owner decision 2026-12-26: `ebf316f` staging verification + queue-routing code unchanged from `ebf316f` to `C` (diff exit 0; identical blob hashes; only 9 non-queue-routing files changed) + passing `C` Worker tests (local 16 files/123 tests; CI Worker-tests metadata success); no fresh live `C` queue-event check required. Not production approval. | Release owner (decision recorded) | No |
| 12 | Complete release metadata/evidence: finalize `VERIFICATION.md` for `C`, create evidence/release-metadata commit `D` after `C` (only evidence/docs/metadata), finalize `CHANGELOG.md` with `C`'s full SHA, confirm clean tree and release date/time, create/push annotated `v0.2.0` tag on `D` via GitHub Desktop, record verifier/reviewer names/dates in evidence (not filled by this draft). | Pending — working-tree evidence updates not yet committed as `D`; release date not confirmed; tag not created; verifier/reviewer/owner fields blank | Release owner / Reviewer / Verifier (sign evidence); learner or owner (Git commit/tag in GitHub Desktop) | **Yes** |
| 13 | Release-owner production approval, recorded separately from `REVIEW.md` and this plan. | Not recorded; fields blank | Release owner | **Yes** |
| 14 | Production deployment and post-deployment verification: dispatch manual `deploy-production` only after all required gates pass; verify deployed production Worker version ID, HTTPS `/mcp` reachability, OAuth sign-in plus one read-only tool, logs/traces/metrics, and record results in `VERIFICATION.md`. | `NOT RUN` - production not deployed; `deploy-production` skipped in CI run #10 | Release owner / delegated deployer (executes); Verifier (verifies and records) | **Yes** (cannot deploy until all blocking gates pass) |
| 15 | Blocking review finding `R-001` from the 2026-12-26 AI-assisted review: protocol faces (`tasks/*`, `events/*`, `resources/*`, `skills/*`) do not enforce per-method scopes. | `open` - a read-scoped token can call write protocol methods and vice versa; role/membership/ownership/tenant scoping are still checked in handlers (no cross-tenant exposure found) | Verifier/developer (fix or obtain explicit owner decision); Reviewer (verify) | **Yes** |
| 16 | Important review findings `R-002`, `R-003`, `R-004` from the 2026-12-26 AI-assisted review: tenant router fails open to shared on D1 error/unknown tier/missing enterprise binding; two-call confirmation fallback returns the sealed token in tool output and accepts it as sole proof; audit insert is best-effort/swallowed. | `open` - not fixed and no explicit written owner acceptance recorded | Release owner (accept in writing or require fix); Verifier/developer (fix if required); Reviewer (verify) | **Yes** until fixed or explicitly accepted in writing |

### Recorded waivers and accepted decisions (not remaining passes; replacement obligations remain in section 3)

- **Custom domain (former B-1):** waived by owner decision 2026-12-21; HTTPS `workers.dev`
  URLs accepted. Staging/production deploy-target checks passed for `C` (A9/A10; A10
  local-only); production deployed route check remains in gate 14.
- **Paid Anthropic LLM evals (former B-2):** waived by owner decision 2026-12-21; the
  deterministic staging evaluation remains mandatory and fail-closed, and A5/A7/A11 passed
  for `C`.
- **Database-dependent cross-tenant/RLS suite (A8):** not a Step 18 release gate; `NOT RUN`
  for candidate `C` (never record it `PASS`). Tenant-safety cases are in the manual plan
  (gate 1) and tenant isolation of the deployed staging data is owner-reported in ChatGPT and
  claude.ai via oracle row 7 (no Company A data visible to Company B, including its 2026
  sales orders); the `REVIEW.md` tenant-isolation review is in gate 5.
- **Original oracle comparison (course procedure, sole oracle gate):** `PASS` for candidate
  `C` in `VERIFICATION.md` section 6 — all 12 rows meet the match rule using the owner's 12
  unchanged oracle answers (rows 1–6 and 8–12 observed fresh on `C` in claude.ai on
  2026-12-25; row 7 owner-reported on `C` at staging in ChatGPT and claude.ai on 2026-12-26,
  signed in as Company B: no data of Company A `qysVUeo2lfjpJNWacpsEDAf4XPXD064F` was
  visible, including its 2026 sales orders).
- **Automated browser verification:** `NOT AVAILABLE`; manual real-client verification is
  required (gate 1).
- **F-001 (queue routing):** closed for `C` by owner decision 2026-12-26 on the basis of the
  `ebf316f` staging verification, queue-routing code unchanged from `ebf316f` to `C`, and
  passing `C` Worker tests; no fresh live staging queue-event check on `C` is required.
- **Shared production enterprise database:** `WAIVED` by owner decision 2026-12-26 (accepted
  limitation; not verified separation; not `PASS`).
- **First-release no-rollback limitation:** accepted with fix-forward recovery (or an
  owner-approved replacement version built under current production bindings) by owner
  decision 2026-12-26; the rollout plan itself remains DRAFT/unapproved (gate 8).
- **Tainted branch:** `step-18-production-tainted` (`br-tiny-surf-bdw2mhsw`) retained
  quarantined by owner decision 2026-12-26; no production configuration points to it.
- **Tenant isolation evidence (owner-reported in ChatGPT and claude.ai):** on staging `C`,
  signed in as Company B in ChatGPT and claude.ai, no data of Company A
  `qysVUeo2lfjpJNWacpsEDAf4XPXD064F` was visible, including its 2026 sales orders (oracle row
  7, owner-reported 2026-12-26; not independently observed). Only those two client rows are
  covered; Claude Desktop and other rows remain unrun. Database-level A8 was not run
  (`NOT RUN`, not a release gate; not `PASS`).

### Non-blocking follow-ups (tracked; do not by themselves block production)

- **Minor `M-001`:** "Waiting for the tool result..." shown during a confirmation step in
  the 2026-12-25 claude.ai check; no report started from that prompt. Tracked as minor for a
  follow-up copy review; evidence `6c0e550-claudeai-task-status-confirmation.png`.
- **Quarantined tainted Neon branch:** `step-18-production-tainted`
  (`br-tiny-surf-bdw2mhsw`) still exists, quarantined; no production configuration points at
  it. Retained quarantined by owner decision 2026-12-26; no further decision is required.
- **Live staging `tools/list` comparison blocked (recorded under Blocking `R-005`):**
  read-only unauthenticated `POST /mcp` returned HTTP 401 and no staging OAuth access token
  was found; creating one would mutate staging. Local candidate-`C` comparison evidence is
  recorded in `REVIEW.md` and `VERIFICATION.md` section 5 (31 live / 31 snapshot tools; 4
  differing definitions; live hash
  `43e1783b417f1825798e582b706c948152f3713087b35089789f54c20791e780`; snapshot hash
  `dbdbcf0da6baf80c53a844025d631b467ac415d07322c8d03b21a180c044445e`; snapshot file SHA-256
  `f7e85fb079dd78f110395711a61544e153f06cb757378b8509b00070d8a56786`). Not a substitute for
  the live comparison or reviewer catalogue review (gate 2).
- **Owner-approved staging report publication:** report
  `4df2f14f-5df1-4ede-82a7-8cf69cb8cff2` was created and published under Company A in the
  staging Neon branch during the 2026-12-25 verification session through the normal claude.ai
  approval flow. The release owner confirmed on 2026-12-26 that the report was approved by the
  owner. It survives as a disclosed owner-approved staging data change; it was not undone,
  is not a production change, and does not approve the release or waive any gate.
- **CI log limitation:** GitHub job-log endpoint returned HTTP 403 unauthenticated for CI run
  #10; job/step metadata and local read-only reruns are recorded, and exact CI log lines
  were not read.

## 4. Approval fields (blank in this DRAFT — do not fill without the responsible approver)

| Approval | Responsible actor | Decision / signature | Date/time (UTC) |
| --- | --- | --- | --- |
| Release plan approval | Release owner | ____________________ | __________ |
| First-release rollout/rollback limitation acceptance | Release owner | ____________________ | __________ |
| `REVIEW.md` approval | Release owner | ____________________ | __________ |
| Owner production approval (separate from review) | Release owner | ____________________ | __________ |
| Reviewer spot-check/sign-off for `C` | Reviewer | ____________________ | __________ |
| Verification record completed for `C` | Verifier | ____________________ | __________ |

No approval field, signature, or checkbox is filled by this draft. The recorded owner
decisions of 2026-12-21 and 2026-12-26 are noted above but do not fill any approval field or
approve this plan. No commit, push, deploy, or production action was performed in preparing
it.
