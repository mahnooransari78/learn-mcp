# CLIENT.md — Stockroom Inventory (Step 21)

**Document status: DRAFT — not yet completed with a client.**

No client interview, live demo or acceptance test has taken place yet. Every section marked `[TO COMPLETE]` must be filled in from a real conversation and real use of the app with a small business (or a classmate playing one). Do not invent quotes, feedback or test results. Acceptance tests stay `NOT RUN` (or `BLOCKED` when a prerequisite is missing) until the client has actually tried the app; mark `PASS` or `FAIL` only with the date, client, app version and observed evidence recorded below.

| Field | Value |
| --- | --- |
| Client / business | `[TO COMPLETE]` |
| Client contact and role | `[TO COMPLETE]` |
| Client type | `[TO COMPLETE: real small business / classmate role-play]` |
| Interviewer (FDE) and date | `[TO COMPLETE]` |
| App / candidate commit | `d1ecbfffd8ff43463c688d53030a00f72f0fb892` (candidate `C`, deployed by workflow run `53003683654`) |
| Staging URL | `https://learn-mcp-step-21-staging.learn-mcp-step21.workers.dev/mcp` (deployed by workflow run `53003683654`; client access not yet tested) |
| Production URL | `https://learn-mcp-step-21-production.learn-mcp-step21.workers.dev/mcp` (deployed 2026-12-31; returns HTTP 401 without OAuth sign-in; OAuth discovery returns HTTP 200) |
| Document last updated | 2026-12-31 (deployment facts only; client sections still `[TO COMPLETE]`) |

---

## 1. Discovery notes — 30-minute interview

### 1.1 Session record

| Field | Value |
| --- | --- |
| Date and time (with timezone) | `[TO COMPLETE]` |
| Attendees and roles | `[TO COMPLETE]` |
| Format (call / in person) | `[TO COMPLETE]` |
| Notes taken by | `[TO COMPLETE]` |
| Permission to use notes for the proposal | `[TO COMPLETE: yes/no]` |

### 1.2 Interview plan (30 minutes)

Use this agenda so the conversation stays inside 30 minutes:

1. **0:00–0:03 — Context.** What the business sells, how many locations/companies, how many people touch stock.
2. **0:03–0:10 — How stock is tracked today.** Walk through the actual spreadsheet or tool live if possible: who updates it, how often, what goes wrong, when the last physical count was.
3. **0:10–0:18 — Ordering and receiving.** How a reorder starts, who approves it, how suppliers are contacted, how deliveries are checked, how late deliveries are chased.
4. **0:18–0:25 — Data and volumes.** Number of SKUs, suppliers, purchase orders per month, CSV exports they already have, column names, sample files.
5. **0:25–0:30 — Success and constraints.** What would make this worth paying for, must-haves, dealbreakers, tools they already use (Claude/ChatGPT plans), timeline and budget.

### 1.3 Questions and answers

Record the client's answers in their words where possible. Write "not asked" or "no answer" rather than guessing.

**Business and people**

- What does the business sell, and to whom? `[TO COMPLETE]`
- How many companies, locations or teams track stock separately? `[TO COMPLETE]`
- Who tracks stock, who creates purchase orders, who approves them, who receives deliveries? `[TO COMPLETE]`
- How many staff would use this app, and what roles do they have? `[TO COMPLETE]`

**How stock is tracked today**

- What do you use today (spreadsheets, accounting software, nothing formal)? `[TO COMPLETE]`
- How many SKUs do you track, and how often does the stock figure change? `[TO COMPLETE]`
- Who updates it, and how do others know it is current? `[TO COMPLETE]`
- What went wrong most recently because stock information was wrong or late? `[TO COMPLETE]`
- When was your last physical stock count, and how was it done? `[TO COMPLETE]`

**Suppliers and purchasing**

