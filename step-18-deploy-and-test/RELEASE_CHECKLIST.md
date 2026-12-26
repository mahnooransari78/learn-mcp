# Release checklist: Stockroom sales assistant (step 18)

Use this checklist for every production release and for any manually initiated staging release.
Automatic push-to-`main` staging deployments are **CI staging deployments for verification**,
not approved production releases or release-owner approval; see
[Automatic CI staging deployment versus approved release](#automatic-ci-staging-deployment-versus-approved-release).
The full production release gate below applies before production approval.

**Status:** This checklist is a draft release procedure derived from the repository. It is
not owner-approved release policy and does not approve production. `REVIEW.md` is also a
draft awaiting release-owner approval. Production is prohibited while any blocking finding
is open or any required check is missing, failed, stale, unresolved, or not run. The release
owner recorded two decisions on 2026-12-21 (see
[Release-owner decisions](#release-owner-decisions)): accept `workers.dev` URLs instead of a
custom domain, and waive paid Anthropic LLM evals while keeping the deterministic staging
evaluation mandatory and fail-closed in CI. The original oracle comparison follows the course
procedure as the sole oracle-verification gate; it is recorded `PASS` for candidate `C`
(all 12 rows meet the match rule; rows 1–6 and 8–12 observed fresh on `C` in claude.ai on
2026-12-25 and row 7 owner-reported in ChatGPT and claude.ai on 2026-12-26). On 2026-12-26
the owner also recorded decisions for candidate `C`: F-001 closed for `C`, shared production
enterprise database `WAIVED`, first-release no-rollback limitation accepted with fix-forward
recovery, tainted branch retained quarantined, tenant isolation owner-reported in ChatGPT
and claude.ai (no Company A data visible, including its 2026 sales orders; database-level A8
`NOT RUN`, not a release gate), and staging report `4df2f14f` approved. The AI-assisted
permissions/tenant-isolation/secrets review of 2026-12-26 recorded open Blocking findings
`R-001` (protocol-face per-method scopes) and `R-005` (snapshot drift; live staging
`tools/list` comparison `BLOCKED`) and Important findings `R-002`, `R-003`, `R-004` (not
fixed or accepted). Those decisions resolve the items noted as **accepted/waived/subsumed**;
they do not approve production, approve this checklist or the release plan, or mark any
other check `PASS`.

Related documents:

- [`ARCHITECTURE.md`](../ARCHITECTURE.md) — repository architecture rules and their
  enforcement status.
- [`docs/agentic-app-verification.md`](../docs/agentic-app-verification.md) — available
  checks, exact commands/evidence, and unavailable checks.
- [`VERIFICATION.md`](VERIFICATION.md) — per-candidate verification record template.
- [`REVIEW.md`](REVIEW.md) — draft release review rules.
- [`evals/manual-test-plan.md`](evals/manual-test-plan.md) and
  [`evals/manual-pass.md`](evals/manual-pass.md) — manual cross-client procedure and record.

## Release-owner decisions (recorded 2026-12-21 and 2026-12-26)

The project owner approved these two release-owner decisions. They are recorded policy for
this draft release process. They are not verification evidence and do not mark any required
check `PASS`. The original oracle comparison follows the course procedure
([`docs/agentic-app-verification.md` in `panaversity/learn-mcp`](https://github.com/panaversity/learn-mcp/blob/main/docs/agentic-app-verification.md)
and the local copy [`docs/agentic-app-verification.md`](../docs/agentic-app-verification.md))
as the sole oracle-verification gate.

1. **Accept Cloudflare `workers.dev` URLs instead of requiring a custom domain.**
   - **Rationale:** A custom domain is not required for this release; each environment can
     use its own HTTPS `workers.dev` URL while keeping distinct hosts and resources.
   - **Impact on release gates:** The original Step 18 custom-domain requirement is waived.
     `domains: []` with `workersDev: true` is accepted for staging and production. Former
     BLOCKING finding **B-1** is **accepted by owner decision**, not fixed or verified.
     Release still requires `npm run check:deploy-target -- --mode <mode>` to pass for
     candidate `C` (HTTPS `workers.dev` URL shape, distinct mode hosts/resources, matching
     Hyperdrive/database host) and the deployed `/mcp` URL to be reachable over HTTPS on
     the expected host. Production placeholders, distinct/fresh resources and secrets, and
     all verification checks still block release until completed and recorded.
2. **Waive the paid Anthropic LLM evaluation requirement; keep the deterministic staging
   evaluation mandatory and fail-closed in CI.**
   - **Rationale:** Release gating does not require a paid Anthropic API key or OAuth eval
     token. The deterministic staging evaluation provides repeatable, non-paid gate
     coverage.
   - **Impact on release gates:** Former BLOCKING finding **B-2** is **accepted by owner
     decision**, not fixed or verified. `ANTHROPIC_API_KEY`, `EVAL_MCP_TOKEN`, and
     `STAGING_MCP_URL` are not required for release, and the optional LLM steps in CI are
     not release gates. The deterministic `eval-staging` gate
     (`npm run evals:dry -- --tools-file evals/tools.snapshot.json` and
     `npm run eval:retrieval` against staging) must remain mandatory and fail-closed in
     CI; the current workflow exits non-zero when `DEPLOY_DATABASE_URL` is missing or
     either deterministic check fails, and `deploy-production` requires `eval-staging`
     success and `deploy-staging` output `deployed == 'true'`. Its actual run and pass for
     candidate `C` must still be recorded. Optional LLM eval runs are supplementary only
     and never replace this gate.
3. **Follow the original oracle comparison course procedure; it is the sole oracle gate.**
   - **Rationale:** The original oracle comparison is defined by the course procedure
     ([`docs/agentic-app-verification.md` in `panaversity/learn-mcp`](https://github.com/panaversity/learn-mcp/blob/main/docs/agentic-app-verification.md)):
     the project owner works out each oracle answer another way (Neon SQL Editor on branch
     `step-18-staging`) and the app-side tool result and widget/text output are compared with
     that answer. The owner's 12 unchanged answers are recorded in `VERIFICATION.md` section 6.
   - **Impact on release gates:** The original oracle comparison is the only
     oracle-verification gate and is recorded `PASS` for candidate `C` in `VERIFICATION.md`
     section 6: all 12 rows meet the match rule (money exact to the cent, counts and names
     exact, no other company's data), with rows 1–6 and 8–12 observed fresh on `C` in
     claude.ai on 2026-12-25 and row 7 owner-reported on `C` at staging in ChatGPT and
     claude.ai on 2026-12-26 (signed in as a second company, Company B; no data of Company A
     `qysVUeo2lfjpJNWacpsEDAf4XPXD064F` visible, including its 2026 sales orders). The
     deterministic retrieval evaluation and optional LLM evals are not oracle comparisons.
     Remaining required checks (live catalogue review, full manual pass, reviewer spot-check)
     still apply. Any missing, failed, stale, `BLOCKED`, or unrun remaining required check
     blocks production.

**Recorded owner decisions (2026-12-26, candidate `C`):**

- **F-001 closed for `C`:** `ebf316f` staging verification, queue-routing code unchanged from
  `ebf316f` through `C`, and passing `C` Worker tests close F-001; no fresh live staging
  queue-event check on `C` is required.
- **Shared production enterprise database `WAIVED`:** `ENTERPRISE_APP_DATABASE_URL` and
  `DEPLOY_DATABASE_URL` use the same clean branch `step-18-production`; accepted limitation,
  not verified separation and not `PASS`.
- **First-release no-rollback limitation accepted:** recovery is fix-forward or an
  owner-approved replacement version built under current production bindings; the release
  plan/rollout plan itself remains DRAFT/unapproved.
- **Tainted branch retained:** `step-18-production-tainted` (`br-tiny-surf-bdw2mhsw`) stays
  quarantined and is not deleted; no production configuration points to it.
- **Tenant isolation (owner-reported in ChatGPT and claude.ai):** on staging `C`, signed in
  as a second company (Company B) in ChatGPT and claude.ai, no data of Company A
  `qysVUeo2lfjpJNWacpsEDAf4XPXD064F` was visible, including its 2026 sales orders (oracle row
  7, owner-reported 2026-12-26, not independently observed by the assistant). Only those two
  client rows are covered; Claude Desktop and the full manual tenant-safety cases remain
  unrun. The database-level A8 suite was not run for `C` (`NOT RUN`, not a Step 18 release
  gate; never record it `PASS`).
- **Staging report `4df2f14f` approved:** the report created/published during the 2026-12-25
  verification session is an owner-approved staging data change, disclosed and not undone.

**Current source gaps and blockers (checked 2026-12-26; owner decisions recorded 2026-12-21
and 2026-12-26):**

- **B-1 - `workers.dev` accepted by owner decision (2026-12-21):** the original custom-domain
  requirement is waived. `config/environments.ts` uses `domains: []` and `workersDev: true`
  for staging and production, and `scripts/check-deploy-target.ts` accepting that HTTPS
  `workers.dev` shape is aligned with policy. For candidate `C`, real production resource IDs
  are configured (no `REPLACE_WITH_PRODUCTION_*` placeholders remain), A9 staging and A10
  production deploy-target checks passed (A10 local-only), and production is not deployed, so
  its deployed `/mcp` route is still `NOT RUN`.
- **B-2 - paid LLM evaluation gate waived by owner decision (2026-12-21):** the original
  Step 18 README's paid Anthropic LLM eval requirement is waived. Current CI treats LLM
  evals as optional and non-gating; `ANTHROPIC_API_KEY`, `EVAL_MCP_TOKEN`, and
  `STAGING_MCP_URL` are not required. The deterministic staging evaluation (`evals:dry`
  and `eval:retrieval` in `eval-staging`) remains mandatory and fail-closed and is recorded
  `PASS` for `C` via CI run #10 job/step metadata and local dry run; production remains
  blocked by other open gates/findings.
- **Original oracle comparison (course procedure) - `PASS` for candidate `C`:** the original
  oracle comparison follows the course procedure and is the sole oracle-verification gate.
  Using the project owner's 12 unchanged
  oracle answers (worked out in Neon SQL Editor, branch `step-18-staging`), all 12 rows meet
  the match rule for `C` (`VERIFICATION.md` section 6): rows 1–6 and 8–12 were observed fresh
  on `C` in claude.ai on 2026-12-25, and row 7 is owner-reported on `C` at staging in ChatGPT
  and claude.ai on 2026-12-26, signed in as a second company (Company B), with no data of
  Company A `qysVUeo2lfjpJNWacpsEDAf4XDXP064F` visible, including its 2026 sales orders.
  Remaining obligations (live staging catalogue/reviewer review, full manual pass, reviewer
  spot-check) remain open.
- **Blocking findings from the 2026-12-26 AI-assisted review (open, not waived):**
  - `R-001`: protocol faces (`tasks/*`, `events/*`, `resources/*`, `skills/*`) do not enforce
    per-method scopes (role/membership/ownership/tenant scoping are still checked in
    handlers; no cross-tenant exposure found).
  - `R-005`: local candidate-`C` `tools/list` comparison matches 31 snapshot tool names with
    4 differing definitions (`list_orders`/`compare_designs` descriptions; `start_sales_report`/
    `get_report_status` `_meta`; live widget tools 5 vs snapshot 3); snapshot refresh and
    reviewer catalogue/schema/description/annotation/widget review not run. Live staging
    `tools/list` comparison is `BLOCKED` (read-only unauthenticated `POST /mcp` returned
    HTTP 401; no staging OAuth access token found; creating one would mutate staging).
- **Important findings from the 2026-12-26 AI-assisted review (open; fix or explicit written
  owner acceptance required):** `R-002` (tenant router fails open to shared on D1 error,
  unknown tier, or missing enterprise binding), `R-003` (two-call confirmation fallback
  returns the sealed token in tool output and accepts it as sole proof), `R-004` (audit insert
  best-effort and failures swallowed). None is accepted in writing.
- **Browser check:** manual only. No browser automation exists. Real-client evidence must
  come from the manual pass in claude.ai, Claude Desktop, and ChatGPT.
- **Manual evidence for `C` incomplete:** a limited 2026-12-25 claude.ai check reran oracle
  rows 1-6 and 8-12 with read-only prompts, observed `task-status` widget states and saved
  three sanitized screenshots; the owner reported oracle row 7 on 2026-12-26 in ChatGPT and
  claude.ai. Claude Desktop, most T01-T31 tools and widget states remain unrun;
  `evals/manual-pass.md` and `evals/manual-test-plan.md` records are labelled to earlier
  commits and are not `C` evidence. Minor `M-001` ("Waiting for the tool result..." during a
  confirmation step) is tracked.
- **Observability evidence for `C`:** not recorded (a pre-`C` 2026-12-21 read-only logs
  preflight exists; no fresh `C` logs/traces observation is recorded).
- **Staging database URL prerequisite (MINOR M-1):** staging deploy-target checking needs
  `.dev.vars.staging` or `DEPLOY_DATABASE_URL`; neither is committed. Record `BLOCKED` until
  supplied in the local/CI environment.
- **Staging CI evidence (IMPORTANT I-2):** a push workflow can remain green while skipping
  staging deploy/eval when required credentials are absent. For `C`, CI run #10 metadata
  shows `verify-step-18`, `deploy-staging`, and `eval-staging` succeeded and Cloudflare API
  confirmed staging deployment `6cf6a717-486e-48d1-ac9e-1463db12574f` serving version
  `94785654-12db-4135-87cd-55afc0ee6fdb` at 100%; `deploy-production` was skipped. Exact CI
  log lines were not read (HTTP 403 unauthenticated).
- **Automatic staging is not release approval (IMPORTANT I-1):** pushes to `main` deploy
  staging automatically as a CI verification step; production release approval and review
  remain separate.
- **Approved plan/review:** no written approved release plan was found; `RELEASE_PLAN.md` is
  DRAFT and `REVIEW.md` is a draft; approval fields remain blank.
- **Production deployment and post-deploy verification:** `NOT RUN`; production not deployed.
- **Practice rollback:** staging-only replacement-version recovery drill `PASS` (historical,
  pre-`C` baseline `ea855c2`); first-release production has no rollback target (limitation
  accepted 2026-12-26).

**Proposal labels:** Items marked **PROPOSAL** (including specific rollout percentages,
observation durations, error thresholds, and soak times) are suggestions in this draft, not
existing approved policy. The release owner must approve them before they are treated as
requirements.

### Automatic CI staging deployment versus approved release

- A push to `main` automatically runs `.github/workflows/ci.yml` job `deploy-staging`
  followed by `eval-staging`. That is an **automatic CI staging deployment for verification**,
  not an approved production release, not a manual staging release, and not release-owner
  approval.
- Staging CI evidence still requires the exact candidate commit SHA,
  `deploy-staging` output `deployed == 'true'`, `eval-staging` actually running and succeeding,
  and the recorded staging URL and Cloudflare Worker version ID (IMPORTANT I-2). A green
  workflow alone is insufficient. If `CLOUDFLARE_API_TOKEN` or another prerequisite is absent,
  the push run skips deploy/eval steps; record `BLOCKED` or `NOT RUN`, never `PASS`.
- A manual `workflow_dispatch` and its GitHub approval are CI controls, not release-owner
  approval of `REVIEW.md` or the release plan.
- A manually initiated staging deployment outside the normal push CI flow is a manual staging
  release and follows the release gate below. Production always follows the full release gate
  below and requires release-owner approval.

## Release gate (production releases and manual staging releases)

- [ ] `REVIEW.md` is approved by the release owner for this release, and the approved release
      plan exists and is identified by path/URL/issue.
- [ ] The release candidate is built from commit `C` with a clean working tree. `C` contains
      runtime code, configuration, tests, CI changes, the `X.Y.Z` version in `package.json`
      and `src/server.ts`, and the `CHANGELOG.md` entry without `C`'s own SHA. Commit `D`
      follows `C` as evidence/release-metadata only, records `C`'s full 40-character SHA in
      `VERIFICATION.md`, and finalizes `CHANGELOG.md` with that SHA; it changes no runtime code,
      tests, CI, configuration, dependencies, secrets, migrations, or deployment behavior.
      Tags point to commits, not committed files: annotated `vX.Y.Z` points to `D`, and
      `step-18-done` points to the final learner submission commit (see section 7).
- [ ] **Production/staging URL gate (owner decision 2026-12-21; former B-1 custom-domain
      requirement waived):** production and staging use distinct HTTPS `workers.dev`
      `publicUrl` values matching their configured Worker names; `domains: []` and
      `workersDev: true` are accepted. `npm run check:deploy-target -- --mode <mode>` passes
      for candidate `C` and the deployed `/mcp` host is reachable over HTTPS on the expected
      host. Production resources must still be real and separate (no `REPLACE_WITH_*`
      placeholders). This owner decision does not mark the gate `PASS`; record the actual
      check result for `C`.
- [ ] **Mandatory deterministic staging evaluation gate (owner decision 2026-12-21; paid
      LLM eval requirement waived):** the deterministic `eval-staging` gate runs
      `npm run evals:dry -- --tools-file evals/tools.snapshot.json` and
      `npm run eval:retrieval` against staging, must remain mandatory and fail-closed in
      CI, and must actually run and pass for candidate `C`. Missing `DEPLOY_DATABASE_URL`
      or a failing deterministic check fails `eval-staging`; `deploy-production` requires
      `eval-staging` success and `deploy-staging` output `deployed == 'true'`. Paid
      Anthropic LLM evals (`ANTHROPIC_API_KEY`, `EVAL_MCP_TOKEN`, `STAGING_MCP_URL`) are
      waived and optional; if run, record them separately as supplementary only. They do
      not gate release or replace the deterministic gate.
- [ ] Required checks are green for that exact commit `C`: `npm run typecheck`,
      `npm run test:offline`, `npm run test:worker`,
      `bash scripts/check-architecture.sh`,
      `npm run evals:dry -- --tools-file evals/tools.snapshot.json`,
      `npm run eval:retrieval` against staging, the database-dependent cross-tenant/RLS suite
      against staging is recorded as `NOT RUN` for `C` (not a Step 18 release gate; never
      record it `PASS`; manual tenant-safety cases and the `REVIEW.md` tenant-isolation review
      remain required), the staging deploy-target check (requires `.dev.vars.staging` or
      `DEPLOY_DATABASE_URL`, M-1), the production deploy-target check (HTTPS `workers.dev`
      policy and real separate resources; shared production enterprise database `WAIVED` by
      owner decision 2026-12-26, not verified separation), and a CI run linked to the same
      commit with `deploy-staging` output `deployed == 'true'`, successful deterministic
      `eval-staging`, staging URL, and Cloudflare Worker version ID recorded. A green workflow
      alone is insufficient (I-2).
- [ ] Manual browser/client verification is complete for the affected surface (all three
      target clients for any user-facing tool/widget/confirmation change) and recorded with
      fresh evidence. No automated browser check exists.
- [ ] Original oracle comparison is recorded `PASS` for candidate `C` following the course
  procedure ([`docs/agentic-app-verification.md` in `panaversity/learn-mcp`](https://github.com/panaversity/learn-mcp/blob/main/docs/agentic-app-verification.md)):
  all 12 rows meet the match rule with the project owner's 12 unchanged oracle answers
  (money exact to the cent, counts and names exact, no other company's data). Rows 1–6 and
  8–12 were observed fresh on `C` in claude.ai on 2026-12-25; row 7 is owner-reported on `C`
  at staging signed in as a second company (Company B) in ChatGPT and claude.ai on 2026-12-26:
  no data of Company A `qysVUeo2lfjpJNWacpsEDAf4XPXD064F` was visible, including its 2026
  sales orders. The original oracle comparison is the sole oracle-verification gate; the
  remaining required checks still apply: tool/widget/schema/annotation review against live
  staging `tools/list` and the snapshot (currently `BLOCKED` without an existing staging OAuth
  token; Blocking `R-005`), fresh full manual cross-client expected-outcome pass covering all
  31 tools and 4 widgets in claude.ai, Claude Desktop, and ChatGPT (tenant-safety rows in
  ChatGPT and claude.ai are owner-reported as above), and reviewer spot-check of each
  evidence stream. Any missing, failed, stale, `BLOCKED`, or unrun remaining required check
  blocks production.
- [ ] `VERIFICATION.md` matches the exact candidate commit `C`; evidence/release-metadata
      commit `D` identifies `C` as the verified candidate and changes only verification,
      `CHANGELOG.md` finalization with `C`'s SHA, and release evidence/metadata allowed by the
      approved plan.
- [ ] After every fix, the affected checks were rerun and `VERIFICATION.md`/evidence was
      updated for the new exact candidate commit.
- [ ] No blocking finding in `REVIEW.md` is open; no required check is missing, failed, stale,
      unresolved, skipped, or not run. **Current status for `C`:** Blocking `R-001`
      (protocol-face per-method scopes) and Blocking `R-005` (snapshot drift; live staging
      `tools/list` comparison `BLOCKED`) are open; Important `R-002`, `R-003`, `R-004` are
      open and not accepted in writing. F-001 is closed for `C`, the shared production
      enterprise database is `WAIVED`, the first-release no-rollback limitation is accepted
      (fix-forward), and the tainted branch is retained (owner decisions 2026-12-26).
- [ ] If the work departs from the approved plan, the reason is explained and a revised plan
      is explicitly approved by the release owner before continuing.
- [ ] Practice rollback has been completed on staging and recorded in `VERIFICATION.md`. **Current status (2026-12-22): `PASS` (staging only)** - owner approved the staging-only replacement-version recovery drill; Steps 1-4 completed with final deployment `93050b33-fb42-443d-95dc-2737f8f38bf7` restoring v4 `773ae18b-865a-4604-aa77-5c841565883a`:100 (replacement absent). Override test and post-promotion/post-restore `/mcp` OAuth sign-in plus one read-only tool were verified in Workers Logs. Original direct rollback remains blocked by Cloudflare error 10220 after secret changes; see `VERIFICATION.md` section 8.

## 1. Versioning

- [ ] Choose the next semantic version `MAJOR.MINOR.PATCH` (**PROPOSAL** for the versioning
      rules until the owner approves them):
      - **MAJOR**: breaking change to MCP tool names/arguments/results, auth or scopes,
        widget contracts or stored data that clients/migrations cannot handle.
      - **MINOR**: backward-compatible tools, widgets, skills, events, settings or
        capabilities.
      - **PATCH**: backward-compatible fixes, dependency patches, docs and logging changes.
- [ ] Keep the version identical in:
      - [ ] `package.json` (`version`) in candidate `C`
      - [ ] the MCP server info in `src/server.ts` (`version`) in candidate `C`
      - [ ] the `CHANGELOG.md` entry for `X.Y.Z` (finalized in `D` with `C`'s full SHA)
      - [ ] the annotated Git tag `vX.Y.Z` (a ref pointing to `D`, not a committed file)
      - [ ] the Cloudflare Worker Version tag/message (`--tag vX.Y.Z --message "<summary>"` on
            the supported `cf workers versions create` / `cf deploy` commands)
- [ ] Record the full release candidate commit SHA (`git rev-parse HEAD` at `C`) and the
      previous production version SHA and Cloudflare version ID, if one exists. `C` contains
      the version files and changelog entry without its own SHA; `D` adds `C`'s full SHA to
      `CHANGELOG.md` and `VERIFICATION.md`.

## 2. Changelog

Create or update the step's `CHANGELOG.md` before tagging. There is no committed changelog
yet; add one with the first release. Use Keep a Changelog-style headings and keep entries in
the user's language, not commit hashes alone. The `C`/`D` convention resolves the self-reference
and the two-commit inconsistency (IMPORTANT I-3): candidate `C` contains the entry for `X.Y.Z`
without `C`'s own SHA; evidence/release-metadata commit `D` adds `C`'s full SHA to the entry.
`D` must not change runtime code, tests, CI, configuration, dependency versions, secrets,
migrations, or deployment behavior.

- [ ] Entry has version, UTC release date, and a short summary in `C`; `D` adds the full
      40-character candidate commit SHA for `C` (never `D`'s own SHA as the verified candidate).
- [ ] Sections used where relevant: **Added**, **Changed**, **Fixed**, **Security**,
      **Deprecated**, **Removed**.
- [ ] Call out explicitly:
      - [ ] any tool added, removed, renamed, or whose schema, description, annotations,
            widget URI, or scopes changed;
      - [ ] any widget, skill, resource, event contract, or confirmation-flow change;
      - [ ] any database migration (Neon `db/migrations/*` and D1 `migrations/*`) and whether
            it is backward-compatible with the previous Worker version;
      - [ ] any new or changed secret, binding, queue, Workflow, Durable Object, KV key, or
            environment variable;
      - [ ] any known limitation or follow-up.
- [ ] Tags are Git refs that point to commits, not files committed with the changelog. The
      annotated release tag `vX.Y.Z` points to `D` and is pushed from GitHub Desktop after
      `D` is reviewed. The bootcamp tag `step-18-done` points to the final learner submission
      commit containing the closure artifacts in section 7. The verification/evidence commit
      `D` must not change runtime code after the verified candidate `C`.

## 3. Pre-release checks (staging first)

Run commands from `step-18-deploy-and-test/`. Record each result in `VERIFICATION.md` with
candidate SHA, UTC timestamp, exact command, result (`PASS`/`FAIL`/`NOT RUN`/`BLOCKED`/
`NOT AVAILABLE`/`WAIVED`), and evidence.

- [ ] **Production/staging URL gate (owner decision 2026-12-21; custom-domain requirement
      waived):** verify staging and production each use a distinct HTTPS `workers.dev`
      `publicUrl` matching the configured Worker name, `domains: []` / `workersDev: true`
      is accepted, and `npm run check:deploy-target -- --mode <mode>` passes for candidate
      `C`. Confirm production resources are real and separate (no `REPLACE_WITH_*`
      placeholders) and the deployed `/mcp` host is reachable over HTTPS. This is an
      accepted policy, not a passed check; record actual results for `C`. No custom-domain
      configuration is required.
- [ ] **Staging database URL prerequisite (MINOR M-1):** staging has its own ignored
      `.dev.vars.staging` or `DEPLOY_DATABASE_URL` in the local/CI environment with the staging
      Neon branch host, and production resources/secrets are separate and fresh. Verify
      `npm run check:deploy-target -- --mode staging` and, before production,
      `npm run check:deploy-target -- --mode production`. Record output hosts only, never
      connection strings. Confirm D1, KV, Neon branch, Hyperdrive, queues, Workflow, Durable
      Object namespace, and secret values are distinct between environments. Record `BLOCKED`
      until the staging prerequisite is supplied.
- [ ] Staging database migrations are applied and verified; for production, confirm the
      migration is backward-compatible or plan the expand/migrate/contract sequence.
- [ ] `npm run typecheck` passes.
- [ ] `npm run test:offline` passes.
- [ ] `npm run test:worker` passes.
- [ ] `bash scripts/check-architecture.sh` passes (all 9 checks).
- [ ] `npm run build:widgets` passes (all 4 widgets build; no external URL references).
- [ ] `npm run evals:dry -- --tools-file evals/tools.snapshot.json` passes with 30/30 cases,
      31/31 tools, and 9/9 connector cases read-only. If tool definitions intentionally
      changed, refresh the snapshot from staging with
      `npm run evals -- --save-tools evals/tools.snapshot.json --dry-run`, review the diff,
      and record its hash; do not refresh merely to hide a failure.
- [ ] `npm run eval:retrieval` passes against staging with `APP_DATABASE_URL` set to the
      staging `app_connector` connection string (deterministic test embedder): baseline 10/10
      on-topic top-3 (expected document and line) and 2/2 off-topic abstain. This is not an
      oracle comparison.
- [ ] Database-dependent cross-tenant/RLS suite against staging using connector roles,
      never production/owner credentials:
      `tests/tenancy/cross-tenant.test.ts`, `tests/tenancy/invariants.test.ts`,
      `test/tenant-isolation.test.ts`, `test/rls-matrix.test.ts`, and
      `test/search-isolation.test.ts` (with `EMBEDDINGS_MODE=production` if run). Exact
      targeted command and prerequisites are in `docs/agentic-app-verification.md`. CI's
      offline `verify-step-18` job does not run these tests. **A8 was not run for `C`
      (`NOT RUN`)** and is not a Step 18 release gate; never record it `PASS`. For `C`,
      tenant isolation is owner-reported in ChatGPT and claude.ai via oracle row 7: signed in
      as Company B, no data of Company A `qysVUeo2lfjpJNWacpsEDAf4XDXP064F` was visible,
      including its 2026 sales orders (not independently observed by the assistant). Claude
      Desktop and other tenant-safety rows remain unrun, the `REVIEW.md` tenant-isolation
      review applies, and Important `R-002` (tenant router fails open to shared) remains open.
- [ ] **Staging CI evidence (IMPORTANT I-2):** for the exact candidate commit `C`, the CI run
      has `deploy-staging` succeeded with output `deployed == 'true'`, `eval-staging` actually
      ran and completed successfully, and the staging URL and Cloudflare Worker version ID are
      recorded in `VERIFICATION.md`. A green workflow alone is insufficient because missing
      credentials can skip deploy/eval steps; record skipped staging deployment/evals as
      `BLOCKED` or `NOT RUN`, never `PASS`. Automatic push-to-`main` staging deployment is not
      approved production release (I-1).
- [ ] Manual cross-client plan in `evals/manual-test-plan.md` is completed against staging
      for the affected surface (full 31-tool/4-widget plan for a release, and all three
      clients for user-facing tool/widget/confirmation changes) and recorded in
      `evals/manual-pass.md` with client, date/time, account role, candidate SHA, staging
      version ID, per-case results, and screenshot/recording references. Claude Desktop must
      be actually verified.
- [ ] Evidence ledger: automated checks and manual evidence are linked in
      `VERIFICATION.md`; failed/blocked checks are recorded honestly.
- [ ] Staging soak: **PROPOSAL** — observe staging for an owner-approved duration on the
      exact candidate commit before production approval. No soak duration has been approved
      in the repository; do not treat a draft duration as policy.
- [ ] Original oracle comparison (course procedure, sole oracle-verification gate): record
      the result for exact candidate `C` in `VERIFICATION.md` section 6 following
      [`docs/agentic-app-verification.md`](../docs/agentic-app-verification.md) and the
      course procedure. The project owner's 12 unchanged oracle answers were worked out in
      Neon SQL Editor (branch `step-18-staging`); the app-side tool results and widget/text
      outputs were compared with them. **Result for `C`: `PASS`** — all 12 rows meet the
      match rule; rows 1–6 and 8–12 were observed fresh on `C` in claude.ai on 2026-12-25,
      and row 7 is owner-reported on `C` at staging in ChatGPT and claude.ai on 2026-12-26,
      signed in as a second company (Company B): no data of Company A
      `qysVUeo2lfjpJNWacpsEDAf4XDXP064F` was visible, including its 2026 sales orders.
      Remaining required checks (live staging `tools/list` comparison and reviewer
      tool/widget/schema/description/annotation review — currently `BLOCKED` without an
      existing staging token and recorded Blocking `R-005`; full manual cross-client pass;
      reviewer spot-check) still block production until complete.
- [ ] Automated browser verification: `NOT AVAILABLE` — manual client evidence only.
- [ ] **Deterministic staging evaluation gate (mandatory and fail-closed; paid LLM eval
      requirement waived by owner decision 2026-12-21):** verify the CI run for candidate
      `C` shows `deploy-staging` succeeded with `deployed == 'true'` and `eval-staging`
      actually ran and succeeded. The deterministic checks are
      `evals:dry -- --tools-file evals/tools.snapshot.json` (30/30 cases, 31/31 tools, 9/9
      connector cases read-only) and `eval:retrieval` against staging with the staging
      `app_connector` connection string (10/10 on-topic top-3 with expected document and
      line; 2/2 off-topic abstain). CI must fail closed when `DEPLOY_DATABASE_URL` is
      missing or either deterministic check fails; `deploy-production` requires
      `eval-staging` success. If staging deployment/eval was skipped or blocked, record
      `BLOCKED` or `NOT RUN`, never `PASS`. The original Step 18 README requirement for a
      paid Anthropic LLM eval CI gate is waived; `ANTHROPIC_API_KEY`, `EVAL_MCP_TOKEN`,
      and `STAGING_MCP_URL` are not required. Optional local/CI `npm run evals` runs are
      supplementary only: record them separately with candidate SHA, staging URL/version,
      model, and case totals if run; they do not gate release, test no widgets, and are
      not an oracle comparison.

## 4. Gradual rollout (production)

Cloudflare supports uploading a new Worker Version without routing traffic to it, then
creating a deployment that splits traffic by percentage. `cf deploy --mode production`
deploys at 100% immediately, so use separate version upload and deployment steps when a
gradual rollout is required. Verify every command with the installed CLI (`cf` 1.1.0 and
Wrangler 4.171.1 in this checkout) before running it; commands below use options shown by
their installed `--help`.

### When NOT to use a percentage split

- Database/RLS migrations that the previous Worker version cannot read or write.
- Breaking changes to Durable Object storage, Workflow instance parameters, Queue message
  format, or sealed confirmation state.
- Secret rotation that would make the previous version fail (also blocks rollback to a
  version that used the old secret unless deployment checks are bypassed).
- First production release, or any change that requires an all-or-nothing cutover: deploy to
  staging, verify, then deploy production at 100% and watch continuously. For this first
  release, the owner accepted the no-previous-production-version/no-rollback-target
  limitation on 2026-12-26, with recovery by fix-forward or an owner-approved replacement
  version built under current production bindings; the DRAFT `RELEASE_PLAN.md` section 2
  rollout plan itself remains unapproved.

### Rollout steps (when compatible)

1. [ ] Build widgets and skills, check the production deploy target, and record the current
       production deployment's version ID (the rollback target). These verified read commands
       use `cf` 1.1.0:
       ```bash
       npm run build:widgets
       npm run build:skills
       npm run check:deploy-target -- --mode production
       npx cf workers deployments list --worker learn-mcp-step-18-production
       npx cf workers versions list --worker learn-mcp-step-18-production
       ```
2. [ ] Upload the new version without routing traffic to it. `cf workers versions create`
       supports `--mode`, `--worker`, `--tag`, `--message`, and `--secrets-file`:
       ```bash
       npx cf workers versions create --mode production \
         --worker learn-mcp-step-18-production \
         --tag vX.Y.Z --message "<release summary>" \
         --secrets-file <secrets-file>
       ```
       Alternatively, after `npx cf build --mode production`, the supported `--prebuilt` flow
       is `npx cf workers versions create --prebuilt --mode production --worker
       learn-mcp-step-18-production ...`. Record the returned version ID.
3. [ ] Create a split deployment. **PROPOSAL:** 5% -> 25% -> 50% -> 100%, with a minimum
       15-minute observation at 5% and 30 minutes at each later step (owner approval needed;
       not existing policy). `cf workers deployments create` in `cf` 1.1.0 supports
       `--worker`, `--strategy percentage`, `--versions`, and `--dry-run`, but **does not
       support `--message`**; record the deployment reason externally:
       ```bash
       npx cf workers deployments create --worker learn-mcp-step-18-production \
         --strategy percentage \
         --versions '[{"version_id":"<new-version-id>","percentage":5},{"version_id":"<current-version-id>","percentage":95}]'
       ```
4. [ ] For Durable Object changes, prefer the supported
       `--durable-objects-code-update-mode deferred --durable-objects-code-update-max-delay <seconds>`
       so active objects are not reset mid-user-flow; use `immediate` only when the migration
       requires it. Maximum delay is 86400 seconds per `--help`.
5. [ ] At each step, run the post-release watch below and only widen traffic if the owner's
       approved criteria are met.
6. [ ] Finish with the new version at 100%, record the deployed version ID in
       `VERIFICATION.md`, and keep the previous version ID for rollback.

## 5. What to watch after each release

Watch the production Worker (`learn-mcp-step-18-production`) in **Cloudflare Dashboard ->
Workers & Pages -> Observability**, plus the durable records below. Use the same queries
before the release to establish a baseline.

All numeric thresholds, durations, and delay flags in this section are **PROPOSALS**
unless the release owner approves them; record the approved values before using them as
release criteria.

### Logs (filter `event = tool_call`)

- [ ] **Tool errors:** `event = tool_call` AND `result = error`; compare count, tools, and
      `error_type` against baseline. **PROPOSAL:** pause rollout on any new `error_type` and
      roll back on a sustained spike (> 2x baseline or > 1% of calls over 10 minutes,
      whichever is tighter).
- [ ] **Per-tool health:** group by `tool`; check `duration_ms` (**PROPOSAL:** flag calls
      > 2000 ms) and the ok/error/`confirmation_required`/`rate_limited` mix for changed
      tools.
- [ ] **Per-tenant health:** group by `org_id`; check for one company dominating errors or
      unexpected cross-tenant symptoms. A suspected tenant leak is a release-blocking
      incident; roll back and escalate.
- [ ] **Error classes not payloads:** check `error_type`, `Database operation failed`,
      `Durable Object operation failed`, `Sales report run stopped`, and queue/import
      messages; never expect arguments or output in logs.
- [ ] **Auth/sign-in:** invocation logs `$workers.outcome` (`ok`, `exception`,
      `exceededCpu`), OAuth callback failures, 403/401 spikes; query strings stay redacted.
- [ ] **Background work:** check both DLQs (`order-imports-step-18-production-dlq`,
      `events-step-18-production-dlq`) and consumer lines (`Order import batch applied`,
      `Order import refused`, `Order import batch skipped`, `Event delivery failed`).
      **PROPOSAL:** any new DLQ message is a rollout hold.
- [ ] **Workflows:** `sales-report-step-18-production` failed/errored instances and
      `workflow.start` / `workflow.get` / `workflow.sendEvent` spans.

### Traces

- [ ] Open traces for failing and slow `request_id`s (same ID as the audit row). Check
      `db.route` and `db.transaction` for Neon latency/errors, `queue.send`, `queue.consume`,
      and workflow spans. Queue and Workflow runs start separate traces; join by import ID,
      event name, or report ID.
- [ ] Compare trace shape/latency with the previous version; pause or roll back on a
      systematic connection/query regression or a new span indicating one.
- [ ] If Workers Logs/traces cannot be queried because of missing permissions (as in the
      earlier 403 record), record `BLOCKED`, capture what is available (for example Neon
      `audit_log` and Workers metrics), and do not invent log/trace evidence.

### Metrics and durable records

- [ ] Cloudflare Workers metrics: requests, errors, CPU time, subrequests during the
      observation window.
- [ ] Neon `public.audit_log` (admin or connector role with tenant set): failed outcomes,
      slowest tools, and the window around the deploy; audit log is the durable record beyond
      the 7-day log window.
- [ ] Smoke-test `/mcp` in a real client after widening traffic (at 100%, repeat the affected
      manual cases and confirm sign-in, one read, one write/confirmation).
- [ ] Record release time, version IDs, traffic percentages, observed metrics, anomalies, and
      decision in `VERIFICATION.md` and `NOTES.md`.

### Roll back immediately if (triggers are proposals pending owner approval)

- suspected cross-tenant data exposure, auth/role bypass, or secret leak;
- destructive/write action executes without the required confirmation;
- data loss/corruption or migration incompatibility;
- **PROPOSAL:** sustained 5xx/exception rate above > 1% over 10 minutes or any unhandled
  error class new in this release;
- DLQ growth or workflow failures indicate background work is failing.

## 6. Rollback

> **First-release limitation (owner decision 2026-12-26):** there is no previous production
> version or rollback target for the first production release. The owner accepted this
> limitation with fix-forward recovery (or an owner-approved replacement version built under
> current production bindings). The normal rollback steps below apply once a previous
> production version exists; see [`RELEASE_PLAN.md`](RELEASE_PLAN.md) section 2 and
> [`RELEASE.md`](RELEASE.md).

### Emergency production rollback

1. [ ] Stop the rollout and notify the release owner.
2. [ ] Identify the last known-good production version ID using
       `npx cf workers deployments list --worker learn-mcp-step-18-production`.
3. [ ] Deploy that version at 100%. `cf workers deployments create` supports the flags shown;
       it has no `--message` flag in `cf` 1.1.0:
       ```bash
       npx cf workers deployments create --worker learn-mcp-step-18-production \
         --strategy percentage \
         --versions '[{"version_id":"<previous-good-version-id>","percentage":100}]'
       ```
       (Or use the Cloudflare Dashboard's Workers versions/deployments rollback UI. The
       installed Wrangler 4.171.1 supports
       `npx wrangler rollback <version-id> --name learn-mcp-step-18-production -m "<reason>"`
       — confirm it targets the production Worker and not the development config. A
       deployment-level reason must be recorded in `VERIFICATION.md`/`NOTES.md` because
       `cf workers deployments create` does not accept `--message`.)
4. [ ] Check database compatibility: rollback changes the Worker code, not Neon or D1. If a
       migration is not backward-compatible, roll back code only if the old version can still
       serve; otherwise fix forward or restore from the documented backup plan. Never run
       destructive SQL without owner approval.
5. [ ] Check secrets: a secret changed after the old version was deployed can block a
       rollback. Never bypass deployment checks or use any force option; stop, record the exact
       error, and use a supported recovery path (a replacement version built under the current
       bindings with owner approval, or fix forward).
6. [ ] Verify `/mcp` sign-in and one read tool against production; watch logs/traces for
       recovery and confirm the error spike stops.
7. [ ] Record incident time, version IDs, cause, rollback command/result, and follow-up in
       `VERIFICATION.md`, `NOTES.md`, and `REVIEW.md` findings if it was a release defect.

### Practice rollback (do on staging, never production)

**Current staging status (2026-12-22): `PASS` (staging only).** Owner approved the
replacement-version recovery drill below for staging-only Steps 1-4. Step 1 completed
2026-12-21T18:05:04Z-18:05:13Z UTC with deployment `ca7f828d-c378-4503-a73b-0e9fc2ef5ffc`
(v4 `773ae18b-865a-4604-aa77-5c841565883a`:100, replacement
`b9a13168-0485-42cf-b9e5-a5a529e21a6d`:0). Steps 2-4 completed 2026-12-22T05:18:37Z-05:24:51Z
UTC: override test passed, promotion deployment `3fe70369-c429-4ad2-b959-84b164eaa926` showed
replacement 100%, and restore deployment `93050b33-fb42-443d-95dc-2737f8f38bf7` returned v4
`773ae18b-865a-4604-aa77-5c841565883a` to 100% (replacement absent). Final state verified
2026-12-22T05:25:01Z UTC. Full evidence is in `VERIFICATION.md` section 8.

Original normal rollback remains rejected by Cloudflare after secret changes
(`ENTERPRISE_APP_DATABASE_URL` changed after v3; error 10220). A new version containing the
exact approved v3 code was uploaded with current v4 staging bindings/secrets inherited:
`b9a13168-0485-42cf-b9e5-a5a529e21a6d` (tag `restore-approved-v3-code`). Verified: 13/13
executable modules match v3 (`b9ff75a7-9b7f-4c03-84dd-30e5f6e9061d`); 12/12 bindings match
v4 (`773ae18b-865a-4604-aa77-5c841565883a`); 3/3 `secret_text` bindings inherited
(`BETTER_AUTH_SECRET`, `ENTERPRISE_APP_DATABASE_URL`, `MCP_CONFIRMATION_SECRET`; values
not printed). The replacement was tested at 0% in deployment
`ca7f828d-c378-4503-a73b-0e9fc2ef5ffc`, promoted to 100% in deployment
`3fe70369-c429-4ad2-b959-84b164eaa926`, and v4 was restored to 100% in deployment
`93050b33-fb42-443d-95dc-2737f8f38bf7`. The drill is `PASS` on staging only; never bypass
deployment checks.

**Owner/instructor approval: `APPROVED TO RUN`; execution status: `PASS` (staging only).**
Recorded in `VERIFICATION.md` section 8; owner chat approval received 2026-12-21T17:55Z UTC
accepts the replacement-version recovery drill using `b9a13168` in place of original v3,
staging only, Steps 1-4 (add at 0%, override test, promote to 100%, restore `773ae18b` to
100%). Owner name confirmed as `Mahnoor Ansari`; recorded approval-message receipt time
`2026-12-21T17:55Z UTC`.

#### Replacement-version recovery drill (PASS)

**Approval status.** Original rollback to v3 version
`b9ff75a7-9b7f-4c03-84dd-30e5f6e9061d` is blocked by Cloudflare error 10220 because
`ENTERPRISE_APP_DATABASE_URL` changed after v3. Cloudflare's supported
gradual-deployment/version-override path instead drills recovery with the already-uploaded
replacement version `b9a13168-0485-42cf-b9e5-a5a529e21a6d` (exact v3 code, 13/13 modules;
12/12 bindings match v4; 3/3 inherited secret bindings). Approved procedure: add the replacement
at 0% while v4 `773ae18b-865a-4604-aa77-5c841565883a` remains at 100%; test the replacement with
`Cloudflare-Workers-Version-Overrides` and prove the actual serving version in Workers Logs;
promote to 100%; verify that state; then restore v4 to 100% through the normal supported
deployment process. No bypass, secret change, schema/migration change, or cloud config change
was approved; normal staging auth/OAuth rows created by the drill account are expected and
recorded in `VERIFICATION.md` section 8. Record all evidence in `VERIFICATION.md` section 8.

The procedure below is **approved; all four steps have been executed and passed on staging**.
Run every command from `step-18-deploy-and-test/` only within the recorded staging-only
approval; stop and record the exact error if any deployment check fails. On Windows PowerShell
5.1, JSON and header double quotes must be escaped as `\"` inside single-quoted arguments
(verified syntax below; unescaped double quotes are stripped). Never add
`--bypass-deployment-checks` or any force option.

**Step 0 — read-only baseline (record before any live action):**

```powershell
git rev-parse --short HEAD
git status --short --untracked-files=no
npx cf workers deployments list --worker learn-mcp-step-18-staging -q
npx cf workers versions get b9a13168-0485-42cf-b9e5-a5a529e21a6d --worker learn-mcp-step-18-staging -q
```

Expected: clean tracked tree at `ea855c2`; latest deployment has only v4
`773ae18b-865a-4604-aa77-5c841565883a` at 100%; replacement version exists in version history
but is in no deployment; 13/13 modules match v3, 12/12 bindings match v4, 3 inherited
`secret_text` bindings present (do not print values).

Executed baseline 2026-12-21T18:04:31Z UTC: HEAD `ea855c2`; tracked tree clean; latest
deployment `d7239c77-3523-483b-9b09-757aa3ccbb3f` (created `2026-12-21T09:08:43.411827Z`)
showed only v4 `773ae18b-865a-4604-aa77-5c841565883a`:100. `versions get
b9a13168-0485-42cf-b9e5-a5a529e21a6d --worker learn-mcp-step-18-staging -q` exited 0: version
number 5, tag `restore-approved-v3-code`, compatibility date `2026-12-17`, 12 bindings, 3
`secret_text` bindings; replacement was in no deployment. **Step 0 complete.**

**Step 1 — add replacement at 0% while v4 stays at 100%:**

```powershell
npx cf workers deployments create --worker learn-mcp-step-18-staging `
  --strategy percentage `
  --versions '[{\"version_id\":\"773ae18b-865a-4604-aa77-5c841565883a\",\"percentage\":100},{\"version_id\":\"b9a13168-0485-42cf-b9e5-a5a529e21a6d\",\"percentage\":0}]'
```

Record the returned `<NEW_DEPLOYMENT_ID>` and verify the deployment configuration:

```powershell
npx cf workers deployments get <NEW_DEPLOYMENT_ID> --worker learn-mcp-step-18-staging -q
npx cf workers deployments list --worker learn-mcp-step-18-staging -q
```

Expected: latest (first) deployment shows v4 at `100` and replacement at `0`; percentages sum
to 100. `deployments list` identifies the latest deployment actively serving traffic; use
`deployments get` to preserve the exact deployment record.

Executed 2026-12-21T18:05:04Z-18:05:13Z UTC (exit 0): returned deployment ID
`ca7f828d-c378-4503-a73b-0e9fc2ef5ffc` (created `2026-12-21T18:05:12.656215Z`, source `cf_cli`,
strategy `percentage`). `deployments get ca7f828d-c378-4503-a73b-0e9fc2ef5ffc --worker
learn-mcp-step-18-staging -q` and `deployments list --worker learn-mcp-step-18-staging -q`
(exited 0) showed versions `773ae18b-865a-4604-aa77-5c841565883a`:100 and
`b9a13168-0485-42cf-b9e5-a5a529e21a6d`:0. **Step 1 complete.**

**Step 2 - test the replacement through version overrides (`PASS`):**

**Owner-approved method amendment.** The original plan proposed using MCP Inspector for
Step 2. MCP Inspector was rejected by the Worker's OAuth redirect-URI allowlist with
`invalid_redirect_uri` because its callback is not an allowlisted redirect URI. The owner
approved replacing it with a temporary custom OAuth+MCP client outside the repository. The
client registered a public OAuth client whose `redirect_uris` contains only the allowlisted
Claude callback `https://claude.ai/api/mcp/auth_callback`, intercepted the authorize redirect
in code with manual redirect handling (reading `code` and `state` from `Location` without
contacting `claude.ai`), and exchanged the code at the token endpoint with the same redirect
URI. Step 2 created the throwaway staging admin test account through normal sign-up, sign-in,
and consent; Steps 3 and 4 reused that same account without new registration, sign-up, or
consent. No credentials, authorization codes/state, tokens, or auth headers were printed or
recorded. Staging side effect: normal auth/OAuth rows in staging D1 (verified read-only) and
expected best-effort `audit_log` writes in staging Neon (not directly queried); see
`VERIFICATION.md` section 8.

**Status: `PASS` - executed 2026-12-22T05:18:37Z-05:19:10Z UTC.** A temporary custom-header
MCP client outside the repo completed normal OAuth for a throwaway staging admin test account
(credentials, tokens, and auth headers not printed) and called `list_my_companies` on
`POST https://learn-mcp-step-18-staging.learn-mcp-steps.workers.dev/mcp` with
`Cloudflare-Workers-Version-Overrides: learn-mcp-step-18-staging="b9a13168-0485-42cf-b9e5-a5a529e21a6d"`
on every request. The tool call returned HTTP 200/success (`current_company` role `admin`,
tier `shared`); `cf-ray: a6dcab2c6d6af9e7-MCT`. Workers Logs (queried 2026-12-22T05:21:11Z UTC)
matched `$metadata.rayId = a6dcab2c6d6af9e7`, `$workers.scriptName = learn-mcp-step-18-staging`,
`$workers.scriptVersion.id = b9a13168-0485-42cf-b9e5-a5a529e21a6d`, outcome `ok`, path `/mcp`,
status 200, `mcp-method = tools/call`, timestamp 2026-12-22T05:18:58.596Z, requestId
`275aef42d1fd2ccccbb976d17010f3e0`. All 10/10 targeted OAuth/MCP/request rays matched the
replacement; no ignored-override retry occurred. Deployment stayed
`ca7f828d-c378-4503-a73b-0e9fc2ef5ffc` with v4 100% and replacement 0%. A normal no-override
`GET /` at 2026-12-22T05:19:10Z (`cf-ray: a6dcab8a0c81f9cd-MCT`) logged on v4
`773ae18b-865a-4604-aa77-5c841565883a`, outcome `ok`, requestId
`f729948b35af1a260657f322fa6a9571`. **Step 2 complete.**

Reference probe command:

```powershell
curl.exe -i "https://learn-mcp-step-18-staging.learn-mcp-steps.workers.dev/" `
  -H 'Cloudflare-Workers-Version-Overrides: learn-mcp-step-18-staging=\"b9a13168-0485-42cf-b9e5-a5a529e21a6d\"'
```

Verify the actual serving version in Workers Logs/Observability for each test request:
`$workers.scriptName = "learn-mcp-step-18-staging"` and
`$workers.scriptVersion.id = "b9a13168-0485-42cf-b9e5-a5a529e21a6d"`; correlate by
`$metadata.rayId`, request ID, timestamp, and outcome. Logs can take 15-60 seconds to ingest.
An ignored override would be served by v4 according to the configured percentages, so an HTTP
success without matching `$workers.scriptVersion.id` is not a pass. Also confirm a normal
request without the override is still served by v4 `773ae18b-865a-4604-aa77-5c841565883a` at
100%.

**Step 3 - promote the replacement to 100% (`PASS`; owner approval recorded in
`VERIFICATION.md` section 8):**

**Status: `PASS` — executed 2026-12-22T05:22:07Z-05:23:34Z UTC after successful Step 2.**

```powershell
npx cf workers deployments create --worker learn-mcp-step-18-staging `
  --strategy percentage `
  --versions '[{\"version_id\":\"b9a13168-0485-42cf-b9e5-a5a529e21a6d\",\"percentage\":100}]'
```

Record the returned `<PROMOTION_DEPLOYMENT_ID>`, verify deployment percentages, then repeat
`/mcp` OAuth sign-in plus one read-only tool and confirm Workers Logs for that request show
`$workers.scriptVersion.id = "b9a13168-0485-42cf-b9e5-a5a529e21a6d"`:

```powershell
npx cf workers deployments get <PROMOTION_DEPLOYMENT_ID> --worker learn-mcp-step-18-staging -q
npx cf workers deployments list --worker learn-mcp-step-18-staging -q
```

Expected: latest deployment shows replacement at `100` serving normal traffic (v4 absent from
that deployment). Executed evidence: command exited 0 and returned deployment ID
`3fe70369-c429-4ad2-b959-84b164eaa926` (created `2026-12-22T05:22:14.101126Z`, source `cf_cli`,
strategy `percentage`). `deployments get` and `deployments list` confirmed only replacement
`b9a13168-0485-42cf-b9e5-a5a529e21a6d`:100 (sum 100%). Fresh no-override OAuth sign-in at
2026-12-22T05:23:02Z-05:23:10Z UTC and one read-only `list_my_companies` call at
2026-12-22T05:23:14.241Z returned HTTP 200/success (role `admin`, tier `shared`); tool-call
`cf-ray: a6dcb1814873f9ef-MCT`. Workers Logs matched ray `a6dcb1814873f9ef`, version
`b9a13168-0485-42cf-b9e5-a5a529e21a6d`, outcome `ok`, path `/mcp`, status 200,
`mcp-method = tools/call`, timestamp 2026-12-22T05:23:16.827Z, requestId
`bf3e127593535bdb13ceeb0f520100f4`; all 5/5 OAuth/MCP rays matched replacement. **Step 3
complete.**

**Step 4 - restore v4 to 100% (`PASS`; owner approval recorded in `VERIFICATION.md` section
8):**

**Status: `PASS` — executed 2026-12-22T05:23:49Z-05:24:51Z UTC after successful Step 3.**

```powershell
npx cf workers deployments create --worker learn-mcp-step-18-staging `
  --strategy percentage `
  --versions '[{\"version_id\":\"773ae18b-865a-4604-aa77-5c841565883a\",\"percentage\":100}]'
```

Record the returned `<RESTORE_DEPLOYMENT_ID>`, verify deployment percentages, repeat `/mcp`
OAuth sign-in plus one read-only tool, and confirm Workers Logs show
`$workers.scriptVersion.id = "773ae18b-865a-4604-aa77-5c841565883a"`:

```powershell
npx cf workers deployments get <RESTORE_DEPLOYMENT_ID> --worker learn-mcp-step-18-staging -q
npx cf workers deployments list --worker learn-mcp-step-18-staging -q
```

Expected: latest deployment shows v4 at `100` and replacement is absent from that deployment;
`/mcp` is served by v4. This is a normal supported deployment, not the blocked old-version
rollback; no secrets change because the replacement and v4 share current staging bindings.
Executed evidence: command exited 0 and returned deployment ID
`93050b33-fb42-443d-95dc-2737f8f38bf7` (created `2026-12-22T05:23:56.986061Z`, source `cf_cli`,
strategy `percentage`). `deployments get` and `deployments list` confirmed only v4
`773ae18b-865a-4604-aa77-5c841565883a`:100 (sum 100%, replacement absent). Fresh no-override
OAuth sign-in at 2026-12-22T05:24:25Z-05:24:30Z UTC and one read-only `list_my_companies` call
at 2026-12-22T05:24:34.159Z returned HTTP 200/success (role `admin`, tier `shared`); tool-call
`cf-ray: a6dcb374aba5f9ee-MCT`. Workers Logs matched ray `a6dcb374aba5f9ee`, version
`773ae18b-865a-4604-aa77-5c841565883a`, outcome `ok`, path `/mcp`, status 200,
`mcp-method = tools/call`, timestamp 2026-12-22T05:24:36.641Z, requestId
`95f95cc00661fe4dd9a5f29e5ab4e5da`; all 5/5 OAuth/MCP rays matched v4. Final state checked
2026-12-22T05:25:01Z UTC: HEAD `ea855c2`, tracked tree clean, latest deployment
`93050b33-fb42-443d-95dc-2737f8f38bf7`. **Step 4 complete; drill `PASS`.**

Owner approval is recorded as `APPROVED TO RUN` (approval received 2026-12-21T17:55Z UTC;
owner `Mahnoor Ansari`). Execution status is now `PASS` on staging only; original direct v3
rollback remains `BLOCKED` by Cloudflare error 10220, and this drill does not approve
production.

The generic practice-drill template below remains unexecuted for this current staging state.

1. [ ] Confirm staging is reachable and record its current version IDs:
       ```bash
       npx cf workers deployments list --worker learn-mcp-step-18-staging
       npx cf workers versions list --worker learn-mcp-step-18-staging
       ```
       Record the version currently serving traffic as `<PREVIOUS_VERSION_ID>`.
2. [ ] Choose a different, known-good staging version as `<DRILL_VERSION_ID>`. If none
       exists, upload the current build as a harmless drill version and record the returned
       ID:
       ```bash
       npx cf workers versions create --mode staging \
         --worker learn-mcp-step-18-staging \
         --tag rollback-drill --message "staging rollback drill" \
         --secrets-file <staging-secrets-file>
       ```
3. [ ] Send 100% of staging traffic to the drill version:
       ```bash
       npx cf workers deployments create --worker learn-mcp-step-18-staging \
         --strategy percentage \
         --versions '[{"version_id":"<DRILL_VERSION_ID>","percentage":100}]'
       ```
       Verify `/mcp` sign-in and one read tool.
4. [ ] Roll staging back to `<PREVIOUS_VERSION_ID>` at 100%:
       ```bash
       npx cf workers deployments create --worker learn-mcp-step-18-staging \
         --strategy percentage \
         --versions '[{"version_id":"<PREVIOUS_VERSION_ID>","percentage":100}]'
       ```
       The installed Wrangler also supports
       `npx wrangler rollback <PREVIOUS_VERSION_ID> --name learn-mcp-step-18-staging -m "staging rollback drill"`;
       confirm it targets the staging Worker and not the development config.
5. [ ] Confirm `npx cf workers deployments list --worker learn-mcp-step-18-staging` shows the
       previous version serving traffic, and verify `/mcp` sign-in and one read tool again.
6. [ ] Record the practice rollback (date, version IDs, exact commands, result, duration) in
       `VERIFICATION.md` and `NOTES.md`.
7. [ ] Only after a production rollout exists, rehearse the rollback command path against the
       real production version IDs in a dry run/review; never execute a production rollback as
       a drill.

## 7. Post-release closure

- [ ] Changelog, `VERIFICATION.md`, `NOTES.md`, and screenshots are updated;
      `VERIFICATION.md` identifies the exact candidate commit `C` and records fresh evidence
      (not the earlier manual runs). Evidence/release-metadata commit `D` records `C`'s full
      SHA in `VERIFICATION.md` and finalizes `CHANGELOG.md` with `C`'s SHA without changing
      runtime code, tests, CI, configuration, dependencies, secrets, migrations, or deployment
      behavior.
- [ ] The annotated release tag `vX.Y.Z` points to `D` and is pushed from GitHub Desktop;
      release-owner production approval is recorded separately and is not implied by a tag or
      CI approval. Tags are Git refs pointing to commits, not files committed alongside them.
      Post-release closure artifacts (production screenshots, `NOTES.md` updates, observation
      records) may require a later documentation/evidence-only commit after `D`; the bootcamp
      tag `step-18-done` points to that final submission commit containing all artifacts listed
      in the [Bootcamp submission handoff](#bootcamp-submission-handoff) below.
- [ ] Follow-up findings (important/minor) tracked in `REVIEW.md` or `NOTES.md`.
- [ ] Any unresolved or `NOT AVAILABLE` required check is recorded honestly; the original
      oracle comparison (sole oracle gate, course procedure) is recorded `PASS` for candidate
      `C` (12/12 rows meet the match rule; row 7 owner-reported in ChatGPT and claude.ai),
      and all remaining required checks (live staging `tools/list` comparison and reviewer
      catalogue review, full manual cross-client pass, reviewer spot-check, observability)
      must be recorded with fresh evidence for candidate `C`. Production approval is not
      granted while required gates or blocking findings remain unresolved. Completing the
      bootcamp submission handoff below does not replace or satisfy any production gate.

### Bootcamp submission handoff

These items preserve the complete original Step 18 README "Submission checklist"
(`step-18-deploy-and-test/README.md` lines 121-136; IMPORTANT I-4). They are **learner
actions** for submitting the fork, separate from production release approval and release-owner
actions; completing them does not replace any production gate or owner approval.
Submit through your fork following [`SUBMITTING.md`](../SUBMITTING.md); do not open a pull
request to the bootcamp repo.

**Learner actions (in your fork)**

- [ ] Your fork is synced with the bootcamp repo.
- [ ] All code for this step is in `step-18-deploy-and-test/` and pushed to your fork.
- [ ] No secrets are committed (`.dev.vars.example` only).
- [ ] The server is deployed to your own Cloudflare account and the `/mcp` URL works.
- [ ] Tenant isolation: the cross-tenant suite passes against staging before each production
      release, and no tenant data or settings are shared between environments.
- [ ] It works in claude.ai or Claude Desktop.
- [ ] It works in ChatGPT (custom MCP server).
- [ ] Project defence is recorded (up to five minutes: it works, one tool end to end, one
      tenant-isolation decision, one change you made; see
      [`SUBMITTING.md`](../SUBMITTING.md#10-defend-your-project)) and its link is added to this
      step's `NOTES.md`.
- [ ] Screenshots are committed in this step's folder as `claude.png` and `chatgpt.png` (add
      more files if needed, and crop out anything private), showing your production server
      passing the cross-client test plan in **Claude** and **ChatGPT**.
- [ ] `NOTES.md` starts with this step's live `/mcp` URL.
- [ ] Tagged `step-18-done` and pushed (in GitHub Desktop: **History**, right-click the
      commit, **Create Tag…**, then **Push origin**). The tag points to the final learner
      submission commit containing the required artifacts in this section: `D` if they are
      already present, otherwise a later documentation/evidence-only closure commit. Tags are
      Git refs, not committed files.
- [ ] Submitted once through the [form](https://forms.gle/u1m8F7UjDJxk3J9M6), or your
      response there updated: fork URL, the last step you completed, and its live server URL
      (see [`SUBMITTING.md`](../SUBMITTING.md#8-submit-your-work)).

**Release-owner actions (separate from learner submission)**

- [ ] Record production release approval under the release gate and `REVIEW.md`; learner
      submission actions do not replace release review or owner approval, and release-owner
      approval does not by itself complete the learner submission checklist.
- [ ] Confirm `vX.Y.Z` points to `D`, `step-18-done` points to the final submission commit
      containing the Bootcamp submission handoff artifacts, follow-up findings are tracked,
      and any open blocking finding or unresolved required gate remains recorded as blocking.
      The owner decisions recorded 2026-12-21 accept `workers.dev` URLs (former B-1) and
      waive paid LLM evals while requiring deterministic staging evaluation (former B-2);
      the original oracle comparison follows the course procedure as the sole oracle gate and
      is recorded `PASS` for `C` (12/12 rows; row 7 owner-reported in ChatGPT and claude.ai).
      None of those decisions marks another gate or verification check as passed.
