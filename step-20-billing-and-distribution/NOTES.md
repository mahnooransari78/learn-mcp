# Step 20 notes

Live `/mcp` URL: https://learn-mcp-step-20.learn-mcp-steps.workers.dev/mcp

## Progress — 2026-12-29

### Deployed verification — 2026-12-29
- Deployed `learn-mcp-step-20` to Cloudflare (development mode) with the standard listing profile (`LISTING_SURFACE=standard`). `npm run deploy:development` now uses `scripts/deploy-development.mjs` to upload only secrets declared as `bindings.secret()` from `.dev.vars`, so local-only variables do not shadow deployed bindings.
- Applied the Step 20 Neon migrations (including `0018_billing.sql`) and ran `npm run stripe:setup` for the test-mode Starter/Growth/Scale products and prices. Added the Stripe test-mode webhook endpoint for `https://learn-mcp-step-20.learn-mcp-steps.workers.dev/stripe/webhook` (`checkout.session.completed`, `checkout.session.async_payment_succeeded`).
- Created a development admin test account and seeded **Stockroom Test Co** (`npm run seed -- <orgId>`). Credentials are kept out of the repo.
- Verified the live server with an OAuth authorization-code + PKCE client and MCP JSON-RPC calls:
  - `tools/list` returned 34 tools; `get_my_plan` initially reported Starter, 0 of 2,000 calls used.
  - Drove usage to 2,000 / 2,000 with real billable `get_company_settings` calls. At the limit, `get_my_plan` reported 2,000 of 2,000 (100%, 0 remaining) and `get_company_settings` was refused with the monthly-limit message and `https://learn-mcp-step-20.learn-mcp-steps.workers.dev/billing/upgrade?plan=growth`.
  - Called `start_plan_checkout` for Growth in test mode; the user completed Stripe Checkout with test card details. Stripe event `evt_1UruamHBb68VJYbQFbPnCz2h` was delivered to `/stripe/webhook`; `company_plans` then showed `plan_id=growth`, `stripe_subscription_id` `sub_1UruakHBb68VJYbQ3rIP4GVj`, and `checkout_sessions` recorded completion.
  - After the webhook, `get_my_plan` reported Growth ($99/month, 10,000 calls), 2,000 of 10,000 used (20%), 8,000 remaining. One `get_company_settings` call succeeded, and `get_my_plan` then showed 2,001 of 10,000 used.
- Re-deployed after the quota-ordering fix (Worker version `9487400a-405c-4fcc-a78b-8ef9d55aee76`) and verified it live: `/` 200, `/billing/upgrade?plan=growth` 200, unauthenticated `/mcp` 401, OAuth discovery issuer `https://learn-mcp-step-20.learn-mcp-steps.workers.dev/api/auth`, `tools/list` 34 tools, and `get_my_plan` reachable.
- Live quota check after the redeploy: sent 140 `get_company_settings` read calls; 118 succeeded and 22 were refused by the 120/minute read limit; `get_my_plan` monthly usage moved from 2,001 to 2,119 (delta 118), proving the per-minute refusals spent no monthly quota. The test company is now Growth at 2,119 / 10,000 (21%, 7,881 remaining).
- Re-deployed the upgrade-page CSRF fix (Worker version `19a62765-4845-407d-aeee-3643bedd0110`) and verified live: GET `/billing/upgrade?plan=growth` returned 200 with a hidden `csrf_token` and `HttpOnly; SameSite=Lax` cookie; POST from external `Origin: https://claude.ai` without a token returned 403 Request refused; with a valid token while signed out returned 401 Sign in required; with a valid token and the signed-in admin session cookie returned 303 redirect to `checkout.stripe.com`.
- Fixed the real-browser upgrade button: the upgrade page CSP `form-action 'self'` also blocked the 303 redirect to Stripe Checkout, so Chrome aborted the form POST. The page CSP now allows `form-action 'self' https://checkout.stripe.com` with all other directives unchanged. Added a CSP regression test to `test/billing-upgrade.worker.test.ts`; typecheck passed and the Worker billing suites passed (2 files, 6 tests). Re-deployed to development Worker `learn-mcp-step-20` (version `4c92866a-e7e6-48b9-81dc-34ddae9ccf40`) and verified in real Chrome by clicking "Continue to Stripe Checkout": the browser navigated to `checkout.stripe.com` with a "Stripe Checkout" page and no CSP console errors.
- Done (2026-12-29): manually tested the deployed standard server as a custom connector in both Claude and ChatGPT (OAuth sign-in, tools and widgets), including limit reached, upgrade and `get_my_plan`; all passed. Screenshots were captured into `claude.png/` and `ChatGPT.png/`. A fresh Starter **Stockroom Limit Demo** company was created on development and seeded with 260 orders, with its monthly usage pre-seeded to 1,999 / 2,000 calls. Manual test on 2026-12-29: the demo company went from 1,999 to 2,000 / 2,000 (Starter, 0 remaining, limit reached); the Growth test company was left unchanged. Credentials are kept out of the repo.