- How many suppliers do you order from? Does each product have one main supplier? `[TO COMPLETE]`
- How do you get supplier price lists, and what format are they in? `[TO COMPLETE]`
- Walk me through the last purchase order from "we need more" to "delivery received". `[TO COMPLETE]`
- Does every order need approval? Is there a spend threshold? `[TO COMPLETE]`
- How long do deliveries usually take, and how do you chase a late order today? `[TO COMPLETE]`

**Data and imports**

- What can you export from your current spreadsheets or system, and what columns do they have? `[TO COMPLETE]`
- Can you share a sample supplier price list and a sample stock count (with private business data removed)? `[TO COMPLETE]`
- How often would you import price lists and stock counts? `[TO COMPLETE]`
- Would you need to load your whole product catalog at the start? Roughly how many products? `[TO COMPLETE]`

**Tools, access and constraints**

- Do staff already use Claude or ChatGPT? Which plans, and can they add custom connectors at work? `[TO COMPLETE]`
- Where should users sign in from, and do you require single sign-on or a custom domain? `[TO COMPLETE]`
- What data must never leave your systems or be seen by another company? `[TO COMPLETE]`
- Are there any rules about where data is stored or who can approve spending? `[TO COMPLETE]`

**Success and budget**

- If this worked well, what would be different a month from now? `[TO COMPLETE]`
- What would make you say it is not worth paying for? `[TO COMPLETE]`
- What is your budget range and preferred billing arrangement (monthly invoice, pilot first)? `[TO COMPLETE]`
- When would you want to start, and who signs off? `[TO COMPLETE]`

### 1.4 Assumptions from the Step 21 brief — confirm or correct

These are planning assumptions from the bootcamp brief, **not client answers**. Fill the last two columns during the interview.

| # | Assumption | Client answer | Confirmed / corrected |
| --- | --- | --- | --- |
| A1 | Two tenant companies; about 5 staff per company | `[TO COMPLETE]` | `[TO COMPLETE]` |
| A2 | About 500 SKUs per company | `[TO COMPLETE]` | `[TO COMPLETE]` |
| A3 | About 50 purchase orders per month | `[TO COMPLETE]` | `[TO COMPLETE]` |
| A4 | Staff create and submit purchase orders; a manager approves every order (no spend threshold); staff receive deliveries | `[TO COMPLETE]` | `[TO COMPLETE]` |
| A5 | Each product has one primary supplier | `[TO COMPLETE]` | `[TO COMPLETE]` |
| A6 | Stock is tracked in spreadsheets today; CSV imports are needed for supplier price lists and stock counts | `[TO COMPLETE]` | `[TO COMPLETE]` |
| A7 | Delivery takes 3–14 days; reminders and a visible "waiting for delivery" state are needed | `[TO COMPLETE]` | `[TO COMPLETE]` |
| A8 | No document questions, no multi-message PO drafting, no low-stock alerts or month-end reports for now | `[TO COMPLETE]` | `[TO COMPLETE]` |
| A9 | Amounts are in USD; CSV columns are `sku,unit_cost` and `sku,counted_quantity` | `[TO COMPLETE]` | `[TO COMPLETE]` |
| A10 | Bespoke build for one client, invoiced monthly; no SSO, dedicated database, self-serve billing or directory listing | `[TO COMPLETE]` | `[TO COMPLETE]` |
| A11 | "Sent" is recorded as a PO status/timeline entry; no supplier EDI/email integration is needed yet | `[TO COMPLETE]` | `[TO COMPLETE]` |
| A12 | Existing Claude/ChatGPT accounts are available to the staff who will use the app | `[TO COMPLETE]` | `[TO COMPLETE]` |

### 1.5 Current-state summary

`[TO COMPLETE in 3–5 sentences after the interview: how they track stock today, who does what, where it breaks, and what they want instead.]`

### 1.6 Requirements captured

