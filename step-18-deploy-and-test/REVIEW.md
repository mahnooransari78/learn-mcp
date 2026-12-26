# Release review rules for step 18

**Status: APPROVED by owner for commit `6c40dd8`.** Release owner Mahnoor Ansari approved
this `REVIEW.md` on 26-12-2026 (2026-12-26) for commit
`6c40dd8a70c09d9ac3923a713bea1b494e607804`. This approves the review record only; it does not
approve the DRAFT release plan or production. Every production release is reviewed against
the approved plan and the rules below before the owner approves production. An automatic
push-to-`main` staging deployment is a CI staging deployment for verification, not a
production release and not owner approval (`RELEASE_CHECKLIST.md`, IMPORTANT I-1). Manual
`workflow_dispatch` approval in CI is also not release-owner approval.

**Deploy gate:** production is prohibited while any **blocking** finding is open or any
**required check** is missing, failed, stale for the candidate commit, `BLOCKED`, `NOT
AVAILABLE` without an explicit owner decision, or not run. On 2026-12-21 the release owner
recorded two decisions (full record in
[`RELEASE_CHECKLIST.md`](RELEASE_CHECKLIST.md#release-owner-decisions-recorded-2026-12-21-and-2026-12-26)):
accept Cloudflare `workers.dev` URLs instead of a custom domain (former **B-1**), and waive
paid Anthropic LLM evals while keeping the deterministic staging evaluation mandatory and
fail-closed in CI (former **B-2**). B-1 and B-2 are **accepted/waived by owner decision**,
not fixed or verified, and the owner-approved replacement gates must still pass for
candidate `C`. The original oracle comparison follows the course procedure
([`docs/agentic-app-verification.md` in `panaversity/learn-mcp`](https://github.com/panaversity/learn-mcp/blob/main/docs/agentic-app-verification.md))
as the sole oracle-verification gate and is recorded `PASS` for candidate `C` in
`VERIFICATION.md` section 6: all 12 rows meet the match rule using the project owner's 12
unchanged oracle answers (rows 1–6 and 8–12 observed fresh on `C` in claude.ai on
2026-12-25; row 7 owner-reported in ChatGPT and claude.ai on 2026-12-26). **IMPORTANT I-2**
remains: staging evidence must prove `deployed == 'true'` and successful deterministic
`eval-staging` for the exact candidate; a green workflow alone is insufficient. Only the
release owner can approve a departure from the approved plan or accept an important finding
in writing.

**Recorded release-owner decisions (2026-12-26, candidate `C`):**

- Staging report `4df2f14f-5df1-4ede-82a7-8cf69cb8cff2`, created and published under
  Company A in staging during the 2026-12-25 verification session through the normal
  claude.ai approval flow, was approved by the owner. It is a disclosed owner-approved
  staging data change, not a code or configuration change; it was not undone and does not
  approve this draft, the release, or production.
- **F-001 is closed for candidate `C`**: the owner accepted the `ebf316f` staging queue
  verification, verified that the queue-routing code is unchanged through `C`, and the
  passing `C` Worker tests as closure; no fresh live staging queue-event check on `C` is
  required. Evidence is in the F-001 row and `VERIFICATION.md`.
- **Original oracle comparison for `C` recorded `PASS`**: following the course procedure,
  all 12 rows meet the match rule using the project owner's 12 unchanged oracle answers
  (`VERIFICATION.md` section 6). Rows 1–6 and 8–12 were observed fresh on `C` in claude.ai
  on 2026-12-25; row 7 is owner-reported on `C` at staging in ChatGPT and claude.ai on
  2026-12-26.
- **Shared production enterprise database accepted (`WAIVED`)**: `ENTERPRISE_APP_DATABASE_URL`
  uses the same clean production branch as `DEPLOY_DATABASE_URL`; the owner accepted this
  limitation. It is `WAIVED`, not verified separation.
- **First-release no-rollback limitation accepted (fix-forward)**: the owner accepted that
  the first production release has no previous production version or rollback target;
  recovery is fix-forward (or an owner-approved replacement version). This accepts the
  limitation only; it does not approve the release plan or production.
- **Tainted branch retained**: `step-18-production-tainted` (`br-tiny-surf-bdw2mhsw`) stays
  quarantined and is not deleted; no production configuration points to it.
- **Tenant isolation (owner-reported in ChatGPT and claude.ai)**: on staging candidate `C`,
  signed in as a second company (Company B) in ChatGPT and claude.ai, no data of company
  `qysVUeo2lfjpJNWacpsEDAf4XPXD064F` was visible, including its 2026 sales orders (oracle
  row 7; owner-reported, not independently observed). Only those two client rows are
  covered; Claude Desktop and other rows remain unrun. The database-level A8 suite was not
  run for `C` (`NOT RUN`, not a Step 18 release gate; never recorded `PASS`).

## 1. Sources and evidence used for this draft

Checked in this checkout on 2026-12-20:

- Repository-wide rules: `AGENTS.md`, `ARCHITECTURE.md`, `README.md`, `SUBMITTING.md`.
- Step 18 sources: `step-18-deploy-and-test/README.md`, `SECURITY.md`, `OBSERVABILITY.md`,
  `evals/README.md`, `evals/manual-test-plan.md`, `evals/manual-pass.md`,
  `evals/results.md`, `evals/tool-review.md`, `evals/tool-choice.json`,
  `evals/tools.snapshot.json`, `evals/retrieval.json`,
  `scripts/check-architecture.sh`, `scripts/check-deploy-target.ts`,
  `scripts/eval-retrieval.ts`, `scripts/evals.ts`, `config/environments.ts`,
  `cloudflare.config.ts`, `wrangler.jsonc`, `.github/workflows/ci.yml`, `package.json`, and
  the `src/` and `test/` implementation.
- Release documents created/reconciled during this documentation pass from repository
  evidence: `ARCHITECTURE.md`, `docs/agentic-app-verification.md`,
  `step-18-deploy-and-test/VERIFICATION.md`, `step-18-deploy-and-test/RELEASE_CHECKLIST.md`, and this draft.

**Still missing or unresolved at draft time (source gaps for any production review):**

- **ACCEPTED BY OWNER DECISION (2026-12-21) — B-1 custom-domain requirement waived;
  `workers.dev` URLs accepted:** the original Step 18 README custom-domain requirement is
  waived. Staging and production use distinct HTTPS `workers.dev` `publicUrl` values;
  `domains: []` and `workersDev: true` in `config/environments.ts` and the matching
  accepted `workers.dev` shape in `scripts/check-deploy-target.ts` are now aligned with
  owner policy. B-1 is not fixed or verified by this decision. The release gate still
  requires the deploy-target check and deployed HTTPS route to be verified for candidate
  `C`. For candidate `C`, production resource IDs are configured (no placeholders) and the
  local deploy-target check passed; production is not deployed, so its deployed route is
  still not verified.
- **ACCEPTED BY OWNER DECISION (2026-12-21) — B-2 paid Anthropic LLM evaluation
  requirement waived; deterministic staging evaluation remains mandatory:** the original
  Step 18 README requirement for the step 17 automated eval script against staging with
  `ANTHROPIC_API_KEY` as a CI secret is waived. `ANTHROPIC_API_KEY`, `EVAL_MCP_TOKEN`, and
  `STAGING_MCP_URL` are not required for release; optional LLM steps in CI are
  supplementary only. The deterministic staging evaluation in CI `eval-staging`
  (`npm run evals:dry -- --tools-file evals/tools.snapshot.json` and
  `npm run eval:retrieval` against staging) must remain mandatory and fail-closed: it fails
  when `DEPLOY_DATABASE_URL` is missing or either check fails, and `deploy-production`
  requires `eval-staging` success and `deploy-staging` output `deployed == 'true'`. For
  candidate `C`, CI run #10 recorded `deploy-staging` as deployed (Cloudflare deployment
  `6cf6a717-486e-48d1-ac9e-1463db12574f`, version `94785654-12db-4135-87cd-55afc0ee6fdb`) and
  `eval-staging` as run and passed (see `VERIFICATION.md` rows A5, A7, A11); exact CI job-log
  lines were not read because the job-log endpoint returned HTTP 403 unauthenticated; the
  deterministic gate remains mandatory and fail-closed.
- **IMPORTANT I-1 — Automatic staging is not release approval:** push-to-`main` staging
  deployment is a CI staging deployment for verification, not an approved production release;
  production review and owner approval remain separate.
- **IMPORTANT I-2 — Staging deployment/eval evidence can be skipped:** a green CI workflow can
  hide skipped `deploy-staging`/`eval-staging` jobs when credentials are absent. Staging
  evidence requires `deploy-staging` output `deployed == 'true'`, successful deterministic
  `eval-staging`, matching candidate SHA, and recorded staging URL and Worker version ID.
- **MINOR M-1 — Staging database URL prerequisite:** staging deploy-target checking needs
  `.dev.vars.staging` or `DEPLOY_DATABASE_URL`; neither is committed.
- **Approved release plan:** no written approved plan or its contents were found in the
  repository. A DRAFT release plan is at [`RELEASE_PLAN.md`](RELEASE_PLAN.md) (not approved);
  its approval path/URL/issue and contents must be supplied and approved before scope
  compliance can be reviewed.
- **Owner approval of this `REVIEW.md`:** approved by owner Mahnoor Ansari on 26-12-2026
  (2026-12-26) for commit `6c40dd8a70c09d9ac3923a713bea1b494e607804`. This approves the
  review record only; the DRAFT release plan and production remain unapproved.
- **Completed `VERIFICATION.md` for a candidate commit:** only a partial record exists for
  candidate `C` (`6c0e55033f4f5c656ea2059ece1fea8e75a27dc3`); it is not a completed
  verification. No candidate commit has a completed verification record.
- **Open blocking gates for candidate `C` (updated 2026-12-26):** a fresh full manual
  cross-client pass for `C` has not been recorded. A limited claude.ai browser check on
  2026-12-25 after the staging deployment reran oracle rows 1–6 and 8–12 with read-only
  prompts and confirmed the `task-status` widget renders for published report `df1d0f51`
  and two states of `4df2f14f`, with three sanitized screenshots. The owner reported oracle
  row 7 on `C` at staging on 2026-12-26, signed in as a second company (Company B) in
  ChatGPT and claude.ai: no data of company `qysVUeo2lfjpJNWacpsEDAf4XPXD064F` was visible,
  including its 2026 sales orders (owner-reported; not independently observed). Using the
  project owner's 12 unchanged oracle answers, all 12 rows meet the match rule, so the
  original oracle comparison (course procedure, sole oracle gate) is recorded `PASS` for
  `C` in `VERIFICATION.md` section 6. Apart from that owner-reported row 7 in ChatGPT and
  claude.ai, Claude Desktop and most tools and widget states remain unrun, and the full
  plan remains open. That session also created and published staging report `4df2f14f`
  through the normal approval flow (owner-approved on 2026-12-26; disclosed in
  `VERIFICATION.md` section 4; not undone). The **tool snapshot has been refreshed**
  (`evals/tools.snapshot.json`, commit `6c40dd8`) but the **live staging `tools/list` has not
  been checked** (an earlier read-only unauthenticated `POST /mcp` returned HTTP 401 and no
  staging OAuth access token exists without mutating staging); the reviewer
  catalogue/schema/description/annotation/widget review has not run. **F-001 is closed for `C`**
  (owner decision 2026-12-26), **the shared production enterprise database is `WAIVED`**
  (owner decision 2026-12-26), the **first-release no-rollback limitation is accepted
  (fix-forward)**, and the **tainted branch is retained** (owner decision 2026-12-26).
  Production is not deployed; the release plan remains DRAFT/unapproved and production is
  not approved. The owner approved this `REVIEW.md` on 26-12-2026 (2026-12-26) for commit
  `6c40dd8a70c09d9ac3923a713bea1b494e607804`; that approval does not approve the release
  plan or production.
  Status of the 2026-12-26 AI-assisted permissions/tenant/secrets review findings (also in
  the findings log below): Blocking `R-001` (protocol faces lack per-method scope
  enforcement) and Important `R-002` (tenant router fails open to shared) are **fixed
  locally, tests pass (173 offline, 133 Worker); not yet verified on staging**; Blocking
  `R-005` (tool snapshot and live staging `tools/list`) is **snapshot refreshed; live
  staging `tools/list` not checked**; Important `R-003` (two-call confirmation fallback
  token is sole proof) and `R-004` (audit insert best-effort/swallowed) are **accepted by
  owner**. Minor `M-001` ("Waiting for the tool result...") is tracked. See the candidate
  `C` open items and `RELEASE_PLAN.md` (DRAFT) for the full remaining-gate list.
- **Original oracle comparison (course procedure, sole oracle gate) `PASS` for `C`:** the
  original oracle comparison follows the course procedure in
  [`docs/agentic-app-verification.md` in `panaversity/learn-mcp`](https://github.com/panaversity/learn-mcp/blob/main/docs/agentic-app-verification.md)
  and the local copy [`docs/agentic-app-verification.md`](../docs/agentic-app-verification.md).
  The project owner's 12 unchanged oracle answers are recorded in `VERIFICATION.md` section
  6; rows 1–6 and 8–12 were observed fresh on `C` in claude.ai on 2026-12-25 and row 7 is
  owner-reported on `C` at staging in ChatGPT and claude.ai on 2026-12-26 (signed in as
  Company B: no data of Company A `qysVUeo2lfjpJNWacpsEDAf4XPXD064F` was visible, including
  its 2026 sales orders). All twelve rows meet the match rule, so the original oracle
  comparison is recorded `PASS` for `C`; it is the only oracle-verification gate. The
  retrieval eval and optional LLM evals are not oracle comparisons.
- **Automated browser check:** none exists. Real-client verification is manual only.
- **Fresh manual client evidence:** `evals/manual-pass.md` records earlier claude.ai and
  ChatGPT runs labelled to `0cce94dd4eccf363efe53fba361cfcd880b4d4ab`,
  `7eb1f4ec9889c2f682c058e7adf4027ee070f8b0`, and
  `ebf316f85c7e5a3bcb323d55f8985eb7dbf3b496`; it leaves Claude Desktop unrun, records partial
  W02/W04 results for `ebf316f`, and is not fresh evidence for `C`. Three sanitized fresh
  screenshots for `C` were captured in the limited 2026-12-25 claude.ai check
  (`verification/screenshots/6c0e550-claudeai-task-status-*.png`); the ten earlier screenshots
  are renamed `999959b-claudeai-*.png` and are pre-`C` evidence, not `C` evidence. Earlier
  Workers Logs/traces permission limitations are also noted.
- **Production resources and limitations (updated 2026-12-26):** in candidate `C`,
  `config/environments.ts` no longer has `REPLACE_WITH_PRODUCTION_*` placeholders.
  Production D1, KV, Hyperdrive, four queues, clean Neon branch `step-18-production`, and
  fresh production GitHub environment secrets are recorded in `VERIFICATION.md` section 2.1.
  Production has not been deployed. Owner decisions recorded 2026-12-26: the tainted branch
  `step-18-production-tainted` is retained quarantined; the first production release's
  no-previous-version/rollback-target limitation is accepted with fix-forward recovery; and
  the shared production database for `ENTERPRISE_APP_DATABASE_URL` and `DEPLOY_DATABASE_URL`
  is accepted (`WAIVED`, not verified separation). The release plan and production approval
  remain unapproved.

These documents are derived from repository evidence; they are not owner-approved policy
unless the owner explicitly approves them. If the owner supplies a different original
`ARCHITECTURE.md`, verification procedure, oracle procedure, or approved plan, reconcile
and re-review before relying on this draft.

## 2. Review inputs and metadata

Record for every review:

| Field | Value |
| --- | --- |
| Release version / tag | `0.2.0` / tag not created (pending evidence/metadata commit `D`) |
| Verified candidate commit (`C`, full 40-char SHA) | `6c0e55033f4f5c656ea2059ece1fea8e75a27dc3` |
| Evidence/release-metadata commit (`D`, full 40-char SHA) | pending — not yet committed (documentation/evidence updates are in the working tree) |
| Tag convention and targets | Annotated `vX.Y.Z` points to `D`; `step-18-done` points to final learner submission commit (`D` or later documentation/evidence-only closure commit). Tags are refs, not committed files. |
| Previous production commit / version ID | none — first production release; production not deployed; no previous production version exists to roll back to |
| Approved plan reference (path/URL/issue) | none found in current checkout; no approved plan recorded |
| `REVIEW.md` approval date/reference | Approved by owner Mahnoor Ansari, 26-12-2026 (2026-12-26), for commit `6c40dd8a70c09d9ac3923a713bea1b494e607804` (`6c40dd8`); review-record approval only, not release-plan or production approval |
| Staging URL and Worker version ID tested | `https://learn-mcp-step-18-staging.learn-mcp-steps.workers.dev/mcp` / `94785654-12db-4135-87cd-55afc0ee6fdb` (version number 10; Cloudflare deployment `6cf6a717-486e-48d1-ac9e-1463db12574f`, created `2026-12-25T07:21:05.831432Z`, verified via Cloudflare API; deployed by CI run #10 and deterministically CI-evaluated for `C`; limited claude.ai browser check recorded for `C` (read-only oracle prompts; separate owner-approved staging report write disclosed in `VERIFICATION.md` section 4; owner decision 2026-12-26), no full manual pass) |
| Production Worker / version ID | `learn-mcp-step-18-production` / not deployed (no production version ID; `deploy-production` job `159969818394` skipped in CI run #10) |
| `VERIFICATION.md` status and last updated (UTC) | PARTIAL — evidence recorded for `C`, not a completed verification; last updated 2026-12-26 in working tree (pending commit `D`) |
| Changelog entry / commit | `CHANGELOG.md` in working tree records `C`'s full SHA for pending `D`; `C` itself (`6c0e550`) did not contain `C`'s SHA |
| Live staging `tools/list` comparison (2026-12-26, read-only) | Snapshot refreshed; live staging `tools/list` not checked. `evals/tools.snapshot.json` refreshed in commit `6c40dd8` (31 tools; file SHA-256 `146a3fde4e073ec963bbea32ef249df785dcc1d398ebb6f3558c243f09f10c93`). An earlier read-only unauthenticated `POST /mcp` returned HTTP 401; no staging OAuth access token found and creating one would mutate staging. |
| AI-assisted permissions, tenant-isolation and secrets review (2026-12-26) | Recorded below (source review only, not reviewer sign-off): Blocking `R-001`, `R-005`; Important `R-002`, `R-003`, `R-004`. Status: `R-001` and `R-002` fixed locally, tests pass (173 offline, 133 Worker); not yet verified on staging; `R-003` and `R-004` accepted by owner; `R-005` snapshot refreshed; live staging `tools/list` not checked. |
| Reviewer and date (UTC) | not recorded |
| Decision | `REVIEW.md` approved by owner Mahnoor Ansari on 26-12-2026 (2026-12-26) for commit `6c40dd8a70c09d9ac3923a713bea1b494e607804`; production not approved — release plan remains DRAFT, release plan/production approval fields are blank, and remaining gates include staging verification of the local fixes and the live staging `tools/list` check (`R-005`: snapshot refreshed; live staging `tools/list` not checked) |

## 3. Severity levels

Mark every finding with one of these levels in the findings log (**section 10**):

- **Blocking** — must be fixed (and affected checks rerun, evidence updated) before
  production; or the work must stop and wait for owner approval of a revised plan.
  Blocking includes:
  - change outside the approved plan without a revised plan explicitly approved by the owner;
  - any actual or plausible cross-tenant data exposure, tenant-scoping gap, or shared tenant
    resource across environments;
  - auth, role, scope, or membership-check bypass; missing or broken confirmation for a
    destructive/irreversible/costly action; secret committed, exposed, logged, or shared
    between environments;
  - violation of an architecture rule in `ARCHITECTURE.md` (including review rules not
    machine-enforced) or the architecture guard;
  - wrong or unsafe tool schema, description, or annotation (for example a write tool marked
    read-only, a missing destructive hint, a misleading description that can cause an unsafe
    choice, or unvalidated/unbounded input);
  - `VERIFICATION.md` missing, stale, failing, or naming a different candidate commit than
    the release candidate `C`;
  - missing required check (**section 9**), unresolved failed/blocked check, required check
    recorded as `NOT AVAILABLE` without the owner's explicit recorded decision, an
    owner-approved replacement gate not satisfied, unapproved production resource
    placeholders, or an unsafe deployment target; this includes the mandatory deterministic
    staging evaluation not running/succeeding, the original oracle comparison (course
    procedure, sole oracle-verification gate) not satisfied, and I-2 (no proof that staging
    actually deployed with `deployed == 'true'` and deterministic `eval-staging` succeeded);
  - missing or incomplete manual browser/client evidence for the affected surface or required
    clients, or missing practice rollback on staging.
- **Important** — not a production blocker by itself, but must be fixed before production or
  explicitly accepted in writing by the release owner; the owner may upgrade any important
  finding to blocking. Examples: unclear docs/changelog omissions, minor performance or
  observability gaps, non-security test gaps, inaccurate non-blocking tool wording.
- **Minor** — polish or follow-up that does not affect safety, scope, or production behavior;
  record and track; does not block.

Only the owner can approve a departure from the plan. If a fix requires departing from the
approved plan, stop, explain why, propose the revised plan, and wait for the owner's approval
before implementing. After each fix, rerun the affected checks (and any check whose evidence
changed), update `VERIFICATION.md`/release evidence for the new exact candidate commit, and
re-evaluate the finding.

## 4. Rule 1: It does what the approved plan says, with no change outside it

- [ ] Compare the candidate commit `C` with the previous production release commit:
      `git diff --stat <previous-release-sha>..<C>` and review the full diff.
- [ ] Map every changed file to an item in the approved plan. Files with no matching plan
      item are a **blocking** scope finding unless the owner explicitly approved a revised
      plan that includes them.
- [ ] Bootcamp-owned files are not edited (`README.md`, `AGENTS.md`, `SUBMITTING.md`,
      `.claude/skills/`, step `README.md` files); learner notes live in `NOTES.md`.
- [ ] No unrelated refactors, dependency upgrades, formatting sweeps, or config changes beyond
      what the plan states. Dependencies remain pinned; no new dependency without plan
      approval.
- [ ] Generated/build output (`node_modules/`, `.wrangler/`, `.cloudflare/`, `dist/`,
      `widgets/dist/`, `widgets/generated/`, `src/skills/generated/`) and secret files
      (`.dev.vars*`, `secrets*.json`) are not tracked.
- [ ] The release candidate `C` is clean, pushed to the fork's `main`, and matches the commit
      CI verified; `NOTES.md` and `CHANGELOG.md` describe the same change.
- [ ] **IMPORTANT I-3 — `C`/`D` commit, changelog, and tag convention:** `C` contains runtime
      code/configuration/tests/CI changes, the `X.Y.Z` version in
      `package.json` and `src/server.ts` MCP server info, and the `CHANGELOG.md` entry for
      `X.Y.Z` without `C`'s own SHA. Evidence/release-metadata commit `D` follows `C`:
      `git diff C..D` changes only `VERIFICATION.md`, the final `CHANGELOG.md` entry adding
      `C`'s full SHA, and release evidence/metadata allowed by the approved plan; no
      application, test, CI, config, dependency, secret, migration, or deployment change
      occurs after `C`. If any such change is needed, treat it as a new candidate and rerun
      checks.
- [ ] Version `X.Y.Z` is identical in `package.json`, `src/server.ts`, the final
      `CHANGELOG.md` entry in `D` (which also records `C`'s full SHA), and the annotated tag
      `vX.Y.Z`; the Cloudflare Worker Version tag/message uses `vX.Y.Z`. Tags are Git refs
      pointing to commits, not files committed with the changelog: `vX.Y.Z` points to `D`, and
      `step-18-done` points to the final learner submission commit containing the closure
      artifacts (`D` or a later documentation/evidence-only closure commit).
- [ ] If any item above departs from the approved plan, the departure is explained and a
      revised plan is approved by the owner before this review continues.

## 5. Rule 2: Tenant isolation, permissions and secrets

### Tenant isolation

- [ ] Tenant identity (`orgId`), user, role, and tier come only from the verified token and
      per-request resolution; no tool, resource, prompt, or protocol input accepts a company
      or user ID. No switch-company tool.
- [ ] Membership and role are re-checked against the database on every request; removal or
      demotion takes effect on the next call.
- [ ] Every business row carries `org_id`; RLS is enabled and forced with both `USING` and
      `WITH CHECK` on `current_setting('app.tenant_id', true)`. The tenant is set per
      transaction via `set_config(..., $1, true)` through the single helper in
      `src/db/tenant.ts`. The connector role has no `BYPASSRLS`; Hyperdrive query caching is
      off; owner credentials are never used by the Worker.
- [ ] Shared-tier companies use shared tables under RLS; enterprise companies route to their
      own database; tools do not branch on tier and migrations cover every tenant database.
      **2026-12-26 source review:** **Important `R-002`** records that
      `lookupTenantRoute`/`normalizeTier`/`fallbackForBinding` can silently fall back to the
      shared database on a D1 error, unknown tier, or missing enterprise binding instead of
      failing closed.
- [ ] KV keys, Durable Object names, cache entries, and log fields are tenant-scoped
      (`org:<orgId>:...`) and built from verified IDs, never tool input.
- [ ] Any caller-dependent list/read result uses `cacheScope: "private"` (no shared cache
      leaking one company's answer to another).
- [ ] Queue messages, Workflow runs, tasks, and events carry the tenant envelope (`orgId`,
      `userId`, `requestId`) and re-validate it; background work re-checks current
      membership/role in the database immediately before each consequential action (write,
      send, payment, approval) and stops with a recorded reason if the right is gone.
      Scheduled/service work uses its own least-privilege identity.
- [ ] Confirmations are sealed with HMAC and bound to company, user, tool, arguments, and
      expiry; a retry from another company/user is refused; missing/short
      `MCP_CONFIRMATION_SECRET` fails closed. The two-call fallback is present and checked.
      **2026-12-26 source review:** sealing/binding/fail-closed secret verified
      (`src/confirmation.ts:209-231, 351-402`); **Important `R-003`** records that the
      fallback token is returned in tool output and accepted as sole proof without the typed
      form answer (`src/confirmation.ts:305-321, 357-359, 404-426`).
- [ ] Staging and production share no D1 database, KV namespace, Neon branch, Hyperdrive
      config, queue, Workflow, Durable Object namespace, or secret;
      `npm run check:deploy-target -- --mode <mode>` passes for the target environment.
      Staging needs `.dev.vars.staging` or `DEPLOY_DATABASE_URL` (MINOR M-1). **Owner
      decision 2026-12-21 (former B-1 custom-domain requirement waived):** production and
      staging use distinct HTTPS `workers.dev` `publicUrl` values matching their configured
      Worker names; `domains: []` and `workersDev: true` are accepted. The deploy-target
      check must pass for candidate `C`, production resources must be real and separate
      (no `REPLACE_WITH_*` placeholders), and the deployed `/mcp` route must be HTTPS
      reachable on the expected host. No custom-domain configuration is required. This
      decision accepts the URL policy; it does not mark the deploy-target check passed.
      Resource/secret distinctness and freshness are confirmed separately because the script
      does not inspect secret values or actual provisioned resources.
- [ ] Database-dependent cross-tenant/RLS tests pass against staging for candidate `C` using
      connector roles, never production or owner credentials:
      `tests/tenancy/cross-tenant.test.ts`, `tests/tenancy/invariants.test.ts`,
      `test/tenant-isolation.test.ts`, `test/rls-matrix.test.ts`, and
      `test/search-isolation.test.ts` as applicable. Record the exact command and results;
      CI's offline `verify-step-18` job does not run these.

### Permissions

- [ ] Every tool enforces its scope (`sales:read`, `sales:write`, `admin:members`) and its
      role check (admin vs member) as a second guard; the wrong scope/role returns a clear,
      recoverable, non-leaking refusal. **2026-12-26 source review:** every tool receives a
      scope challenge in `src/server.ts:132-192`; all admin tools check `identity.role !==
      "admin"`; **Blocking `R-001`** records that non-tool protocol faces (`tasks/*`,
      `events/*`, `skills/*`, `resources/*`) do not enforce per-method scopes.
- [ ] Admin-only tools (schema, audit log, membership, settings, playbook, SSO, policy add,
      product embedding, report approval) refuse members with a clear, non-leaking error.
- [ ] Destructive, irreversible, costly, or side-effecting tools require confirmation
      (elicitation form mode, or the stateless two-call `confirmation_token` fallback),
      re-check role/authority in the handler and inside background continuations.
- [ ] Errors are clear and recoverable, do not leak another tenant's existence or data, and
      do not return secrets/stack traces/connection strings.
- [ ] Rate limits and quota/limit checks apply per user (read, AI, write, semantic searches,
      protocol faces) and cannot be escaped by another face or client.

### Secrets and data handling

- [ ] No secret values in git, `.dev.vars.example` (placeholders only), source, built widget
      HTML, or config; `test/secret-hygiene.test.ts` and architecture grep checks pass.
      `.dev.vars*` is ignored and untracked.
- [ ] `BETTER_AUTH_SECRET`, `MCP_CONFIRMATION_SECRET`, `ENTERPRISE_APP_DATABASE_URL`, and any
      new secret are declared via `bindings.secret()`/Wrangler and set per environment; fresh
      production secrets are not reused from staging. Secret rotation status is recorded
      (rotation can block rollback to an older version).
- [ ] Logs and traces carry identifiers only; never arguments, tool output, customer data,
      CSV rows, drafts, document bodies, search queries, error messages, connection strings,
      or tokens. `safeErrorMessage` bounds/redacts background messages; OAuth query strings
      are redacted (`redact_query_string`); spans carry identifiers only.
- [ ] Outbound fetches (webhooks, SSO discovery) use the safe URL policy; no token
      passthrough; tool results treat fetched/data text as untrusted, never authority.
- [ ] Untrusted text (CSV, notes, policy docs, playbook, product descriptions, events,
      errors) cannot inject instructions that bypass confirmation/scope/tenant rules;
      `test/injection.test.ts` and related tests pass.

## 6. Rule 3: Architecture rules

The authoritative architecture summary in this checkout is `ARCHITECTURE.md`, derived from
`AGENTS.md` and the repository code/scripts. It labels each rule as script-enforced,
test-covered, review rule, or current limitation. Review all rules there, including those
that are not enforced by `scripts/check-architecture.sh`.

- [ ] `bash scripts/check-architecture.sh` passes on candidate `C` (all nine checks).
- [ ] MCP server uses Cloudflare's stateless `createMcpHandler` from `agents/mcp/server`;
      `src/handler.ts` defines `createHandler` with `createMcpHandler`, `src/index.ts` calls
      it once at module scope, and `src/server.ts` creates a fresh `McpServer` per request;
      no `McpAgent` class anywhere in `src/`.
- [ ] No removed protocol sessions or `initialize` handshake; no deprecated Sampling, Roots,
      Logging feature, or HTTP+SSE transport; use OpenTelemetry for logs/traces.
- [ ] Each step folder is self-contained; no imports across `step-NN-*` folders.
- [ ] No `nodejs_compat` flag; Node compatibility comes from the compatibility date
      (`2026-12-17`), and `compatibility_date` matches the step.
- [ ] No hard-coded Cloudflare `account_id`; resource IDs in config are public IDs or
      placeholders, never secrets.
- [ ] Observability is enabled with Workers Logs and traces persisted, invocation logs on,
      sampling as reviewed (`head_sampling_rate: 1`), and `redact_query_string: true` in both
      `wrangler.jsonc` and `cloudflare.config.ts`.
- [ ] `src/db/tenant.ts` sets `app.tenant_id` with `set_config()` inside each transaction; no
      direct owner connection in the Worker; `src/db/router.ts` routes shared/dedicated tiers
      without tool code knowing the tier.
- [ ] Data stores match the stack rules: KV for small read-mostly cache/notes; D1 for auth
      and control-plane routing only; Neon for business records; pgvector on Neon for
      embeddings (`bge-m3`, 1,024 dims, same RLS); Durable Objects for small strongly
      consistent per-tenant/user state; Queues for fan-out with idempotent at-least-once
      consumers and DLQs; Workflows for ordered durable jobs with status; no business data or
      per-request state kept in Worker memory between requests.
- [ ] Tool inputs are validated with tight schemas (Zod): required fields, enums,
      length/range limits; outputs include structured content plus a short text summary;
      errors are recoverable.
- [ ] Responses are paginated/summarized and bounded for model context; widgets are
      self-contained `ui://` resources with small payloads and host theming respected.
- [ ] Dependencies are minimal and pinned; TypeScript strict mode with no unexplained
      `any`; ES modules and `async`/`await`.
- [ ] Any architecture rule added or clarified in `ARCHITECTURE.md` that is review-only is
      checked here; no finding against it is waived without owner approval.

## 7. Rule 4: Tool schemas, descriptions and annotations

Review the live staging `tools/list` against `evals/tools.snapshot.json` and the previous
release for every added, removed, or changed tool, resource, skill, and widget.

- [ ] `npm run evals:dry -- --tools-file evals/tools.snapshot.json` passes with the expected
      case/tool counts (currently 30/30 cases, 31/31 tools, 9/9 connector cases read-only);
      if tool definitions changed intentionally, the snapshot is refreshed from staging with
      the documented command and the diff is reviewed and recorded.
- [ ] `evals/tool-choice.json` still names only existing tools/widgets, expects the right
      widget, and marks only `readOnlyHint: true` tools as connector cases.
- [ ] `test/registration.worker.test.ts` passes for the exact 31-tool catalogue, nonempty
      titles, descriptions > 40 characters, all four boolean safety hints, no forbidden
      company/user/tenant arguments, exact widget resources/mapping, and no prompts.
- [ ] Schemas are tight: required fields, enums, length/number/date bounds, no wildcard
      objects, no company/user ID inputs, and date/range validation for filters.
- [ ] Descriptions are written for the model: lead with a clear "Use when…" purpose,
      distinguish overlapping tools, state side effects/cost/confirmation needs and what is
      returned, tell search tools to cite or abstain, and do not contradict the server
      instructions or encourage bypassing governance.
- [ ] Annotations match behavior and are not copied blindly: `readOnlyHint: true` only for
      side-effect-free tools (the connector allowlist and client UX depend on it);
      `destructiveHint: true` for destructive/irreversible actions as applicable;
      `idempotentHint` and `openWorldHint` accurate; scope/role/confirmation requirements
      reflected in description/metadata and enforced server-side.
- [ ] Widget mapping (`_meta.ui.resourceUri`), resource URIs, MIME type, widget payload, and
      fallback text are correct and covered by the manual pass; `task-status`/Tasks
      expectations remain accurate.
- [ ] No tool leaks secrets, internal file paths, connection strings, or cross-tenant data in
      results, errors, logs, or spans.
- [ ] `npm run test:worker` passes on candidate `C`, including the tool/widget contract tests.
      No automated browser verification exists; manual evidence covers real rendering.

## 8. Rule 5: `VERIFICATION.md` matches the candidate commit being released

`VERIFICATION.md` now contains a partial record for candidate `C`
(`6c0e55033f4f5c656ea2059ece1fea8e75a27dc3`), but it is not a completed verification; a
release review requires a completed record for candidate `C`. The documented `C`/`D`
convention is required (IMPORTANT I-3
resolution): `C` contains the candidate code/configuration/tests/CI, version files, and the
changelog entry without its own SHA; evidence/release-metadata commit `D` records `C`'s full
SHA and results in `VERIFICATION.md`, finalizes `CHANGELOG.md` with `C`'s SHA, and changes no
runtime code/tests/CI/config/dependency versions/secrets/migrations/deployment behavior.

- [ ] `VERIFICATION.md` exists and names the **exact full 40-character candidate commit SHA**
      `C` being released, version/tag, UTC timestamps, staging URL, and staging Worker version
      ID tested. It is committed in `D`; `D` identifies `C` as the verified candidate and does
      not put its own SHA in place of `C`.
- [ ] It records `PASS`/`FAIL`/`NOT RUN`/`BLOCKED`/`NOT AVAILABLE` and evidence (exact
      command, output summary, CI run link, version IDs, screenshots/artifacts) for every
      required check in **section 9**, including:
      - [ ] typecheck, offline Node tests, Worker tests, architecture guard;
      - [ ] deterministic eval snapshot baseline and deterministic retrieval eval against
        staging;
      - [ ] deterministic staging evaluation gate actually run and succeeded for `C`:
        `evals:dry -- --tools-file evals/tools.snapshot.json` (30/30 cases, 31/31 tools, 9/9
        connector read-only) and `eval:retrieval` against staging (10/10 on-topic top-3 with
        expected document and line; 2/2 off-topic abstain); CI `eval-staging` must remain
        mandatory and fail-closed (fails on missing `DEPLOY_DATABASE_URL` or either check
        failure), and `deploy-production` requires its success. The original paid Anthropic
        LLM eval CI gate is waived by owner decision 2026-12-21; optional LLM runs are
        supplementary only and not required for `C`;
      - [ ] database-dependent cross-tenant/RLS suite against staging;
      - [ ] original oracle comparison (course procedure, sole oracle-verification gate)
        recorded `PASS` for `C`: all 12 rows meet the match rule using the owner's 12
        unchanged oracle answers (rows 1–6 and 8–12 observed fresh on `C` in claude.ai on
        2026-12-25; row 7 owner-reported on `C` at staging in ChatGPT and claude.ai on
        2026-12-26, signed in as a second company (Company B): no data of Company A
        `qysVUeo2lfjpJNWacpsEDAf4XPXD064F` visible, including its 2026 sales orders; not
        independently observed);
      - [ ] automated browser verification recorded as `NOT AVAILABLE` (no automation exists);
      - [ ] manual cross-client / affected-surface pass with fresh evidence in claude.ai,
        Claude Desktop, and ChatGPT as required (tenant-safety rows are owner-reported in
        ChatGPT and claude.ai only; Claude Desktop and other rows remain unrun);
      - [ ] tool/widget/schema/description/annotation verification;
      - [ ] deploy-target check for the target environment under the owner-approved
        `workers.dev` HTTPS URL policy (former B-1 custom-domain requirement waived:
        distinct HTTPS `workers.dev` `publicUrl` per mode matching configured Worker name,
        no placeholders outside development) and the staging database URL prerequisite
        (`.dev.vars.staging` or `DEPLOY_DATABASE_URL`, M-1), plus separate confirmation that
        resources and secrets are distinct/fresh;
      - [ ] staging deployed with `deploy-staging` output `deployed == 'true'`, deterministic
        `eval-staging` actually run and succeeded, matching SHA, staging URL and Worker
        version ID (I-2);
      - [ ] for production: rollout plan (gradual, or all-at-once with the reason recorded),
        rollback target version ID (or the owner-accepted 2026-12-26 first-release
        no-rollback/fix-forward limitation), and completed practice rollback on staging.
- [ ] The verified candidate commit in `VERIFICATION.md` equals candidate `C` exactly.
      `git diff C..D` changes only `VERIFICATION.md`, the final `CHANGELOG.md` entry adding
      `C`'s SHA, and release evidence/metadata allowed by the approved plan. Any commit, fix,
      dependency update, migration, or config change after `C` requires rerunning the affected
      checks and updating `VERIFICATION.md` for the new candidate; a stale record is a blocking
      finding.
- [ ] Tags follow the convention: annotated `vX.Y.Z` points to `D`, and `step-18-done` points
      to the final learner submission commit containing the closure artifacts. Tags are Git
      refs pointing to commits, not committed files.
- [ ] Results are honest: failed, blocked, skipped, or unavailable checks are not marked
      `PASS`; a green workflow with skipped staging deploy/eval is not `PASS`; no fabricated
      logs/traces (record the observability permission caveat if logs or traces are
      unavailable).
- [ ] The reviewer spot-checks at least one recorded result against the live command/CI run
      for the same candidate commit `C`.

## 9. Required checks (gate matrix)

| Check | Command / source | Pass requirement |
| --- | --- | --- |
| Typecheck | `npm run typecheck` | Exit 0 for candidate `C` |
| Offline tests | `npm run test:offline` | Exit 0 for candidate `C` |
| Worker tests | `npm run test:worker` | Exit 0, including `test/registration.worker.test.ts` |
| Architecture guard | `bash scripts/check-architecture.sh` | Exit 0; all 9 checks pass |
| Eval cases vs snapshot | `npm run evals:dry -- --tools-file evals/tools.snapshot.json` | 30/30 cases, 31/31 tools, 9/9 connector read-only; snapshot diff reviewed if changed |
| Retrieval baseline | `npm run eval:retrieval` with staging `APP_DATABASE_URL` | 10/10 on-topic top-3 (document and line), 2/2 off-topic abstain; deterministic test embedder; **not** an oracle comparison |
| Cross-tenant / RLS suite | Staging database-dependent Node tests (section 5 and `docs/agentic-app-verification.md`) | Exit 0 against staging using connector roles; not run by offline CI verify job |
| Oracle comparison (course procedure, sole oracle-verification gate) | Follow `docs/agentic-app-verification.md` (course procedure); compare app-side tool results and widget/text outputs with the project owner's 12 unchanged oracle answers worked out in Neon SQL Editor (branch `step-18-staging`) under the match rule | `VERIFICATION.md` section 6 records **`PASS` for candidate `C`**: all 12 rows meet the match rule (money exact to the cent, counts and names exact, no other company's data). Rows 1–6 and 8–12 observed fresh on `C` in claude.ai on 2026-12-25; row 7 owner-reported on `C` at staging in ChatGPT and claude.ai on 2026-12-26, signed in as a second company (Company B): no data of Company A `qysVUeo2lfjpJNWacpsEDAf4XPXD064F` visible, including its 2026 sales orders (not independently observed). Remaining obligations (live staging `tools/list`/reviewer review, full manual pass, reviewer spot-check) remain required checks. |
| Manual browser/client verification | `evals/manual-test-plan.md`, recorded in `evals/manual-pass.md` and `VERIFICATION.md` | Fresh pass for affected surface/all required clients: claude.ai, Claude Desktop, ChatGPT; screenshots/evidence; no automated browser check exists |
| Automated browser check | None in repository | **`NOT AVAILABLE`**; do not claim browser automation |
| Tool/widget contract | `npm run test:worker` + build + manual widget checks | Catalogue/annotations/widget resources pass tests; real rendering/fallback/confirmations verified manually |
| Production/staging URL policy — `workers.dev` accepted (owner decision 2026-12-21; former B-1 custom-domain requirement waived) | `config/environments.ts`, `scripts/check-deploy-target.ts`, deployed route evidence | Production and staging each use a distinct HTTPS `workers.dev` `publicUrl` matching the configured Worker name; `domains: []` and `workersDev: true` are accepted; the deploy-target check passes for `C`; deployed `/mcp` is HTTPS reachable on the expected host; no custom domain is required. **PARTIAL for candidate `C`:** config has distinct hosts and no placeholders; staging deploy-target passed and staging deployed (CI run #10, Cloudflare deployment `6cf6a717-486e-48d1-ac9e-1463db12574f` serving version `94785654-12db-4135-87cd-55afc0ee6fdb` at 100% verified via API); production deploy-target passed locally (`VERIFICATION.md` row A10); production is not deployed, so deployed production `/mcp` reachability is `NOT RUN`. Owner decision is not a verification pass. |
| Deploy target — staging | `npm run check:deploy-target -- --mode staging` | Exit 0; real staging HTTPS `workers.dev` host config; distinct resource config; Hyperdrive host matches staging DB; `.dev.vars.staging` or `DEPLOY_DATABASE_URL` supplied (M-1); host output recorded without connection strings. |
| Deploy target - production | `npm run check:deploy-target -- --mode production` | Exit 0 before production; no `REPLACE_WITH_*`; real separate production resources; HTTPS `workers.dev` host distinct from staging under the accepted URL policy. For candidate `C`, local A10 passed (host-only in-memory value) and production resource provisioning is recorded in `VERIFICATION.md` section 2.1; production is not deployed. The shared production enterprise database (`ENTERPRISE_APP_DATABASE_URL` same branch as `DEPLOY_DATABASE_URL`) is **`WAIVED` by owner decision 2026-12-26** (limitation accepted, not verified separation). |
| Staging deploy / CI baseline (IMPORTANT I-2) | CI jobs `verify-step-18`, `deploy-staging`, `eval-staging` for exact SHA `C` | `verify-step-18` success; `deploy-staging` success with output `deployed == 'true'`; `eval-staging` actually ran and succeeded; staging URL and Worker version ID recorded; CI run SHA matches `C`. Green workflow alone is insufficient; skipped deploy/eval is `BLOCKED`/`NOT RUN`, never `PASS`. Automatic staging is not production approval (I-1). |
| Deterministic staging evaluation — mandatory, fail-closed (owner decision 2026-12-21; paid Anthropic LLM eval gate waived) | CI `eval-staging`; requires staging `DEPLOY_DATABASE_URL`; runs `npm run evals:dry -- --tools-file evals/tools.snapshot.json` and `npm run eval:retrieval` | `deploy-staging` succeeds with `deployed == 'true'`; `eval-staging` actually ran and succeeded for exact `C`; deterministic checks report 30/30 cases, 31/31 tools, 9/9 connector read-only and 10/10 on-topic top-3 (document + line) / 2/2 off-topic abstain; CI must fail closed when `DEPLOY_DATABASE_URL` is missing or either check fails, and `deploy-production` requires `eval-staging` success. Do not weaken this gate. Paid LLM evals (`ANTHROPIC_API_KEY`, `EVAL_MCP_TOKEN`, `STAGING_MCP_URL`) are waived and optional; if run, record supplementary output only. Not an oracle comparison; no widgets; never substitute for manual checks. |
| Practice rollback | Staging only, commands in `RELEASE_CHECKLIST.md` | **`PASS` (staging only, 2026-12-22):** Owner approved staging-only replacement-version recovery drill (Steps 1-4) using `b9a13168-0485-42cf-b9e5-a5a529e21a6d`. Steps 1-4 completed: override test passed (replacement served authenticated `/mcp` OAuth sign-in and one read-only `list_my_companies` call; normal request stayed on v4); promotion deployment `3fe70369-c429-4ad2-b959-84b164eaa926` showed replacement 100% and passed a fresh OAuth + read-tool check; restore deployment `93050b33-fb42-443d-95dc-2737f8f38bf7` returned v4 `773ae18b-865a-4604-aa77-5c841565883a` to 100% (replacement absent) and passed a fresh OAuth + read-tool check. Final state 2026-12-22T05:25:01Z UTC: HEAD `ea855c2`, tracked tree clean. Original normal rollback remains blocked by Cloudflare error 10220 after secret changes. Drill recorded in `RELEASE_CHECKLIST.md` section 6 and `VERIFICATION.md` section 8; never a production drill |
| `VERIFICATION.md` | File in repo | Complete for exact candidate `C`, fresh, honest; current status is PARTIAL for `C` — not a completed verification. `C`/`D` convention: `D` records `C`'s SHA and results, finalizes `CHANGELOG.md` with `C`'s SHA, changes only evidence/release metadata; `vX.Y.Z` points to `D` and `step-18-done` points to final submission commit |
| `REVIEW.md` + approved plan | File + plan reference | Owner-approved before production; no open blocking findings |

For manual client evidence, the full `evals/manual-test-plan.md` sign-off is stricter than
the bootcamp submission checklist: it asks for all 31 tools in claude.ai, Claude Desktop and
ChatGPT, all four widgets in claude.ai and Claude Desktop with a ChatGPT fallback, and all 10
confirmation tools in all three clients. The original bootcamp submission minimum is Claude
(claude.ai or Claude Desktop) plus ChatGPT with `claude.png` and `chatgpt.png`, plus the
project defence link and live `/mcp` URL in `NOTES.md`, the `step-18-done` tag, and the form
submission. The complete original checklist (IMPORTANT I-4) is preserved in the
[Bootcamp submission handoff](RELEASE_CHECKLIST.md#bootcamp-submission-handoff) with learner
actions separated from release-owner approval; those learner actions do not replace the full
manual plan, which remains required for a release unless the owner records a narrower approved
scope.

## 10. Review procedure and findings log

1. Confirm this `REVIEW.md` is owner-approved and record its version/date; obtain the approved
   release plan and record its path/URL/issue. If either is missing, the review is blocked.
2. Gather the previous release SHA, candidate commit `C`, evidence/release-metadata commit
   `D`, completed `VERIFICATION.md`, final `CHANGELOG.md` with `C`'s SHA, CI run for `C`,
   staging URL/version ID, tag targets (`vX.Y.Z -> D`, `step-18-done -> final submission
   commit`), and practice rollback record.
3. Review scope/diff against the approved plan (rule 1), including the `C..D` diff, version/
   changelog/tag convention, any departure, and whether the owner approved the revised plan
   beforehand.
4. Review tenant isolation, permissions, secrets, and manual evidence (rule 2).
5. Review architecture rules in `ARCHITECTURE.md` (rule 3).
6. Review tool schemas, descriptions, annotations, widget mapping, and snapshot diff (rule 4).
7. Audit `VERIFICATION.md` and required checks (rule 5); rerun any check whose evidence is
   missing, stale, blocked, unavailable, or doubtful, for the exact candidate `C`.
8. Record every finding below with severity **blocking / important / minor**; write the
   decision.
9. If fixing: stop if the fix departs from the approved plan and obtain explicit owner
   approval for a revised plan first. After each fix, rerun the affected checks (and any
   required check whose evidence changed), update `VERIFICATION.md`/release evidence for the
   new candidate commit, review the new commit, and re-evaluate the finding. A fix after `C`
   creates a new candidate requiring fresh verification.
10. Confirm practice rollback was completed on staging and recorded as `PASS` for the
    2026-12-21 owner-approved replacement-version recovery drill (`VERIFICATION.md` section 8):
    override test passed, replacement `b9a13168-0485-42cf-b9e5-a5a529e21a6d` promoted to 100%
    in deployment `3fe70369-c429-4ad2-b959-84b164eaa926` and v4
    `773ae18b-865a-4604-aa77-5c841565883a` restored to 100% in deployment
    `93050b33-fb42-443d-95dc-2737f8f38bf7`; final state verified 2026-12-22T05:25:01Z UTC with
    HEAD `ea855c2` and tracked tree clean. Original direct rollback remains blocked by
    Cloudflare error 10220. Only dry-run/review the production rollback command path, never
    execute a production drill.
11. Production is approved only with zero open blocking findings and no unresolved required
    gates, all required checks resolved and green for candidate `C`, proof that staging
    deployed (`deployed == 'true'`) and deterministic `eval-staging` actually succeeded for
    `C` (recorded `PASS`), the owner-approved `workers.dev` HTTPS URL policy verified through
    the deploy-target check (former B-1 custom-domain requirement waived by owner decision
    2026-12-21), the mandatory deterministic staging evaluation passing (former B-2 paid LLM
    eval requirement waived by owner decision), the original oracle comparison (course
    procedure, sole oracle-verification gate) recorded `PASS` for `C` (all 12 rows meet the
    match rule; row 7 owner-reported in ChatGPT and claude.ai), the
    shared production enterprise database accepted as `WAIVED` (owner decision 2026-12-26;
    not verified separation), the first-release no-rollback limitation accepted with
    fix-forward recovery (owner decision 2026-12-26), manual client evidence fresh,
    `VERIFICATION.md` matching `C` with `D` evidence/release-metadata only, `vX.Y.Z -> D` tag
    convention, and owner approval of this `REVIEW.md`, the release plan, and production
    recorded. Otherwise the decision is **blocked** with reasons.

### Findings

Record the owner decisions of 2026-12-21: enter **B-1** and **B-2** in the findings log with
status **accepted** (not fixed or verified), because the custom-domain requirement and the
paid LLM evaluation requirement are waived by owner decision. Record the original oracle
comparison following the course procedure and the 2026-12-26 owner decisions below:
**F-001** is closed for `C`; the original oracle comparison (course procedure, sole oracle
gate) is `PASS` for `C` (12/12 rows meet the match rule; row 7 owner-reported in ChatGPT
and claude.ai); the shared production enterprise database is `WAIVED` (not verified
separation); the first-release no-rollback limitation is accepted with fix-forward
recovery; and the tainted branch is retained quarantined. Record I-1 through I-4 at their
stated importance and M-1 as minor, and record the 2026-12-26 AI-assisted permissions,
tenant-isolation and secrets review findings `R-001` through `R-005` below (`Blocking`:
`R-001`, `R-005`; `Important`: `R-002`, `R-003`, `R-004`).

| ID | Severity (Blocking / Important / Minor) | Rule / section | Finding and evidence (file:line, command, log) | Status (open / fixed / verified / accepted) | Fix commit | Affected checks rerun + evidence updated |
| --- | --- | --- | --- | --- | --- | --- |
| F-001 | Blocking | Rule 2 (queue/background reliability) and Rule 5 / section 9 (required checks and production gate) | **Queue routing used the development queue name in every environment.** `src/index.ts` compared `batch.queue` with `EVENTS_QUEUE` (`"events-step-18"` from `src/events/messages.ts`) instead of the deployment's configured queue name. In staging, batches from `events-step-18-staging` failed that check and fell through to `handleOrderImportsQueue`, which logged `Discarding an order-import message with an invalid shape` (`operation: "order_import.invalid_message"`) and called `message.ack()`, dropping event messages; unknown queue names were also acknowledged by the order-imports consumer. Evidence: staging Workers Logs showed that message 5 times on 2026-12-23, 05:14–05:30 UTC; reproduced locally by temporarily restoring the old comparison (Worker routing test: 3 failed, including staging and production events routing and unknown-queue retry). | closed for `C` (owner decision 2026-12-26) | `7eb1f4e` (fix included in candidate `ebf316f`) | Verified on staging candidate `ebf316f`, version `2796e456-c6cb-41c2-b0da-530255cc0260` (deployed 2026-12-24T08:21:21Z). Staging order `7752d156-c3ae-4cfd-b6f9-86ce9d256749` (2026-12-24, $29.99; stored `source_ref` `PO_1001`, differing from the requested reference `PO-F001-CHECK-01`, confirmed by the owner as the intended check order) created at 2026-12-24T10:30:24.181Z; its `order.created` event is in `event_log` (seq 5) at 2026-12-24T10:30:26.480Z; the `events-step-18-staging` consumer invocation processed batch size 1 with outcome `ok` at 2026-12-24T10:30:33.247Z–10:30:33.784Z on version `2796e456-c6cb-41c2-b0da-530255cc0260` (request `b049ecfe56f86249a87fe5f03f7c2b81`, trace `25e969f66e76c08057641003fa1c9731`). Since deployment, Workers Logs show zero `order_import.invalid_message`, `events.consume.invalid_message`, `queue.unknown`, error or warning entries; backlog is 0 for `events-step-18-staging`, `events-step-18-staging-dlq`, `order-imports-step-18-staging`, and `order-imports-step-18-staging-dlq`. **Closed for candidate `C` by owner decision 2026-12-26:** (1) the `ebf316f` staging verification above; (2) queue-routing code verified unchanged from `ebf316f` to `C` (`git diff --exit-code ebf316f..6c0e550 -- src/index.ts src/queue-routing.ts src/events src/imports cloudflare.config.ts wrangler.jsonc test/queue-routing.test.ts test/queue-routing.worker.test.ts` exit 0; identical blob hashes for `src/index.ts`, `src/queue-routing.ts`, `src/events/messages.ts`; `git diff --stat ebf316f..6c0e550` touches only 9 non-queue-routing files, +218/−70); (3) `C` Worker tests pass (local 16 files/123 tests including queue-routing tests; CI run #10 Worker-tests step succeeded in metadata); (4) no fresh live staging queue-event check on `C` is required. This closes the finding only; it is not production approval. |

| `R-001` | Blocking | Rule 2 (permissions) and section 9 (required checks) | **Protocol faces do not enforce per-method scopes (scope-check gap).** The transport gate accepts a token with any one of `sales:read`, `sales:write`, or `admin:members` (`src/auth/guard.ts:26-32`); per-tool scope challenges are wired only to tools (`src/server.ts:132-192`); `installProtocolGuards` wraps `events/*`, `tasks/*`, `resources/*` and `skills/*` only with rate limits (`src/protocol-limit.ts:17-31, 55-67`), and `src/tasks/register.ts:158-310`, `src/events/register.ts:158-313`, `src/skills/register.ts:39-50` contain no scope check. `PROTOCOL_LIMITS` itself classifies `events/subscribe`, `events/unsubscribe`, `tasks/update`, `tasks/cancel` as write methods. A token granted only `sales:read` can therefore mutate that user's webhook subscriptions, cancel tasks visible to that user/admin, and deliver task input/approval; a token granted only `sales:write` can read events, resources and skills. Role, membership, ownership, per-user limits and tenant scoping are still checked in handlers (and the Workflow re-checks approver/starter authority), so no cross-tenant exposure was found; the gap is least-privilege scope enforcement. Rubric lists a scope-check bypass as Blocking. | fixed locally, tests pass (173 offline, 133 Worker); not yet verified on staging | `6c40dd8` | Fix and tests committed in `6c40dd8`; local tests pass (173 offline, 133 Worker); not yet verified on staging. |
| `R-002` | Important | Rule 2 (tenant isolation) | **Tenant router fails open to the shared database on control-plane error, unknown tier, or missing enterprise binding.** `lookupTenantRoute` catches every D1 error and returns `{tier:'shared', database_binding:'HYPERDRIVE'}` (`src/db/router.ts:60-76`); `normalizeTier` maps any value other than `dedicated` to `shared` (`47-49`); `normalizeBinding` defaults to `HYPERDRIVE` (`51-54`); and `fallbackForBinding` resolves `HYPERDRIVE_ENTERPRISE` as `ENTERPRISE_APP_DATABASE_URL ?? APP_DATABASE_URL` (`30-33`). If D1 is unavailable, a tier/binding row is unexpected, or the enterprise secret is missing, a dedicated-tier company is silently routed to the shared database instead of failing closed. RLS (`src/db/tenant.ts` `forTenant`) still scopes every query by `app.tenant_id`/`org_id`, so no cross-tenant read or write was found; the risk is wrong data placement/split writes and loss of the dedicated-tier isolation guarantee. | fixed locally, tests pass (173 offline, 133 Worker); not yet verified on staging | `6c40dd8` | Fix and tests committed in `6c40dd8`; local tests pass (173 offline, 133 Worker); not yet verified on staging. |
| `R-003` | Important | Rule 2 (permissions/confirmations) | **Two-call confirmation fallback returns the sealed token in tool output and accepts it as sole proof on retry.** `src/confirmation.ts:305-321` returns the token in both text and `structuredContent`; the retry path verifies the token and, on the fallback path, skips the form answer/typed word (`src/confirmation.ts:357-359, 404-426`). The token is HMAC-signed (`createRequestStateCodec`), bound to org, user, tool, argument digest and 300 s expiry (`src/confirmation.ts:43, 225-231, 376-402`), and a missing/short secret fails closed (`207-223`), so replay by another user/company/arguments/tool is refused; however a model or prompt injection in a client without elicitation can immediately retry with the returned token without a person typing the confirmation word. The two-call fallback is required by the bootcamp contract, so this residual risk needs explicit owner acceptance (and/or model-prompt hardening); `tasks/update` `confirm_report` similarly accepts a bare `confirmed` boolean (`src/tasks/register.ts:113-139`). | accepted by owner | — | Source review 2026-12-26; residual two-call fallback risk accepted by owner. |
| `R-004` | Important | Rule 2 (secrets/data handling; audit) | **Audit insert is best-effort and failures are swallowed.** `recordAudit` catches every insert error, logs only `audit.record` via `logDatabaseFailure`, and returns `false` (`src/audit.ts:120-135`); `auditToolCall` discards that return and schedules the promise with `waitUntil`/`void` (`src/audit.ts:156-163`). A Neon outage or missing audit migration therefore lets tool calls succeed with no `audit_log` row; the structured Workers Log `tool_call` remains the only trace of the call. No secret or argument is logged in the failure path (safe logger). | accepted by owner | — | Source review 2026-12-26; best-effort audit accepted by owner. |
| `R-005` | Blocking | Rule 4 (tool schemas/descriptions/widget mapping) and section 9 (required checks) | **Tool snapshot refreshed; live staging `tools/list` not checked.** `evals/tools.snapshot.json` has been refreshed in commit `6c40dd8` (31 tools; file SHA-256 `146a3fde4e073ec963bbea32ef249df785dcc1d398ebb6f3558c243f09f10c93`), correcting the prior local drift: `list_orders` and `compare_designs` descriptions use em dashes and `start_sales_report`/`get_report_status` include `_meta` with `ui://stockroom/task-status.html` (5 widget-mapped tools). The prior local candidate-`C` comparison against the old snapshot found 31 live / 31 snapshot tools, no missing/unexpected tools, and 4 differing definitions; deterministic `evals:dry` passed 30/30 cases, 31/31 tools, 9/9 read-only connector cases. Live staging `tools/list` has not been checked: an earlier read-only unauthenticated `POST /mcp` returned HTTP 401, no staging OAuth access token was found, and creating OAuth rows/tokens would mutate staging. | snapshot refreshed; live staging tools/list not checked | `6c40dd8` | Source/local comparison 2026-12-26; local candidate-`C` tools/list comparison only (not live staging). Snapshot refreshed in commit `6c40dd8` (`evals/tools.snapshot.json`, SHA-256 `146a3fde4e073ec963bbea32ef249df785dcc1d398ebb6f3558c243f09f10c93`); live staging `tools/list` not checked. Reviewer schema/description/annotation/widget review remains unrecorded. This is required gate 2 and is a Blocking finding; it prevents production approval until resolved or replaced by an explicit owner decision. |

### Tool snapshot and live staging `tools/list` status (2026-12-26)

- **Snapshot refreshed:** `evals/tools.snapshot.json` has been refreshed in commit
  `6c40dd8` (31 tools; file SHA-256
  `146a3fde4e073ec963bbea32ef249df785dcc1d398ebb6f3558c243f09f10c93`). The refresh
  corrects the earlier local drift: `list_orders` and `compare_designs` descriptions now
  use em dashes, and `start_sales_report` and `get_report_status` now carry `_meta` with
  `ui://stockroom/task-status.html`; widget-mapped tools are 5 (`get_sales_summary`,
  `list_orders`, `start_sales_report`, `get_report_status`, `show_order_form`). The
  snapshot refresh is included in commit `6c40dd8`.
- **Live staging `tools/list` not checked:** no live staging `tools/list` payload was
  obtained for candidate `C` version `94785654-12db-4135-87cd-55afc0ee6fdb`. An earlier
  read-only unauthenticated `POST /mcp` returned HTTP 401; no staging OAuth access token
  was present, and creating OAuth rows/tokens would mutate staging and was not done.
- **Recorded finding:** `R-005` (Blocking; snapshot refreshed; live staging `tools/list`
  not checked). The reviewer catalogue/schema/description/annotation/widget review remains
  unrecorded.

### Permissions, tenant-isolation and secrets review (2026-12-26, AI-assisted source review)

Scope: read-only source/config review of candidate `C` plus already-recorded local test and
CI evidence. It is **not** the reviewer's independent spot-check or sign-off and does not
approve the release. No secret values are recorded.

**What passed the source review (no finding):**

- **Tenant identity:** `orgId`, user, role and tier come only from verified token claims and
  per-request lookup (`src/tenant.ts:64-89`); `isSafeId`/`parseRole` fail closed; no
  company/user ID input exists in any tool schema (Worker contract test passed for `C`); no
  switch-company tool.
- **RLS transaction helper:** `forTenant` runs `BEGIN` / `set_config('app.tenant_id', $1,
  true)` / query / `COMMIT` (rollback on error) (`src/db/tenant.ts:24-62`); migrations enable
  and force RLS with `USING` and `WITH CHECK` on `current_setting('app.tenant_id', true)`,
  revoke owner/`PUBLIC` access, and use the `app_connector` role (`db/migrations/0006_rls.sql`
  and later RLS migrations).
- **Tool permissions:** all 31 tools receive explicit scope challenges in
  `src/server.ts:132-192` (read/write/admin); admin-only tools check `identity.role !==
  "admin"` in handlers (`describe-schema.ts`, `company-membership.ts`, `company-playbook.ts`,
  `company-settings.ts`, `link-company-sso.ts`, `audit-log.ts`, `add-policy-document.ts`,
  `embed-products.ts`, `approve-report.ts`); write tools call `enforceWriteLimit` after
  role/confirmation checks; read/AI limits are installed centrally by `installToolGuards`
  (`src/audit.ts:236-312`) and fail closed (`src/tools/write-limit.ts:33-59`).
- **Confirmation sealing:** HMAC `requestState` bound to `orgId\u0000userId` (`src/confirmation.ts:230`),
  tool + argument digest + expiry (`244-259, 376-402`), missing/short secret fails closed
  (`209-223`), cross-user/company/argument replay refused (see Important `R-003`, accepted by
  owner, for fallback-token residual risk).
- **Secrets hygiene:** `.dev.vars` and `.dev.vars.staging` are gitignored/untracked;
  `.dev.vars.example` has placeholders only; tracked secret-pattern grep found only
  placeholders/test fixtures; production secret bindings are value-less declarations in
  `cloudflare.config.ts`; no hard-coded account ID; `test/secret-hygiene.test.ts` and the
  architecture guard passed locally for `C`; logs/spans/audit call sites reviewed use
  identifiers only (no arguments, tool output, tokens, or connection strings); safe URL
  policy rejects non-https/credentials/private names/IP literals/non-443
  (`src/safe-fetch-url.ts:32-71`).
- **Tenant isolation evidence (owner-reported in ChatGPT and claude.ai):** on staging
  candidate `C`, signed in as a second company (Company B) in ChatGPT and claude.ai, no
  data of company `qysVUeo2lfjpJNWacpsEDAf4XPXD064F` was visible, including its 2026 sales
  orders (oracle row 7, owner-reported 2026-12-26; not independently observed). Only those
  two client rows are covered; Claude Desktop and other rows remain unrun. Shared-tier
  RLS/tenant scoping source review found no cross-tenant read/write path. The
  database-dependent A8 suite was not run for `C` (`NOT RUN`, not a Step 18 release gate;
  never recorded `PASS`).

**Review findings status (also in the findings log above):** Blocking `R-001` (protocol
faces lack per-method scope checks) and Important `R-002` (tenant router fails open to
shared) are fixed locally, tests pass (173 offline, 133 Worker); not yet verified on
staging. Important `R-003` (two-call confirmation fallback token is sole proof) and
Important `R-004` (audit insert best-effort/swallowed) are accepted by owner. Blocking
`R-005` has the snapshot refreshed; live staging `tools/list` not checked. Remaining
approval blockers include: staging verification of the local `R-001`/`R-002` fixes; live
staging `tools/list` check and complete reviewer catalogue/tool-widget review; fresh full
manual cross-client pass for `C`; reviewer spot-check/sign-off; fresh observability
evidence for `C`; approved release plan/`REVIEW.md`; and production deployment/post-deploy
verification. Minor `M-001` remains tracked.

### Earlier open items — commit `ebf316f85c7e5a3bcb323d55f8985eb7dbf3b496` (historical; superseded in part by candidate `C` status below)

Recorded from repository evidence on 2026-12-24. Commit `ebf316f` changes only
`widgets/src/lib/styles.css` ("Fix invisible chart and progress bars in widgets"). The
`ebf316f` manual records in `evals/manual-pass.md` and `evals/manual-test-plan.md` are
uncommitted working-tree changes. Each item below is a recommendation for the release owner
to decide; none approves the release or fills an owner sign-off field. These items record the
evidence gap as it stood for `ebf316f`; updated status for candidate
`C` (`6c0e55033f4f5c656ea2059ece1fea8e75a27dc3`) is in the next section.

- **Ticked ChatGPT and claude.ai boxes without case-specific `ebf316f` evidence.**
  The manual pass attributes the earlier tool results to candidate
  `7eb1f4ec9889c2f682c058e7adf4027ee070f8b0`; the `ebf316f` record adds only the claude.ai
  T23/T24 report-lifecycle observations and partial W02/W04 notes.
  - claude.ai: `T01–T22`, `T25–T31`, `W01`, `W03`, and the confirmations box.
  - ChatGPT: connect/setup, `T01–T31`, `W01`, `W03`, confirmations, and the member
    role-check box.
  - **Recommendation: blocking (owner to decide)** — `REVIEW.md` requires fresh manual
    evidence for the exact candidate and treats stale candidate evidence as blocking; the
    owner could explicitly accept the CSS-only delta for non-widget tools instead.

- **Claude Desktop manual pass not run.**
  All Claude Desktop boxes in `evals/manual-test-plan.md` are unticked,
  `evals/manual-pass.md` records no Claude Desktop results, and `VERIFICATION.md` leaves the
  Claude Desktop column `NOT RUN`.
  - **Recommendation: blocking (owner to decide)** — Claude Desktop is a required client for
    the full 31-tool and 4-widget manual pass, and missing required-client evidence is a
    blocking gate in `REVIEW.md`.

- **W02 `sales-chart` remains unticked for claude.ai and ChatGPT.**
  `evals/manual-pass.md` and `evals/manual-test-plan.md` record W02 as `PARTIAL` and list
  missing criteria. The claude.ai record still lists exact widget titles, per-row
  order/count detail, and the exact 2030 empty-state message as missing; the owner report
  supplied with this review says claude.ai now shows the titles `Revenue by month`,
  `Revenue by product`, and `Revenue by customer`, a bar, value, and order/quantity detail
  for every row with totals, and `No sales data matched those filters.` for 2030, but that
  report is not yet recorded in the manual files. The ChatGPT record still lacks
  confirmation of the text/table fallback and structured-result match.
  - **Recommendation: blocking (owner to decide)** — `sales-chart` is the widget affected by
    the `ebf316f` CSS fix, so its full cross-client criteria must be recorded and met before
    release.

- **W04 `task-status` remains unticked for claude.ai and ChatGPT.**
  `evals/manual-pass.md` and `evals/manual-test-plan.md` record claude.ai W04 as `PARTIAL`
  with report `df1d0f51-469e-41a9-8860-a2c5313ce8cf` first awaiting approval and then
  `Published`, but still list missing report-ID display in the widget, queued/working
  progress fields (steps, orders read, percent), awaiting-approval/input message content,
  published-summary best month, top products/customers and approved-by fields, failed or
  cancelled error state, and text-status correctness. ChatGPT W04 has no full-pass evidence.
  - **Recommendation: blocking (owner to decide)** — `task-status` is one of the widgets
    whose progress bar was changed by `ebf316f`, and its full pass criteria are not yet
    recorded.

- **Screenshots not captured for `ebf316f`.**
  The `ebf316f` entry in `evals/manual-pass.md` records `Screenshots | not captured`, and
  the candidate note in `evals/manual-test-plan.md` says screenshots were not captured.
  - **Recommendation: non-blocking (owner to decide)** — written owner-reported results are
    recorded, and the owner should decide whether those suffice or screenshots are required
    by the manual evidence gate.

- **`VERIFICATION.md` and release-review metadata do not cover `ebf316f`.**
  `VERIFICATION.md` remains the unfilled template with manual verification `NOT RUN`, and
  `REVIEW.md` section 2 has no candidate SHA, staging URL/Worker version ID, review inputs,
  or decision recorded; `REVIEW.md` is still marked DRAFT.
  - **Recommendation: blocking (owner to decide)** — required checks and verification
    evidence are missing for the exact candidate, and `REVIEW.md` treats a missing or stale
    `VERIFICATION.md` as blocking.

- **F-001 remains recorded as open and not verified on staging.**
  The findings log above still records F-001 as fixed locally, not committed, and not yet
  verified on staging; commit `7eb1f4e` contains the queue-routing change in history, but no
  updated staging verification is recorded for `ebf316f`.
  - **Recommendation: blocking (owner to decide)** — an open blocking finding keeps
    production prohibited until it is verified or resolved by the owner.

- **Approved release plan and production resources are still missing.**
  `REVIEW.md` section 1 records that no approved release plan is in the repository (only the
  DRAFT `RELEASE_PLAN.md`); `config/environments.ts` still has `REPLACE_WITH_PRODUCTION_*` placeholders; and the owner
  approval and release-plan sign-off fields remain blank.
  - **Recommendation: blocking (owner to decide)** — production cannot be approved without
    the approved plan, resolved production placeholders, and recorded owner approval.

### Open items — candidate `C` (`6c0e55033f4f5c656ea2059ece1fea8e75a27dc3`)

Recorded from repository and CI evidence on 2026-12-25. Candidate `C`
(`6c0e55033f4f5c656ea2059ece1fea8e75a27dc3`) adds the task-status widget registration and status
rendering fix on top of pre-`C` commit `999959bff78240f3843f5d7fbbdd28270aec2c31` (8 files,
+215/−67: `package.json`, `src/tools/get-report-status.ts`, `src/tools/start-sales-report.ts`,
`test/registration.worker.test.ts`, `test/report-tool-handlers.test.ts`, new
`test/task-status-widget.test.ts`, new `widgets/src/lib/task-status.ts`, and
`widgets/src/task-status.tsx`). Between `ebf316f85c7e5a3bcb323d55f8985eb7dbf3b496` and
`999959b`, only the three production resource IDs in `config/environments.ts` changed (D1, KV,
Hyperdrive). CI run #10
(https://github.com/mahnooransari78/learn-mcp/actions/runs/51746284404) at exact `C` succeeded
in GitHub Actions job/step metadata for `verify-step-18` (typecheck, offline tests, Worker tests,
architecture), `deploy-staging` (Cloudflare API independently verified deployment
`6cf6a717-486e-48d1-ac9e-1463db12574f` created `2026-12-25T07:21:05.831432Z` serving version
`94785654-12db-4135-87cd-55afc0ee6fdb`, version number 10, at 100%), and `eval-staging`
(deterministic snapshot validation and retrieval evaluation steps completed/success);
`deploy-production` job `159969818394` was skipped. The GitHub job-log endpoint returned HTTP
403 unauthenticated, so exact CI log lines and CI test counts were not read. Local read-only
reruns on 2026-12-25 passed: typecheck; 157 offline tests; 16 Worker files/123 tests;
architecture (9 checks); deterministic snapshot dry run (30 cases, 31 tools, 9 read-only
connector cases); and staging/production deploy-target checks. A fresh limited claude.ai
browser check on 2026-12-25 after deployment (read-only oracle prompts; separate owner-approved
staging report write disclosed in `VERIFICATION.md` section 4; owner decision 2026-12-26) is recorded in `VERIFICATION.md` section
4 with three sanitized screenshots (`6c0e550-claudeai-task-status-*.png`); it is not a full
manual pass. During that session staging report `4df2f14f-5df1-4ede-82a7-8cf69cb8cff2` was
created and published through the normal claude.ai approval flow; the release owner confirmed
on 2026-12-26 that the report was approved by the owner. It was not undone and is disclosed
in `VERIFICATION.md` section 4; it is a disclosed owner-approved staging data change, not a
code/config change or release approval. These are evidence facts for `C`, not
manual, reviewer, or owner approval. Each item below is a decision or action for the release
owner; none approves the release or fills an owner sign-off field.

- **Fresh full manual cross-client pass for `C` is still open; only a limited claude.ai
  browser check and owner-reported tenant-isolation row 7 are recorded.** `VERIFICATION.md`
  section 4 records all full T01-T31, Claude Desktop and ChatGPT rows as `NOT RUN` for `C`;
  the limited 2026-12-25 claude.ai check reran oracle rows 1-6 and 8-12 with read-only
  prompts, observed `task-status` widget rendering for published report `df1d0f51` and two
  states of `4df2f14f`, and saved three sanitized screenshots. The owner reported oracle
  row 7 on `C` at staging on 2026-12-26, signed in as a second company (Company B) in
  ChatGPT and claude.ai: no data of company `qysVUeo2lfjpJNWacpsEDAf4XPXD064F` was visible,
  including its 2026 sales orders (owner-reported; not independently observed by the
  assistant). Using the project owner's 12 unchanged oracle answers, all 12 rows meet the
  match rule, so the original oracle comparison (course procedure, sole oracle gate) is
  recorded `PASS` for `C` in `VERIFICATION.md` section 6. Apart from that owner-reported
  row 7 in ChatGPT and claude.ai, Claude Desktop and most tools and widget states remain
  unrun. The manual records in `evals/manual-pass.md` and
  `evals/manual-test-plan.md` remain labelled to earlier commits
  (`0cce94dd4eccf363efe53fba361cfcd880b4d4ab`, `7eb1f4ec9889c2f682c058e7adf4027ee070f8b0`,
  and `ebf316f85c7e5a3bcb323d55f8985eb7dbf3b496`) and are not `C` evidence; pre-`C` screenshots
  are labelled `999959b-claudeai-*.png` and are not `C` evidence. The `ebf316f` section above
  already records unticked/partial W02 and W04, ticked boxes without case-specific `ebf316f`
  evidence, and missing Claude Desktop runs; none of that is resolved by `C`. No owner decision
  narrows the required manual scope for `C`.
  - **Recommendation: blocking (owner to decide)** - run and record a fresh full pass for `C`
    (including Claude Desktop and ChatGPT) or obtain an explicit written owner decision on the
    exact narrower scope/evidence accepted; `REVIEW.md` treats missing required-client evidence
    as blocking.
- **Snapshot refreshed; live staging `tools/list` not checked; reviewer tool/widget review.**
  `evals/tools.snapshot.json` has been refreshed in commit `6c40dd8` (snapshot file SHA-256
  `146a3fde4e073ec963bbea32ef249df785dcc1d398ebb6f3558c243f09f10c93`), correcting the
  earlier local description/`_meta` drift. Live staging `tools/list` has not been checked:
  an earlier read-only unauthenticated `POST /mcp` returned HTTP 401 and no staging OAuth
  access token exists in the environment or local stores; creating OAuth rows or tokens
  would mutate staging, so no live staging `tools/list` payload was obtained for candidate
  `C` version `94785654-12db-4135-87cd-55afc0ee6fdb`. The automated Worker contract tests
  (`test/registration.worker.test.ts`) and deterministic snapshot dry run had passed for
  `C`; the live staging comparison and reviewer schema/description/annotation/widget review
  remain incomplete.
  - **Recommendation: blocking (owner to decide)** - obtain authorized live staging
    `tools/list` output read-only, complete reviewer catalogue/schema/description/annotation/
    widget review for `C`, and rerun `evals:dry` and Worker contracts as needed. Recorded as
    Blocking finding `R-005` (snapshot refreshed; live staging `tools/list` not checked).
- **Production is not deployed; first-release no-rollback limitation accepted (fix-forward),
  but the release plan is DRAFT and production deployment is `NOT RUN`.** `deploy-production`
  is manual `workflow_dispatch` only and was skipped in CI run #10. There is no previous
  production commit, Cloudflare version ID, or rollback target. The owner recorded on
  2026-12-26 that this first-release limitation is accepted, with recovery by fix-forward
  (or an owner-approved replacement version built under the current production bindings).
  This accepts the limitation only; the production rollout/rollback plan and release plan
  remain unapproved (DRAFT `RELEASE_PLAN.md`), and production deployment/post-deploy
  verification remain open.
  - **Recommendation: blocking (owner to decide)** - approve the release plan/rollout plan
    and later record separate production approval and deployment evidence before production.
- **Production enterprise database sharing accepted (`WAIVED`), not verified separation.**
  Both `DEPLOY_DATABASE_URL` and `ENTERPRISE_APP_DATABASE_URL` point to the same clean
  production branch `step-18-production` (`br-proud-wildflower-bdfzqh7c`) using
  `app_connector`; no separate production enterprise branch/database exists. The owner
  accepted this limitation on 2026-12-26 and it is recorded `WAIVED`, not `PASS` and not
  verified separation.
  - **Decision recorded:** shared production enterprise database `WAIVED` 2026-12-26.
- **Tainted branch retained (owner decision 2026-12-26).** `step-18-production-tainted`
  (`br-tiny-surf-bdw2mhsw`) remains in the Neon project, quarantined and not deleted; no
  production configuration points to it. The owner recorded that it is retained
  quarantined; no further decision is required for this release.
  - **Decision recorded:** tainted branch retained quarantined 2026-12-26.
- **Approved release plan and production approval are missing; `REVIEW.md` owner-approved for
  commit `6c40dd8`; DRAFT plan available.** `REVIEW.md` is approved by owner Mahnoor Ansari
  on 26-12-2026 (2026-12-26) for commit `6c40dd8a70c09d9ac3923a713bea1b494e607804`; that
  approval is for the review record only and the findings/gates recorded above remain.
  No written approved release plan or its contents were found; a DRAFT release plan is at
  `RELEASE_PLAN.md` (not approved); the release plan approval, reviewer sign-off, production
  approval fields, and approval checkboxes remain blank. The remaining gates and responsible
  actors are listed in `RELEASE_PLAN.md` and `VERIFICATION.md` section 9.
  - **Recommendation: blocking (owner to decide)** - approve the plan and complete
    reviewer/sign-off and production gates before production; the `REVIEW.md` approval does
    not approve the release plan or production.
- **F-001 closed for candidate `C` (owner decision 2026-12-26).** The findings log records
  F-001 fixed and verified on staging candidate `ebf316f` (version
  `2796e456-c6cb-41c2-b0da-530255cc0260`), queue-routing code unchanged from `ebf316f`
  through `C` (`git diff --exit-code ebf316f..6c0e550 -- src/index.ts src/queue-routing.ts
  src/events src/imports cloudflare.config.ts wrangler.jsonc test/queue-routing.test.ts
  test/queue-routing.worker.test.ts` exit 0; identical blob hashes for `src/index.ts`,
  `src/queue-routing.ts`, and `src/events/messages.ts`; `git diff --stat ebf316f..6c0e550`
  touches only 9 non-queue-routing files, +218/-70), and passing `C` Worker tests (local 16
  files/123 tests; CI run #10 Worker-tests step succeeded in metadata). The owner closed
  F-001 for `C` on the basis of that evidence; no fresh live staging queue-event test is
  required on `C` version `94785654-12db-4135-87cd-55afc0ee6fdb`. The closure does not
  approve production.
  - **Decision recorded:** F-001 closed for `C` 2026-12-26.
- **Review findings from the 2026-12-26 AI-assisted permissions, tenant-isolation and
  secrets review.** Status: **Blocking `R-001`** (protocol faces do not enforce per-method
  scopes) and **Important `R-002`** (tenant router fails open to shared on D1 error/unknown
  tier/missing enterprise binding) are fixed locally, tests pass (173 offline, 133 Worker);
  not yet verified on staging. **Important `R-003`** (two-call confirmation fallback token
  is sole proof) and **Important `R-004`** (audit insert best-effort/swallowed) are accepted
  by owner. **Blocking `R-005`** (tool snapshot and live staging `tools/list`) is snapshot
  refreshed; live staging `tools/list` not checked. The reviewer catalogue review remains
  unrecorded. The unverified `R-001`/`R-002` staging checks, the unchecked live staging
  `tools/list` for `R-005`, and the other required gates above prevent production approval.
  - **Recommendation: blocking (owner and reviewer to resolve)** - verify `R-001` and `R-002`
    on staging, complete the live staging `tools/list` check and reviewer review for
    `R-005`, and record remaining gates; do not fill approval fields until done.
- **Minor `M-001` - "Waiting for the tool result..." during a confirmation step.** On
  2026-12-25 the fresh claude.ai browser check on `C` (read-only prompt) showed this text together with the
  fallback explanation when asked to start a 2024 report without confirming; no report started
  from that prompt. Evidence: `6c0e550-claudeai-task-status-confirmation.png` and
  `VERIFICATION.md` section 4/9. Tracked as minor; does not block by itself.
  - **Recommendation: follow-up (owner to decide)** - review the confirmation-step waiting copy.

### Decision

- [ ] **Approved for production** - zero open blocking findings and no unresolved required
      gates; B-1 and B-2 are accepted/waived by the owner decisions recorded 2026-12-21;
      the original oracle comparison (course procedure, sole oracle gate) is recorded
      `PASS` for `C` (12/12 rows meet the match rule; row 7 owner-reported in ChatGPT and
      claude.ai); F-001 is closed for `C`, the shared production enterprise database is
      `WAIVED` (not verified separation), the first-release no-rollback limitation is
      accepted with fix-forward recovery, and the tainted branch is retained (owner
      decisions recorded 2026-12-26). Remaining required checks (staging verification of
      the local `R-001`/`R-002` fixes, live staging `tools/list` check after the snapshot
      refresh and reviewer catalogue review, full manual cross-client pass, reviewer
      spot-check, observability) are resolved with fresh evidence for candidate commit
      `<full SHA>`; `VERIFICATION.md` matches `C` under the `C`/`D` convention, `vX.Y.Z`
      points to `D`, and owner approval of this `REVIEW.md` (Mahnoor Ansari, 26-12-2026 /
      2026-12-26, for commit `6c40dd8a70c09d9ac3923a713bea1b494e607804`), the release
      plan, and production is recorded. `R-001` and `R-005` remain unresolved pending
      staging/live verification; Important `R-002` is fixed locally but not yet verified
      on staging; `R-003` and `R-004` are accepted by owner. The remaining gates prevent
      production approval; the release-plan and production approval fields remain blank.
- [ ] **Blocked** - reasons:

Owner approval of this `REVIEW.md`: Mahnoor Ansari - approved for commit `6c40dd8a70c09d9ac3923a713bea1b494e607804` (`6c40dd8`), 26-12-2026  Date (UTC): 2026-12-26
Owner approval of the release plan (path/URL/issue): ____________________  Date (UTC): __________
Owner decision on custom domain (former B-1): `workers.dev` HTTPS URLs accepted - recorded 2026-12-21
Owner decision on paid Anthropic LLM evals (former B-2): waived; deterministic staging evaluation remains mandatory and fail-closed - recorded 2026-12-21
Owner decision on original oracle comparison: follows the course procedure as the sole oracle-verification gate; recorded `PASS` for candidate `C` (12/12 rows meet the match rule; row 7 owner-reported in ChatGPT and claude.ai) - recorded 2026-12-26
Owner decision on F-001 (candidate `C`): closed for `C` on `ebf316f` staging verification plus unchanged queue-routing code and passing `C` Worker tests - recorded 2026-12-26
Owner decision on shared production enterprise database: `WAIVED` (accepted; not verified separation) - recorded 2026-12-26
Owner decision on first-release no-rollback limitation: accepted (fix-forward) - recorded 2026-12-26
Owner decision on tainted branch: retained quarantined - recorded 2026-12-26
Tenant isolation evidence (owner-reported in ChatGPT and claude.ai): oracle row 7 on staging `C` as a second company (Company B) saw no data of company `qysVUeo2lfjpJNWacpsEDAf4XPXD064F`, including its 2026 sales orders; A8 `NOT RUN` (not a release gate) - recorded 2026-12-26
Owner production approval for this release: ____________________  Date (UTC): __________
