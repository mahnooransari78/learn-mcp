# Changelog

All notable changes to the Stockroom sales assistant MCP server in `step-18-deploy-and-test/` are recorded here. The format follows Keep a Changelog, and versions follow the semantic-versioning rules in `RELEASE_CHECKLIST.md` section 1.

> **Approved version: `0.2.0` (release owner `Mahnoor Ansari`, 2026-12-22).** `package.json` and `src/server.ts` now carry `0.2.0` in candidate `C`. The date is not yet confirmed, so the heading stays `[Unreleased]`; candidate `D` sets the dated heading and adds candidate `C`'s full 40-character commit SHA below without changing runtime code, tests, CI, configuration, dependencies, migrations, secrets, or deployment behavior.

## [Unreleased] — proposed 0.2.0

First production-release candidate for the Step 18 deployment and testing milestone. This release adds separate environment configuration, CI deployment and deterministic evaluation gates, release and rollback procedures, and OAuth sign-in fixes while keeping the MCP tool, widget, event and stored-data contracts backward-compatible.

**Candidate commit:** pending; recorded in commit `D` as the full 40-character SHA of verified candidate `C`.

### Added

- Mode-based Cloudflare deployment configuration in `cloudflare.config.ts` and `config/environments.ts` for `development`, `staging`, and `production`.
- Separate environment resource names and bindings for each mode: Worker name and `workers.dev` URL; D1; KV namespace; Hyperdrive/Neon branch; Workflow `sales-report-step-18*`; order-import and event queues plus dead-letter queues (`order-imports-step-18*`, `events-step-18*`); and each Worker's own `UserState` Durable Object namespace.
- `deploy:development`, `deploy:staging`, and `deploy:production` scripts, with `check:deploy-target` guarding each mode before deployment.
- CI workflow gates: `verify-step-18` runs typecheck, offline tests, worker tests, and architecture checks; `deploy-staging` deploys staging; `eval-staging` runs the deterministic tool-snapshot and retrieval checks; `deploy-production` is manual `workflow_dispatch` only and depends on successful staging deployment and evaluation.
- Deterministic staging evaluation gate in CI: tool snapshot validation (`30/30` cases, `31/31` tools, `9/9` connector cases read-only) and retrieval baseline (`10/10` on-topic top-3 with document and line, `2/2` off-topic abstentions), failing closed when staging `DEPLOY_DATABASE_URL` is missing.
- Release documentation set: `RELEASE_CHECKLIST.md`, `REVIEW.md`, `VERIFICATION.md`, `evals/manual-test-plan.md`, and `RELEASE.md`.
- OAuth hardening worker test coverage in `test/oauth-hardening.worker.test.ts`.

### Changed

- Worker/server identity is now scoped to Step 18: Worker name `learn-mcp-step-18` (`wrangler.jsonc`, `package.json`), MCP server name `learn-mcp-step-18` (`src/server.ts`), and Step 18 home-page copy (`src/app.ts`, pinned by `test/auth-gate.test.ts`).
- New mode-based Cloudflare deployment configuration (`config/environments.ts`, `cloudflare.config.ts`; no Step 17 counterpart) sets `domains: []` and `workersDev: true` with `workers.dev` `publicUrl` values for `development`, `staging`, and `production`.
- Binding names stay the same in every environment (`DB`, `SETTINGS_CACHE`, `HYPERDRIVE`, `AI`, `USER_STATE`, `SALES_REPORT`, `ORDER_IMPORTS`, `EVENTS`, `BETTER_AUTH_URL`, `BETTER_AUTH_SECRET`, `MCP_CONFIRMATION_SECRET`, `ENTERPRISE_APP_DATABASE_URL`), while each mode points to its own resources in the new `config/environments.ts`; the three secrets are declared as value-less `bindings.secret()` entries in the new `cloudflare.config.ts`.
- Queue and workflow names use the Step 18 environment naming pattern (`wrangler.jsonc`, `config/environments.ts`, `cloudflare.config.ts`: `sales-report-step-18*`, `order-imports-step-18*`, `events-step-18*`; `src/events/messages.ts` and `src/imports/messages.ts` change only the queue-name constant/comment, and `src/imports/queue.ts` changes only a dead-letter-queue name comment). The event occurrence schema, import message schema, confirmation flow, widgets, skills, resources, and tool scopes have no Step 17-to-Step 18 code/schema diff: `src/events/catalog.ts`, `src/confirmation.ts`, `src/ui/`, `src/skills/`, and `widgets/` are identical, `src/events/messages.ts` and `src/imports/messages.ts` change only the queue-name constant/comment, and `src/auth/config.ts` changes only an error-message string (the scope constants are unchanged).
- Tool catalogue remains at 31 tools with identical tool names in the Step 17 and Step 18 snapshots. The `evals/tools.snapshot.json` diff changes only the Step 17-to-Step 18 label, the file BOM, and em-dash encoding artifacts in the `list_orders` and `compare_designs` description strings; all files under `src/tools/` are identical between the two steps, and no schema, annotation, widget-URI, or scope changes are present.
- **Database migrations:** no migration file differs between Step 17 and Step 18: the same 17 Neon SQL files in `db/migrations/` and the same 3 D1 SQL files in `migrations/` have identical names and hashes, so this release adds no migration and no destructive migration.
- `eval:retrieval` now loads `.dev.vars` only when present (`--env-file-if-exists`), while CI passes the staging environment secret `DEPLOY_DATABASE_URL` to the staging deploy-target and deterministic retrieval steps (`.github/workflows/ci.yml`).