| # | Need (in the client's words) | Must-have or nice-to-have | In scope for this proposal? | Notes |
| --- | --- | --- | --- | --- |
| R1 | `[TO COMPLETE]` | `[TO COMPLETE]` | `[TO COMPLETE]` | `[TO COMPLETE]` |
| R2 | `[TO COMPLETE]` | `[TO COMPLETE]` | `[TO COMPLETE]` | `[TO COMPLETE]` |
| R3 | `[TO COMPLETE]` | `[TO COMPLETE]` | `[TO COMPLETE]` | `[TO COMPLETE]` |
| R4 | `[TO COMPLETE]` | `[TO COMPLETE]` | `[TO COMPLETE]` | `[TO COMPLETE]` |
| R5 | `[TO COMPLETE]` | `[TO COMPLETE]` | `[TO COMPLETE]` | `[TO COMPLETE]` |

### 1.7 Open questions and follow-ups

| Question / follow-up | Owner | Due | Status |
| --- | --- | --- | --- |
| `[TO COMPLETE]` | `[TO COMPLETE]` | `[TO COMPLETE]` | `[TO COMPLETE]` |

---

## 2. One-page proposal

**Prepared for:** `[TO COMPLETE: client name]` · **Prepared by:** `[TO COMPLETE]` · **Date:** `[TO COMPLETE]` · **Valid until:** `[TO COMPLETE: date]`

### The problem

`[TO COMPLETE: two or three sentences from section 1.5 — what tracking stock in spreadsheets costs the client today.]`

### What we propose

**Stockroom Inventory** connects to the client's Claude and ChatGPT accounts as a remote MCP server. Staff ask about stock, reorder suggestions and purchase orders in plain language; the right screen opens in the conversation. The server enforces company isolation, roles and confirmations on every call. It is built on Cloudflare Workers (App and background work), Better Auth on D1 (sign-in and companies), and Neon Postgres with row-level security (business data).

### In scope

| Area | What is delivered |
| --- | --- |
| Sign-in and companies | Email/password accounts, company (tenant) choice at connection, OAuth consent, per-company roles: **staff** and **manager** |
| Inventory tools | 29 MCP tools covering stock levels, product and supplier lookup, reorder suggestions, purchase orders (create, submit, approve, receive, cancel), stock adjustments, company settings, company members, audit log, and CSV import status and resume |
| Screens chosen from intent | Four React MCP Apps widgets: `stock-table`, `reorder-form`, `purchase-order-card`, `kpi-dashboard`, each with a text/structured fallback for clients that do not render widgets |
| Purchase-order approval (Workflows extra) | Durable approval wait, "sent" status, delivery wait with reminders on the PO timeline every 2 days up to 14 days, overdue marker; role checks at each consequential step |
| Spreadsheet imports (Queues extra) | Asynchronous CSV imports for supplier price lists (`sku,unit_cost`) and stock counts (`sku,counted_quantity`), per-row failure reporting and a dead-letter queue |
| Safety and audit | Confirmation before destructive or spending actions (5-minute sealed confirmation, plus two-call fallback), append-only stock movements and audit log, role checks on every tool |
| Data isolation | Every business table carries `org_id` with forced Postgres row-level security; the Worker connects with a least-privilege role; cross-tenant tests |
| Operations | Separate staging and production environments, CI checks and deploy workflow, structured logs and traces, manual 25-prompt evaluation in Claude and ChatGPT |
| Handover | Operator runbook, setup guide, architecture diagram, demo script and this acceptance-test record |

### Out of scope