### Done
- Monthly per-company usage counting in `UserState` Durable Object (`src/user-state/durable-object.ts`), named `org:<orgId>`, plus read-only `getMonthlyToolUsage` lookup.
- Plan and monthly usage gate in `src/billing/usage-gate.ts`, wired into `installToolGuards` in `src/audit.ts`; denied calls return plan, usage, reset time, and an upgrade link. `start_plan_checkout` and `get_my_plan` are exempt so upgrades and usage checks still work at the limit.
- Implemented `/billing/upgrade?plan=<plan>` in `src/app.ts`:
  - `GET` serves an HTML upgrade page with plan details and a form button (no checkout inside the chat).
  - `POST` checks a double-submit CSRF token from the GET page (hidden field plus `HttpOnly; SameSite=Lax` cookie) instead of matching `Origin` to `BETTER_AUTH_URL`, then verifies Better Auth session cookie, active company, current membership and owner/admin role; calls `startPlanCheckout` + `recordCheckoutSession` + Stripe gateway and redirects to Stripe Checkout. The page CSP allows `form-action 'self' https://checkout.stripe.com` so the redirect to Stripe Checkout works.
  - Added `getSession` to `AuthLike` in `src/auth/types.ts`.
- Added `get_my_plan` (`src/tools/get-my-plan.ts`) and the `plan-card` MCP Apps widget (`widgets/src/plan-card.tsx`, `widgets/src/lib/views/plan-card.tsx`, `widgets/plan-card.html`):
  - Read-only, does not spend a tool call, and never starts checkout.
  - Shows current plan, price, monthly usage/remaining calls, reset date, and an "Open upgrade page" button that opens the upgrade page with `app.openLink` outside the widget for the next plan.
- Added URL-mode elicitation to `start_plan_checkout` (`src/tools/plan-checkout.ts`, `src/confirmation.ts`):
  - Seals `requestState` with the step 16 HMAC codec bound to company, user, tool and plan.
  - URL-capable clients get `input_required` with an `elicitUrl` prompt opening Stripe Checkout; form-only and non-elicitation clients get the plain Checkout URL link fallback, never a payment form.
  - Retries verify the sealed state, never create a second Checkout session, and report `awaiting_webhook`; only Stripe's verified signed webhook changes the stored plan.
- Updated `start_sales_report` confirmation (form mode) with a usage note stating that a full-year report uses 1 tool call, the percentage of the monthly limit, and remaining calls after the report; also included in the fallback summary.
- Removed `cloudflare:workers` from `usage-gate.ts` (base URL passed from `server.ts`) so Node tests load cleanly.
- Fixed monthly-quota ordering so per-minute refusals spend no monthly quota: `installToolGuards` (`src/audit.ts`) runs the read/AI limit before the monthly gate and exposes that gate through `RequestContext.monthlyGate` (`src/context.ts`); write tools call it from `enforceWriteLimit` (`src/tools/write-limit.ts`) only after the write limit allows the call, preserving the role/confirmation order.
- Fixed the plan-card upgrade flow: the POST `/billing/upgrade` CSRF check no longer compares the browser `Origin` header to `BETTER_AUTH_URL` (which rejects pages opened from Claude or other external apps). GET now issues a random double-submit token in an HttpOnly `SameSite=Lax` cookie and hidden form field; POST requires the submitted token to match the cookie before checking the browser session, company membership, and owner/admin role.

### Distribution pack (`DISTRIBUTION.md`)
- Created `DISTRIBUTION.md` covering Claude's directory submission/review criteria, the `build-mcp-app` directory checklist, and OpenAI's plugin guidelines/submission guide.
- Includes the combined pre-submission checklist with current status, privacy policy and terms drafts (placeholders for entity/URLs), reviewer test-account plan, per-directory screenshot/asset specs, OpenAI 5 positive + 3 negative test-case drafts, listing copy and `plugin.json`/`mcp.json` drafts.
- Implemented the ChatGPT-listing mode (§5.1): a deployment-level `LISTING_SURFACE=chatgpt` profile that keeps per-company monthly usage limits but removes plan names/prices, upgrade promotion, checkout links and the `start_plan_checkout` tool; unit-tested and ready for a separate deployment.
- Identified remaining blockers: hosted privacy/terms/docs/support URLs, icons/logo, Claude UI widget checks and `app.openLink` verification, screenshots and demo video, final reviewer account + seeded limit demo, OpenAI package/verification/domain challenge, and deploying/verifying the ChatGPT-listing profile.

- Implemented the plan-card upgrade control with `app.openLink` (opens outside the widget) and a 44px minimum button height; declared the standard Worker origin `https://learn-mcp-step-20.learn-mcp-steps.workers.dev` as the Claude allowed link URI in `DISTRIBUTION.md`.
- Implemented `LISTING_SURFACE` (`standard` | `chatgpt`, default `standard`; unknown values fail closed to `chatgpt`): the ChatGPT listing profile hides plans, prices, upgrade links and checkout from server instructions, `get_my_plan` description/schema/text/widget, monthly-limit refusals and the sales-report confirmation, does not register `start_plan_checkout`, and returns 404 for `/billing/upgrade` while keeping every monthly usage limit and tenant check enforced.
- Added `test/listing-surface.test.ts` to the test scripts.

