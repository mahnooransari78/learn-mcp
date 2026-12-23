# Release review rules for step 18

**Status: DRAFT — awaiting release-owner approval.** Until the owner approves this file, it
is a proposal and must not be used to approve production. Every production release is
reviewed against the approved plan and the rules below before the owner approves production.
An automatic push-to-`main` staging deployment is a CI staging deployment for verification,
not a production release and not owner approval (`RELEASE_CHECKLIST.md`, IMPORTANT I-1).
Manual `workflow_dispatch` approval in CI is also not release-owner approval.

**Deploy gate:** production is prohibited while any **blocking** finding is open or any
**required check** is missing, failed, stale for the candidate commit, `BLOCKED`, `NOT
AVAILABLE` without an explicit owner decision, or not run. On 2026-12-21 the release owner
recorded three decisions (full record in
[`RELEASE_CHECKLIST.md`](RELEASE_CHECKLIST.md#release-owner-decisions-recorded-2026-12-21)):
accept Cloudflare `workers.dev` URLs instead of a custom domain (former **B-1**), waive paid
Anthropic LLM evals while keeping the deterministic staging evaluation mandatory and
fail-closed in CI (former **B-2**), and waive the unavailable original oracle comparison in
favor of the owner-approved alternative verification method. B-1, B-2, and the oracle
prerequisite are **accepted/waived by owner decision**, not fixed or verified, and the
owner-approved replacement gates must still pass for candidate `C`. **IMPORTANT I-2**
remains: staging evidence must prove `deployed == 'true'` and successful deterministic
`eval-staging` for the exact candidate; a green workflow alone is insufficient. Only the
release owner can approve a departure from the approved plan or accept an important finding
in writing.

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
  `step-18-deploy-and-test/VERIFICATION.md` (template only),
  `step-18-deploy-and-test/RELEASE_CHECKLIST.md`, and this draft.

**Still missing or unresolved at draft time (source gaps for any production review):**

- **ACCEPTED BY OWNER DECISION (2026-12-21) — B-1 custom-domain requirement waived;
  `workers.dev` URLs accepted:** the original Step 18 README custom-domain requirement is
  waived. Staging and production use distinct HTTPS `workers.dev` `publicUrl` values;
  `domains: []` and `workersDev: true` in `config/environments.ts` and the matching
  accepted `workers.dev` shape in `scripts/check-deploy-target.ts` are now aligned with
  owner policy. B-1 is not fixed or verified by this decision. The release gate still
  requires the deploy-target check and deployed HTTPS route to be verified for candidate
  `C`; production resource placeholders still block deployment.
- **ACCEPTED BY OWNER DECISION (2026-12-21) — B-2 paid Anthropic LLM evaluation
  requirement waived; deterministic staging evaluation remains mandatory:** the original
  Step 18 README requirement for the step 17 automated eval script against staging with
  `ANTHROPIC_API_KEY` as a CI secret is waived. `ANTHROPIC_API_KEY`, `EVAL_MCP_TOKEN`, and
  `STAGING_MCP_URL` are not required for release; optional LLM steps in CI are
  supplementary only. The deterministic staging evaluation in CI `eval-staging`
  (`npm run evals:dry -- --tools-file evals/tools.snapshot.json` and
  `npm run eval:retrieval` against staging) must remain mandatory and fail-closed: it fails
  when `DEPLOY_DATABASE_URL` is missing or either check fails, and `deploy-production`
  requires `eval-staging` success and `deploy-staging` output `deployed == 'true'`. Its
  actual run and pass for candidate `C` must still be verified and recorded.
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
  repository. Its path/URL/issue and contents must be supplied before scope compliance can be
  reviewed.
- **Owner approval of this `REVIEW.md`:** not recorded; this file remains a draft. The three
  decisions above are recorded owner decisions; they do not approve this draft or any
  production release.
- **Completed `VERIFICATION.md` for a candidate commit:** only the unfilled template exists.
  No candidate commit has a completed verification record.
- **Oracle comparison waived by owner decision (2026-12-21):** no original procedure,
  baseline, command, or pass criterion exists in this repository or its Git history, so the
  original oracle comparison is waived and must be recorded as `WAIVED`, never `PASS`. The
  replacement is the required **release-evidence triangulation** method in
  [`docs/agentic-app-verification.md`](../docs/agentic-app-verification.md#31-oracle-comparison--waived-by-owner-decision-alternative-verification-method)
  and [`VERIFICATION.md`](VERIFICATION.md) section 6. Its result is `NOT RUN` until evidence
  is recorded for a candidate. The retrieval eval and optional LLM evals are not oracle
  comparisons.
- **Automated browser check:** none exists. Real-client verification is manual only.
- **Fresh manual client evidence:** `evals/manual-pass.md` records earlier claude.ai and
  ChatGPT runs against an earlier server version and leaves Claude Desktop unrun; it is not
  fresh evidence for a new candidate. It also notes Workers Logs/traces returned 403
  permission errors and traces were not captured.
- **Production resources:** `config/environments.ts` still has `REPLACE_WITH_PRODUCTION_*`
  placeholders for D1, KV, and Hyperdrive.

These documents are derived from repository evidence; they are not owner-approved policy
unless the owner explicitly approves them. If the owner supplies a different original
`ARCHITECTURE.md`, verification procedure, oracle procedure, or approved plan, reconcile
and re-review before relying on this draft.

## 2. Review inputs and metadata

Record for every review:

| Field | Value |
| --- | --- |
| Release version / tag | `vX.Y.Z` |
| Verified candidate commit (`C`, full 40-char SHA) | `git rev-parse <candidate>` |
| Evidence/release-metadata commit (`D`, full 40-char SHA) | `<full SHA>` |
| Tag convention and targets | Annotated `vX.Y.Z` points to `D`; `step-18-done` points to final learner submission commit (`D` or later documentation/evidence-only closure commit). Tags are refs, not committed files. |
| Previous production commit / version ID | |
| Approved plan reference (path/URL/issue) | |
| `REVIEW.md` approval date/reference | |
| Staging URL and Worker version ID tested | |
| Production Worker / version ID | `learn-mcp-step-18-production` / `<id or not deployed>` |
| `VERIFICATION.md` status and last updated (UTC) | |
| Changelog entry / commit | `CHANGELOG.md` entry in `C` without `C`'s SHA; `D` adds `C`'s full SHA |
| Reviewer and date (UTC) | |
| Decision | approved / blocked |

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
    staging evaluation not running/succeeding, the owner-approved alternative verification
    method for the waived oracle comparison not passing, and I-2 (no proof that staging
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
      recoverable, non-leaking refusal.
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

The template `VERIFICATION.md` exists but is unfilled; a release review requires a completed
record for candidate `C`. The documented `C`/`D` convention is required (IMPORTANT I-3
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
      - [ ] original oracle comparison recorded as `WAIVED` by owner decision 2026-12-21
        (original procedure/baseline `NOT AVAILABLE`), and the owner-approved alternative
        verification method in
        [`docs/agentic-app-verification.md`](../docs/agentic-app-verification.md#31-oracle-comparison--waived-by-owner-decision-alternative-verification-method)
        passed for `C` (not recorded as an oracle `PASS`);
      - [ ] automated browser verification recorded as `NOT AVAILABLE` (no automation exists);
      - [ ] manual cross-client / affected-surface pass with fresh evidence in claude.ai,
        Claude Desktop, and ChatGPT as required (also required by the alternative
        verification method);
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
        rollback target version ID, and completed practice rollback on staging.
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
| Oracle comparison | No procedure/baseline exists in repository | **`WAIVED` by owner decision 2026-12-21** (original procedure/baseline `NOT AVAILABLE`; never mark original oracle `PASS`). Replacement gate: owner-approved alternative verification method must pass for `C`; `NOT RUN` until evidence is recorded. |
| Alternative verification method (owner decision 2026-12-21; replaces waived oracle) | `docs/agentic-app-verification.md` section 3.1; `VERIFICATION.md` section 6 | **`NOT RUN` until recorded for exact `C`.** Requires: offline/Worker/architecture checks pass; staging actually deployed with deterministic `eval-staging` success; tool/widget/schema/annotation review matches live staging `tools/list` and `evals/tools.snapshot.json` (snapshot diff reviewed if changed); staging cross-tenant/RLS suite passes with connector roles; fresh manual expected-vs-observed cross-client pass covers all 31 tools and 4 widgets in claude.ai, Claude Desktop, and ChatGPT (ChatGPT fallback for widgets) with zero unexplained discrepancies; reviewer spot-check of each evidence stream. Any missing/failed/stale/`BLOCKED`/unrun component blocks production. |
| Manual browser/client verification | `evals/manual-test-plan.md`, recorded in `evals/manual-pass.md` and `VERIFICATION.md` | Fresh pass for affected surface/all required clients: claude.ai, Claude Desktop, ChatGPT; screenshots/evidence; no automated browser check exists |
| Automated browser check | None in repository | **`NOT AVAILABLE`**; do not claim browser automation |
| Tool/widget contract | `npm run test:worker` + build + manual widget checks | Catalogue/annotations/widget resources pass tests; real rendering/fallback/confirmations verified manually |
| Production/staging URL policy — `workers.dev` accepted (owner decision 2026-12-21; former B-1 custom-domain requirement waived) | `config/environments.ts`, `scripts/check-deploy-target.ts`, deployed route evidence | Production and staging each use a distinct HTTPS `workers.dev` `publicUrl` matching the configured Worker name; `domains: []` and `workersDev: true` are accepted; the deploy-target check passes for `C`; deployed `/mcp` is HTTPS reachable on the expected host; no custom domain is required. **NOT RUN for candidate `C`:** production still has placeholders; record actual deploy-target results for `C`. Owner decision is not a verification pass. |
| Deploy target — staging | `npm run check:deploy-target -- --mode staging` | Exit 0; real staging HTTPS `workers.dev` host config; distinct resource config; Hyperdrive host matches staging DB; `.dev.vars.staging` or `DEPLOY_DATABASE_URL` supplied (M-1); host output recorded without connection strings. |
| Deploy target — production | `npm run check:deploy-target -- --mode production` | Exit 0 before production; no `REPLACE_WITH_*`; real separate production resources; HTTPS `workers.dev` host distinct from staging under the accepted URL policy. Currently blocked by placeholders until production resources are configured. |
| Staging deploy / CI baseline (IMPORTANT I-2) | CI jobs `verify-step-18`, `deploy-staging`, `eval-staging` for exact SHA `C` | `verify-step-18` success; `deploy-staging` success with output `deployed == 'true'`; `eval-staging` actually ran and succeeded; staging URL and Worker version ID recorded; CI run SHA matches `C`. Green workflow alone is insufficient; skipped deploy/eval is `BLOCKED`/`NOT RUN`, never `PASS`. Automatic staging is not production approval (I-1). |
| Deterministic staging evaluation — mandatory, fail-closed (owner decision 2026-12-21; paid Anthropic LLM eval gate waived) | CI `eval-staging`; requires staging `DEPLOY_DATABASE_URL`; runs `npm run evals:dry -- --tools-file evals/tools.snapshot.json` and `npm run eval:retrieval` | `deploy-staging` succeeds with `deployed == 'true'`; `eval-staging` actually ran and succeeded for exact `C`; deterministic checks report 30/30 cases, 31/31 tools, 9/9 connector read-only and 10/10 on-topic top-3 (document + line) / 2/2 off-topic abstain; CI must fail closed when `DEPLOY_DATABASE_URL` is missing or either check fails, and `deploy-production` requires `eval-staging` success. Do not weaken this gate. Paid LLM evals (`ANTHROPIC_API_KEY`, `EVAL_MCP_TOKEN`, `STAGING_MCP_URL`) are waived and optional; if run, record supplementary output only. Not an oracle comparison; no widgets; never substitute for manual checks. |
| Practice rollback | Staging only, commands in `RELEASE_CHECKLIST.md` | **`PASS` (staging only, 2026-12-22):** Owner approved staging-only replacement-version recovery drill (Steps 1-4) using `b9a13168-0485-42cf-b9e5-a5a529e21a6d`. Steps 1-4 completed: override test passed (replacement served authenticated `/mcp` OAuth sign-in and one read-only `list_my_companies` call; normal request stayed on v4); promotion deployment `3fe70369-c429-4ad2-b959-84b164eaa926` showed replacement 100% and passed a fresh OAuth + read-tool check; restore deployment `93050b33-fb42-443d-95dc-2737f8f38bf7` returned v4 `773ae18b-865a-4604-aa77-5c841565883a` to 100% (replacement absent) and passed a fresh OAuth + read-tool check. Final state 2026-12-22T05:25:01Z UTC: HEAD `ea855c2`, tracked tree clean. Original normal rollback remains blocked by Cloudflare error 10220 after secret changes. Drill recorded in `RELEASE_CHECKLIST.md` section 6 and `VERIFICATION.md` section 8; never a production drill |
| `VERIFICATION.md` | File in repo | Complete for exact candidate `C`, fresh, honest; `C`/`D` convention: `D` records `C`'s SHA and results, finalizes `CHANGELOG.md` with `C`'s SHA, changes only evidence/release metadata; `vX.Y.Z` points to `D` and `step-18-done` points to final submission commit |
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
    `C`, the owner-approved `workers.dev` HTTPS URL policy verified through the deploy-target
    check (former B-1 custom-domain requirement waived by owner decision 2026-12-21), the
    mandatory deterministic staging evaluation passing (former B-2 paid LLM eval requirement
    waived by owner decision), the owner-approved alternative verification method passing
    (original oracle comparison waived by owner decision, recorded as `WAIVED` not `PASS`),
    manual client evidence fresh, `VERIFICATION.md` matching `C` with `D`
    evidence/release-metadata only, `vX.Y.Z -> D` tag convention, and owner approval
    recorded. Otherwise the decision is **blocked** with reasons.

### Findings

Record the owner decisions of 2026-12-21: enter **B-1** and **B-2** in the findings log with
status **accepted** (not fixed or verified), because the custom-domain requirement and the
paid LLM evaluation requirement are waived by owner decision. Record the original oracle
comparison as **waived** (its source status remains `NOT AVAILABLE`), not `PASS`. The
replacement obligations remain required and must be verified for candidate `C`: HTTPS
`workers.dev` URL policy and deploy-target check, mandatory fail-closed deterministic
staging evaluation, and the alternative verification method. Record I-1 through I-4 at
their stated importance and M-1 as minor.

| ID | Severity (blocking / important / minor) | Rule / section | Finding and evidence (file:line, command, log) | Status (open / fixed / verified / accepted) | Fix commit | Affected checks rerun + evidence updated |
| --- | --- | --- | --- | --- | --- | --- |
| F-001 | blocking | Rule 2 (queue/background reliability) and Rule 5 / section 9 (required checks and production gate) | **Queue routing used the development queue name in every environment.** `src/index.ts` compared `batch.queue` with `EVENTS_QUEUE` (`"events-step-18"` from `src/events/messages.ts`) instead of the deployment's configured queue name. In staging, batches from `events-step-18-staging` failed that check and fell through to `handleOrderImportsQueue`, which logged `Discarding an order-import message with an invalid shape` (`operation: "order_import.invalid_message"`) and called `message.ack()`, dropping event messages; unknown queue names were also acknowledged by the order-imports consumer. Evidence: staging Workers Logs showed that message 5 times on 2026-12-23, 05:14–05:30 UTC; reproduced locally by temporarily restoring the old comparison (Worker routing test: 3 failed, including staging and production events routing and unknown-queue retry). | fixed (locally; not yet verified on staging) | Not committed (local working tree only) | Local only: `npm run typecheck` PASS; `npm run test:offline` PASS; `npm run test:worker` PASS; `bash scripts/check-architecture.sh` PASS. Worker routing test fails 3/7 with the old routing line and passes 7/7 with the fix. Staging redeploy, fresh CI evidence, and `VERIFICATION.md` update are pending; not yet verified on staging. |

### Decision

- [ ] **Approved for production** — zero open blocking findings and no unresolved required
      gates; B-1, B-2, and the original oracle comparison are accepted/waived by the owner
      decisions recorded 2026-12-21, and their replacement obligations (HTTPS `workers.dev`
      deploy-target check, mandatory fail-closed deterministic staging evaluation, and the
      owner-approved alternative verification method) are verified for candidate commit
      `<full SHA>`. `VERIFICATION.md` matches `C` under the `C`/`D` convention, `vX.Y.Z`
      points to `D`, and owner production approval is recorded.
- [ ] **Blocked** — reasons:

Owner approval of this `REVIEW.md`: ____________________  Date (UTC): __________
Owner approval of the release plan (path/URL/issue): ____________________  Date (UTC): __________
Owner decision on custom domain (former B-1): `workers.dev` HTTPS URLs accepted — recorded 2026-12-21
Owner decision on paid Anthropic LLM evals (former B-2): waived; deterministic staging evaluation remains mandatory and fail-closed — recorded 2026-12-21
Owner decision on original oracle comparison: waived; owner-approved alternative verification method required — recorded 2026-12-21
Owner production approval for this release: ____________________  Date (UTC): __________