- Single sign-on (SSO), a dedicated database/enterprise tier, or compliance certifications (SOC 2, HIPAA).
- Self-serve billing, subscription plans, Stripe checkout and directory listing. This is a bespoke build invoiced monthly.
- Email, SMS or push notifications of any kind, including low-stock alerts, approval alerts and delivery reminders. The `low_stock_email` setting is stored only; PO reminders appear on the timeline/card.
- Sending purchase orders or chasing suppliers by email/EDI. "Sent" is an app status and timeline entry.
- Bulk product/supplier catalog import (catalog is created through the manager tools or loaded by the operator). CSV imports cover price lists and stock counts only.
- Search by meaning over documents (pgvector), shared skills over MCP, MCP Tasks, MCP Events, Durable Objects, or KV caching.
- Self-service password reset email, email verification, self-service invitation acceptance page, or a company rename/switch UI. Onboarding and company setup are operator-assisted.
- A custom domain unless separately quoted (it can be added later). The app runs on `workers.dev` at first.
- MCP clients other than Claude and ChatGPT unless their callback URIs are added to the allowlist.
- Mobile apps, a standalone web dashboard outside Claude/ChatGPT, custom supplier integrations, data migration from another system beyond agreed CSV formats.
- An uptime SLA or 24/7 support; support is business-hours email with the response times in the agreement.
- The client's Claude/ChatGPT subscriptions or API usage, which the client pays directly.

### Assumptions and client responsibilities

- The client provides a named manager who can approve purchases and sign off on acceptance tests.
- The client confirms the number of companies, staff, SKUs and purchase orders per month from the interview; a material change may change the price or timeline.
- The client provides sample CSV files and a product/supplier list in the agreed format, and keeps its own backups of source data.
- The client provides Claude/ChatGPT accounts with custom MCP connectors allowed for the test users.
- The client reviews staging within the agreed window and reports issues through one named contact.

### Timeline (proposed, from signed agreement)

| Milestone | Target | What the client gets |
| --- | --- | --- |
| Kickoff and access | Week 1 | Confirmed scope, accounts and sample data |
| Staging deployment and data loaded | Week 1–2 | Staging `/mcp` URL with the client's demo company and users |
| Demo and acceptance tests | Week 2 | Live demo and five acceptance tests tried by the client |
| Fixes and sign-off | Week 3 | Failed tests re-run and signed off |
| Production deploy and training | Week 4 | Production `/mcp` URL, handover session, runbook |

### Acceptance and go-live

Go-live happens after staging passes the automated checks and the client's five acceptance tests are marked `PASS` in section 5, with any failures fixed and re-tested. The production deploy follows the staging gate.

### Commercial summary

| Item | Price |
| --- | --- |
| One-time setup and onboarding | **$2,500** |
| Monthly subscription | **$499 per month**, invoiced monthly |

The monthly price includes one bespoke client deployment with up to two tenant companies, up to 10 staff accounts in total, about 1,000 SKUs and about 100 purchase orders per month; business-hours email support; dependency/security updates; and a monthly review of logs and backups. Costs behind the price are in section 3.

---

## 3. Price and the costs behind it

**Proposed price: $499 per month plus a one-time $2,500 setup and onboarding fee.** The price is a proposal: confirm volumes from the interview and revisit after the first live pilot.

### What the client pays for

- One bespoke deployment, configured for the client's company (no self-serve plans or billing system).
- Hosting and infrastructure for staging and production.
- Setup: Cloudflare and Neon resources, auth company/users, data loading, connector onboarding, acceptance testing and training.
- Ongoing: security and dependency updates, monitoring review, business-hours email support, and the monthly invoice.

**Not included:** the client's Claude/ChatGPT subscriptions or API usage (paid by the client); custom domain registration at cost if requested; custom integrations; features listed as out of scope (SSO, dedicated database, supplier EDI/email, notifications, bulk catalog import).

### Monthly infrastructure cost basis

List prices checked on 2026-12-30; verify current prices before quoting or renewing. These are Cloudflare and Neon list prices, not the client's model subscription costs.