### Tests
- Added focused coverage in `test/billing.test.ts` and `test/confirmation.test.ts` for `get_my_plan` registration, URL-mode elicitation and fallback, sealed-state binding/tamper/plan-change/decline handling, no duplicate Checkout sessions on retry, URL capability detection, and usage notes in confirmations.
- Added a worker assertion that the report confirmation message includes the monthly usage note.
- Offline Worker tests bind `BILLING_TEST_PLAN: "starter"` in `vitest.config.ts` so the monthly gate can run without Neon; production leaves it unset and still fails closed on database errors.
- Verified after the final changes:
  - `npm run typecheck` — passed (widgets, skills, Worker types, server/tests/widgets TypeScript).
  - `test/billing.test.ts`, `test/confirmation.test.ts`, `test/tool-limit-guard.test.ts` — 39 passed.
  - `vitest run test/billing.worker.test.ts test/confirmation.worker.test.ts test/user-state.worker.test.ts` — 3 files, 20 tests passed.
  - Earlier `test/report-tool-handlers.test.ts` and related Node suites passed before the offline test-plan binding was added; behavior is unchanged for real database connections.

- `test/listing-surface.test.ts` covers `LISTING_SURFACE` resolution/fail-closed behaviour, ChatGPT instruction scrubbing, usage-only `get_my_plan` schema/output, limit refusals without plan/checkout details, and report confirmation usage notes.
- Verified after these changes: `npm run typecheck` - passed; `test/billing.test.ts test/listing-surface.test.ts test/confirmation.test.ts test/tool-limit-guard.test.ts test/widget-library.test.ts` - passed; `vitest run test/billing.worker.test.ts test/confirmation.worker.test.ts test/user-state.worker.test.ts` - passed.
- Added `test/monthly-rate-limit.worker.test.ts` and focused guard assertions for the quota-ordering fix: per-minute read/AI/write refusals leave the company monthly counter unchanged, while an allowed read still spends one monthly call. Updated `test/registration.worker.test.ts` for the 34-tool catalogue, `get_my_plan`, and the `plan-card` widget.
- Verified after the quota-ordering fix:
  - `npm run typecheck` - passed.
  - Node: `test/tool-limit-guard.test.ts test/user-state-rate-limit.test.ts test/billing.test.ts test/listing-surface.test.ts test/confirmation.test.ts test/audit-log.test.ts` - 70 passed.
  - Worker: `vitest run test/monthly-rate-limit.worker.test.ts test/write-limit.worker.test.ts test/user-state.worker.test.ts test/billing.worker.test.ts` - 4 files, 17 tests passed; `confirmation.worker` and `report-tools.worker` - 10 tests passed; `registration.worker` - 7 tests passed.
- Added `test/billing-upgrade.worker.test.ts` covering the hidden CSRF token/cookie, rejection of missing or mismatched tokens, acceptance from an external `Origin` for a valid token, and continued 401/403 enforcement for signed-out, member, and wrong-company sessions. Verified after the upgrade-page fix: `npm run typecheck` - passed; `test/billing-upgrade.worker.test.ts` and `test/billing.worker.test.ts` - 2 files, 5 tests passed; Node `test/billing.test.ts` and `test/listing-surface.test.ts` - 20 tests passed.

### Left
- Before actual directory submission, complete the blockers in `DISTRIBUTION.md` §6:
  - Host the final privacy policy, terms, docs and support pages; create icons/logo.
  - Verify widget layout/touch targets in Claude after deploy (plan-card upgrade now uses `app.openLink`; Worker origin declared as allowed link URI in `DISTRIBUTION.md`).
  - Deploy the ChatGPT-listing `LISTING_SURFACE=chatgpt` profile as its own HTTPS deployment and run the 5 positive + 3 negative review cases (code and unit tests implemented locally).
  - Capture Claude carousel screenshots (3–5 PNG ≥ 1000px, cropped to app response), the demo video for OpenAI, and provision the reviewer test account with seeded data/limit demo.
  - Build the OpenAI plugin ZIP (`plugin.json`, `mcp.json`, icons), add the domain-verification route, complete OpenAI identity verification, enter reviewer credentials in the dashboard, and test all 5 positive + 3 negative cases.
- Optional: add the remaining `/billing/upgrade` admin-redirect test and the at-limit `start_plan_checkout` exemption test; CSRF/CSP, missing/mismatched token, signed-out 401, member 403 and wrong-company 403 are covered in `test/billing-upgrade.worker.test.ts`.
- Commit, tag `step-20-done`, push to the fork, and submit the form once.

### Next step
1. Deploy and verify the separate `LISTING_SURFACE=chatgpt` deployment and complete the remaining submission assets in `DISTRIBUTION.md` §6 (legal/docs/support pages, icons, Claude carousel screenshots and OpenAI demo video, reviewer account with seeded data/limit demo, OpenAI plugin ZIP and domain challenge).
2. Commit, tag `step-20-done`, push to the fork and submit the bootcamp work.