### Fixed

- OAuth post-login continuation now reads company memberships from the Better Auth adapter instead of calling `me().api.listOrganizations({ headers })`, and the active-company check now compares membership `organizationId` values instead of `company.id` (`src/auth/auth.ts`).
- Sign-in error pages now explain expired connection links clearly when Better Auth returns `invalid_signature` (`src/pages.ts`).
- Deployment target checks now reject placeholder resource IDs for non-development modes, workers.dev/domain hostname mismatches, resources shared between modes, and `wrangler.jsonc` versus environment-config drift, and compare the Hyperdrive host with the expected mode database; the `deploy:*` scripts run `check:deploy-target -- --mode <mode>` before `cf deploy` (`scripts/check-deploy-target.ts`, `package.json`).
- Queue consumers now route using the deployment's configured queue names (`EVENTS_QUEUE_NAME` and `ORDER_IMPORTS_QUEUE_NAME`) instead of the hard-coded development `events-step-18` name, so staging and production event and order-import batches reach the correct consumer. Unknown queue names are logged (`queue.unknown`) and retried instead of being acknowledged by the order-imports consumer; queue consumer spans report the actual `batch.queue` (`src/queue-routing.ts`, `src/index.ts`, `cloudflare.config.ts`, `wrangler.jsonc`, `test/queue-routing.test.ts`, `test/queue-routing.worker.test.ts`). Local fix only; not yet verified on staging.

### Security

- Environment separation is enforced in configuration: development, staging, and production each have distinct D1, KV, Hyperdrive, queue, Workflow, Durable Object, and public Worker resources, with separate secrets per environment and no secret values committed.
- Deployment checks refuse placeholder resource IDs, and production deployment requires manual dispatch after successful staging deployment and deterministic evaluation.
- OAuth sign-in hardening and `invalid_signature` handling improve the safety of the connection flow.

### Known limitations and follow-ups

- Production is not yet ready: `config/environments.ts` still contains placeholder production D1, KV, and Hyperdrive IDs (`REPLACE_WITH_PRODUCTION_*`). Production Cloudflare/Neon resources and fresh production secrets have not been provisioned, and production has not been deployed.
- Fresh evidence for candidate `C` is still required for the release gates in `RELEASE_CHECKLIST.md`, `REVIEW.md`, and `VERIFICATION.md`: checks A1-A11 and A15, the database-dependent cross-tenant/RLS suite, the full 31-tool/4-widget manual pass in claude.ai, Claude Desktop, and ChatGPT, and reviewer/release-owner sign-off. Earlier manual runs were against an earlier staging version and did not include Claude Desktop.
- Owner decisions recorded 2026-12-21: accept `workers.dev` instead of a custom domain; waive paid Anthropic LLM evals while keeping the deterministic staging evaluation gate mandatory; and waive the original oracle comparison (procedure/baseline `NOT AVAILABLE`) in favor of the six-component alternative verification method in `docs/agentic-app-verification.md`. These waivers are not passed checks and do not replace the required evidence.
- Direct staging rollback to the original v3 version remains blocked by Cloudflare error `10220` after the post-v3 change to `ENTERPRISE_APP_DATABASE_URL`. The owner-approved staging replacement-version recovery drill passed; see `RELEASE.md`. Never use `--bypass-deployment-checks` or force options to work around this limitation.
- The staging-only recovery drill used a throwaway staging admin test account created through normal OAuth sign-up and a temporary OAuth client. It left normal auth/OAuth rows in staging D1 (verified read-only), expected best-effort tool-audit writes in staging Neon (not directly queried), and normal `UserState` read-limit state; no production data or schema/migrations were changed. See `RELEASE.md` and `VERIFICATION.md` section 8.