| Item | List price / included allowance | Use at pilot scale | Estimated monthly cost |
| --- | --- | --- | --- |
| Cloudflare Workers Paid | $5/month minimum per account; includes 10 million requests, 30 million CPU-ms, D1 allowances, unlimited Hyperdrive queries | One Worker per environment; pilot traffic is a small fraction of included usage | **$5** |
| Cloudflare Workflows | 500,000 steps/month and 1 GB-month storage included on Paid; extra steps $0.80 per 100,000 (billing applies since 10 August 2026) | About 50 POs/month × 8–12 steps each, well under 1,000 steps/month | Included |
| Cloudflare Queues | 1,000,000 operations/month included on Paid; extra $0.40 per million | A few CSV imports per month, a few thousand operations | Included |
| Cloudflare D1 (auth) | 25 billion rows read and 50 million rows written/month included; 5 GB storage included | Sign-in and company membership data only | Included |
| Cloudflare Hyperdrive | Included in Workers Paid; unlimited database queries | All Neon queries go through Hyperdrive | Included |
| Workers Logs & Traces | 50 GB ingestion and 10 GB-month storage included/month on Paid; extra ingestion $0.25/GB, storage $0.10/GB-month | Small structured logs and traces at pilot volume | Included |
| Neon Postgres | Free: $0 (100 CU-hours/project/month, 1 GB storage/project, 20 GB account total, scale-to-zero after 5 minutes, 6-hour restore history). Launch: pay-as-you-go — $0.106/CU-hour, $0.35/GB-month storage; Neon's own examples estimate about $16/month for a low-load app and about $26/month for a small SaaS with production and staging branches | Production branch plus staging branch on Launch; minimal pilot can start on Free | **$16–$26** (Launch) or **$0** (Free) |
| Custom domain (optional) | Registrar fee, typically about $10–$15/year | Not configured; `workers.dev` is free | ~$1/month equivalent if requested |
| Client's Claude/ChatGPT plan or API | Paid by the client directly to Anthropic/OpenAI | Depends on the client's existing plans | Not in our costs |

**Planning estimate:** about **$25–$35 per month** for production infrastructure on Neon Launch (Workers Paid $5 + Neon $16–$26 + small buffer), or about **$5 per month** for a minimal pilot on Neon Free. At $499/month that is roughly a **93–95% gross margin** before support time.

### Why $499/month

- **Value to the client:** for a small distributor with about five staff, 500 SKUs and 50 purchase orders a month, the app replaces spreadsheet reconciliation and manual PO chasing. Saving a manager two to four hours a week is worth roughly $260–$520/month at a $30/hour loaded cost, before counting fewer stockouts and less over-ordering.
- **Bespoke service, not self-serve software:** the fee covers hosting, monitoring, updates, a staging-to-production pipeline and a support relationship. The one-time $2,500 setup fee covers one to two days of setup, data loading, connector setup, acceptance testing and training.
- **Simple to buy:** one monthly invoice matches the chosen commercial model and avoids building Stripe billing or usage metering. If the client adds companies, seats or volume, quote an add-on rather than switching to self-serve billing.

---

## 4. Live demo — notes and feedback

**Status: NOT RUN.** Staging and production are deployed from candidate `d1ecbfffd8ff43463c688d53030a00f72f0fb892` via workflow run `53003683654`, but no live demo with a client has been held yet (see `NOTES.md` and `VERIFICATION.md`). Nothing in this section may be filled from imagination; record only what happens in the live session.

### 4.1 Pre-demo checklist

- [x] Staging deployed from candidate commit `d1ecbfffd8ff43463c688d53030a00f72f0fb892` and `check:deploy-target -- --mode staging` passed (workflow run `53003683654`).
- [ ] Demo tenant seeded with sample suppliers, products, stock and a pending-approval purchase order; no real client private data in the demo tenant.
- [ ] Worker account and manager account created in the demo tenant; both can connect to the staging `/mcp` URL.
- [ ] Clients ready on screen: `[TO COMPLETE: claude.ai / Claude Desktop / ChatGPT]`.
- [ ] Three-minute demo script (`NOTES.md`) open; timer ready.
- [ ] Feedback capture sheet (this section) ready; permission to record noted.

### 4.2 Session record

| Field | Value |
| --- | --- |
| Date and time (with timezone) | `[TO COMPLETE]` |
| Attendees and roles | `[TO COMPLETE]` |
| Candidate commit and staging URL | `[TO COMPLETE]` |
| Clients used and versions | `[TO COMPLETE]` |
| Duration | `[TO COMPLETE]` |
| Recording link (if any) | `[TO COMPLETE]` |

### 4.3 What was shown — observed behavior

Record only what was observed on screen. If a step was skipped or failed, say so.

| Step in the demo (see NOTES.md script) | Expected | What actually happened | Client app / version | Pass or issue |
| --- | --- | --- | --- | --- |
| Worker asks "What's low on stock?" | `stock-table` widget, accurate rows | `[TO COMPLETE]` | `[TO COMPLETE]` | `[TO COMPLETE]` |
| Worker opens reorder form and creates PO | `reorder-form`; confirmation `CREATE`; draft created | `[TO COMPLETE]` | `[TO COMPLETE]` | `[TO COMPLETE]` |
| Manager opens PO and approves | `purchase-order-card`; confirmation `APPROVE`; status `sent` with timeline | `[TO COMPLETE]` | `[TO COMPLETE]` | `[TO COMPLETE]` |
| Manager records partial delivery | Confirmation `RECEIVE`; status `partially_received` | `[TO COMPLETE]` | `[TO COMPLETE]` | `[TO COMPLETE]` |
| Manager asks for inventory overview | `kpi-dashboard` widget | `[TO COMPLETE]` | `[TO COMPLETE]` | `[TO COMPLETE]` |
| Manager imports a supplier price list CSV | Confirmation `IMPORT`; progress via `get_import_status`; failed rows shown | `[TO COMPLETE]` | `[TO COMPLETE]` | `[TO COMPLETE]` |
| Worker attempts manager-only action | Refused by role check | `[TO COMPLETE]` | `[TO COMPLETE]` | `[TO COMPLETE]` |
| Widget/elicitation fallback (if seen) | Text/structured answer or two-call confirmation works | `[TO COMPLETE]` | `[TO COMPLETE]` | `[TO COMPLETE]` |

### 4.4 Client feedback

Record the client's words (with quotes where possible), and note whether each point is a question, a concern, a bug or a request.

| # | Feedback (client's words / observed reaction) | Type (liked / confused / missing / concern / request) | In scope? | Action and owner |
| --- | --- | --- | --- | --- |
| F1 | `[TO COMPLETE]` | `[TO COMPLETE]` | `[TO COMPLETE]` | `[TO COMPLETE]` |
| F2 | `[TO COMPLETE]` | `[TO COMPLETE]` | `[TO COMPLETE]` | `[TO COMPLETE]` |
| F3 | `[TO COMPLETE]` | `[TO COMPLETE]` | `[TO COMPLETE]` | `[TO COMPLETE]` |
| F4 | `[TO COMPLETE]` | `[TO COMPLETE]` | `[TO COMPLETE]` | `[TO COMPLETE]` |
| F5 | `[TO COMPLETE]` | `[TO COMPLETE]` | `[TO COMPLETE]` | `[TO COMPLETE]` |

### 4.5 Questions the client asked and answers given

| Question | Answer given | Follow-up needed? |
| --- | --- | --- |
| `[TO COMPLETE]` | `[TO COMPLETE]` | `[TO COMPLETE]` |

### 4.6 Demo outcome and next step

`[TO COMPLETE: overall reaction, agreed changes (if any), and the agreed next step with date.]`

---

## 5. Acceptance tests — in the client's words

**Status: all five tests are `NOT RUN` (the client has not tried the app).** Staging and production are deployed from candidate `d1ecbfffd8ff43463c688d53030a00f72f0fb892`, but no client has attempted these tests yet, so none is marked passed or failed.

**How to complete this section:**

1. In the interview or demo, turn each outcome below into words the client actually uses. Replace the draft wording with the client's wording and mark it as theirs (for example, a short quote).
2. Once staging is deployed and the client has access, have the **client** (not the developer) run each test in their own Claude/ChatGPT session, with the agreed test company data.
3. Record the exact date, candidate commit, client app/version and what was observed. Mark:
   - **PASS** — the client tried it and every pass criterion was observed; attach screenshot or note reference.
   - **FAIL** — the client tried it and at least one criterion was not met; record what happened, fix it, then retest and update status.
   - **NOT RUN** — the client has not tried it yet.
   - **BLOCKED** — cannot be run yet; state the missing prerequisite.
4. A developer's local test or assistant-run check is **not** a client acceptance result. Never mark a test PASS without the client's observed attempt.

### Test 1 — Know what needs reordering without opening a spreadsheet

- **Client's wording (draft to confirm):** "When I ask what's low on stock, I want to see the current stock table for my company, and get a quick overview of inventory health, without hunting through a spreadsheet."
- **Role:** stockroom worker (manager also for the overview)
- **What the client does:** asks "What's low on stock?" then "How is inventory doing?"
- **Pass criteria (observable):** `stock-table` opens with the correct low-stock rows for the client's company (SKUs, on-hand, reorder point, status) matching the source stock data; `kpi-dashboard` opens with inventory value, low-stock count, pending approvals, open POs and overdue deliveries; no products from any other company appear.
- **Evidence required:** screenshot(s) or session note, date, client app/version, candidate commit.
- **Status:** `NOT RUN` (client has not tried it)
- **Result / evidence:** `[TO COMPLETE after the client tries it]`

### Test 2 — Turn a reorder suggestion into a purchase order safely

- **Client's wording (draft to confirm):** "I want to turn a reorder suggestion into a purchase order, and it should make me confirm the order before anything is created — then be able to send it to my manager for approval."
- **Role:** stockroom worker
- **What the client does:** asks "What should we reorder?", edits a quantity in the reorder form, creates the PO and types the confirmation word, then submits it for approval.
- **Pass criteria (observable):** `reorder-form` opens with suggested quantities grouped by supplier and an estimated total; nothing is ordered before confirmation; a wrong or cancelled confirmation creates no PO; after confirming, a draft PO exists with the right supplier, lines and total; submitting moves it to `pending_approval` and starts the approval workflow; the manager's session can see it.
- **Evidence required:** PO number/id, timeline entry, confirmation prompt and outcome, date, client app/version.
- **Status:** `NOT RUN` (client has not tried it)
- **Result / evidence:** `[TO COMPLETE after the client tries it]`

### Test 3 — Purchase orders wait for a manager, then track delivery

- **Client's wording (draft to confirm):** "Every order should wait for a manager to approve it, show who approved it and when, let staff record a partial or full delivery, and keep a visible history of the order and any delivery reminders."
- **Role:** manager (approve), stockroom worker (receive)
- **What the client does:** manager opens the pending PO, tries approving with the confirmation word `APPROVE`, then the worker records a partial delivery (`RECEIVE`) and later the remaining delivery.
- **Pass criteria (observable):** without confirmation the PO is not approved; after confirmation the approver and time are shown, status is `sent`, and the `purchase-order-card` timeline shows submission and approval; a partial receipt sets `partially_received` with correct received quantities; a full receipt sets `received` and records receipt movements; reminders appear on the timeline as the workflow adds them (the 2-day reminder cadence means this may be checked on a later visit or seeded overdue order, and note exactly what was observed).
- **Evidence required:** PO card screenshots at each stage, timeline entries, date, client app/version.
- **Status:** `NOT RUN` (client has not tried it)
- **Result / evidence:** `[TO COMPLETE after the client tries it]`

### Test 4 — Import supplier price lists and stock counts without retyping

- **Client's wording (draft to confirm):** "I want to upload a supplier price list or stock count spreadsheet and see it imported in the background, with any bad rows clearly listed instead of silently skipped."
- **Role:** manager (price list import), stockroom worker or manager (stock count import)
- **What the client does:** starts a `supplier_price_list` CSV import (for example two valid rows and one unknown SKU) and confirms with `IMPORT`, then checks `get_import_status`; tries a `stock_count` CSV import and checks updated stock.
- **Pass criteria (observable):** the confirmation screen states the kind, file name, row count and what will change before queuing; the import runs asynchronously and progress/processed/failed counts update; valid rows update `products.unit_cost` or create count movements; the unknown SKU appears as a failed row with a clear reason; no other company's data changes.
- **Evidence required:** import id(s), status output, failed-row message, before/after values, date, client app/version.
- **Status:** `NOT RUN` (client has not tried it)
- **Result / evidence:** `[TO COMPLETE after the client tries it]`

### Test 5 — Roles, confirmations and company isolation are enforced

- **Client's wording (draft to confirm):** "Workers must not be able to approve orders or change stock, risky actions must ask for confirmation first, and one company's data must never show up in another company's account."
- **Role:** stockroom worker and manager, plus a second company account for the isolation check
- **What the client does:** as the worker, asks to approve a pending PO and to adjust stock; tries a destructive action and declines or types the wrong confirmation word; signs in to a second company and asks for stock and purchase orders.
- **Pass criteria (observable):** manager-only tools are refused for the worker with a clear error and nothing changes; declining/wrong confirmation leaves data unchanged; a confirmation issued for one company/user cannot be replayed by another; the second company sees only its own stock, suppliers and POs (no Brightline/other-company data); the manager can read the audit log.
- **Evidence required:** refusal messages, before/after check, second-company results, date, client app/version.
- **Status:** `NOT RUN` (client has not tried it)
- **Result / evidence:** `[TO COMPLETE after the client tries it]`

### 5.1 Acceptance summary

| Test | Client's wording confirmed? | Status (`PASS` / `FAIL` / `NOT RUN` / `BLOCKED`) | Date tried | Evidence reference |
| --- | --- | --- | --- | --- |
| 1 — Stock visibility | No — draft | NOT RUN (client has not tried it) | — | — |
| 2 — Reorder to purchase order | No — draft | NOT RUN (client has not tried it) | — | — |
| 3 — Approval and delivery | No — draft | NOT RUN (client has not tried it) | — | — |
| 4 — CSV imports | No — draft | NOT RUN (client has not tried it) | — | — |
| 5 — Roles, confirmations and isolation | No — draft | NOT RUN (client has not tried it) | — | — |

**Client sign-off (after all five pass):**

| Field | Value |
| --- | --- |
| Client representative name and role | `[TO COMPLETE]` |
| Signature / written approval reference | `[TO COMPLETE]` |
| Date | `[TO COMPLETE]` |

---

## 6. Completion checklist (for the owner)

- [ ] 30-minute interview held; section 1 filled with the client's answers, not assumptions.
- [ ] Assumptions A1–A12 marked confirmed or corrected.
- [ ] One-page proposal sent (section 2); scope and out-of-scope agreed.
- [ ] Price agreed (section 3), or changes recorded after the interview.
- [x] Candidate commit `C` (`d1ecbfffd8ff43463c688d53030a00f72f0fb892`) created; staging and production deployed by workflow run `53003683654` (remaining release evidence: see `NOTES.md` and `VERIFICATION.md`).
- [ ] Live demo held; section 4 filled with observed behavior and the client's feedback.
- [ ] Five acceptance tests rewritten in the client's own words.
- [ ] Client tried all five tests; each marked PASS or FAIL with date, version and evidence.
- [ ] Any FAIL has a fix and a recorded retest.
- [ ] Section 5.1 summary and sign-off completed; `NOTES.md` updated with the outcome.
