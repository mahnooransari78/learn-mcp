# Manual test plan: every tool and widget in claude.ai, Claude Desktop and ChatGPT

This checklist covers all **31 tools** in `evals/tools.snapshot.json` and all **4 widgets** in `widgets/widgets.json` across the three target clients. Run it against **staging**, never production.

It complements:

- `evals/tool-choice.json` — the 30 canonical prompt cases (29 tools; `compare_designs` and `embed_products` are added in this plan).
- `evals/manual-pass.md` — the place to record results and evidence.

**How to mark:** `[x]` = pass; leave `[ ]` if not run; record failures in the [failure log](#failure-log). Tick a client box only when the client's result, role check, confirmation, and widget/fallback all match.

**Candidate note:** Checkboxes below record candidate `7eb1f4ec9889c2f682c058e7adf4027ee070f8b0`, except where the candidate `ebf316f85c7e5a3bcb323d55f8985eb7dbf3b496` note below records newer evidence. claude.ai tool boxes are ticked for T01–T31, with T24 and T29 ticked after the retest (both run with member and admin accounts and passed; T24 member refusal was admin-only/permission, and T29 member refusal did not repeat the client secret; the real-provider success path for T29 was not exercised). Earlier `PARTIAL` notes are kept as history in `evals/manual-pass.md`. The claude.ai confirmations box is ticked; no other boxes were changed, so the claude.ai member role-check box remains unticked. claude.ai widget boxes W01 and W03 are ticked for candidate `7eb1f4e`; W02 is ticked for claude.ai on the candidate `ebf316f` evidence in the note below; W04 remains unticked pending evidence against the full pass criteria. The claude.ai connect/setup box remains unticked. ChatGPT boxes are ticked for T01–T31, W01 and W03, connect/setup, confirmations and the member role-check; W02 and W04 remain unticked pending the same full pass evidence. All Claude Desktop boxes remain unticked because no Claude Desktop results were recorded for this candidate.

**Candidate `ebf316f85c7e5a3bcb323d55f8985eb7dbf3b496` note:** Additional staging evidence for commit `ebf316f` (short for `ebf316f85c7e5a3bcb323d55f8985eb7dbf3b496`, the `.chart-bar` fix), reported by the project owner; screenshots not captured. On claude.ai and ChatGPT, W02 `sales-chart` is reported with: month chart 2026 — Nov 999.99, Dec 11,799.65, total 12,799.64; product chart 2026 — Laptop 10,999.89, Microwave 599.96, Tablet 499.99, Blender 419.93, Pen Set 219.89, Mouse 59.98, rows sum to 12,799.64; customer chart 2026 — Carol Davis 10,319.84 (3), Bob Smith 1,099.95 (3), Eve Martinez 999.99 (1), Alice Johnson 379.86 (4), total 12,799.64, 11 orders; 2030 product chart — empty, no invented values. On claude.ai, the titles are "Revenue by month", "Revenue by product" and "Revenue by customer"; every row had a bar, a value and order or quantity detail, with a total; the 2030 chart showed "No sales data matched those filters." Code checks confirm no external network requests and chronological month ordering; all claude.ai W02 criteria are covered, so claude.ai W02 is ticked. ChatGPT W02 remains unticked; see W02 for the missing fallback evidence. On claude.ai, T23/T24 and W04 record report `df1d0f51-469e-41a9-8860-a2c5313ce8cf`: first awaiting approval, approved by the admin after sending the exact report ID, now Published (year 2024, 260 orders, revenue 76,471.70, 21 products, 5 customers, no errors). W04 remains unticked; see W04 for the missing criteria.

**Client expectation for widgets**

| Widget | URI | Opened by | claude.ai | Claude Desktop | ChatGPT |
| --- | --- | --- | --- | --- | --- |
| `orders-table` | `ui://stockroom/orders-table.html` | `list_orders` | Renders and is interactive (`Load more`) | Renders and is interactive (`Load more`) | MCP Apps widget is not expected; verify readable structured/text fallback |
| `sales-chart` | `ui://stockroom/sales-chart.html` | `get_sales_summary` | Renders bar chart | Renders bar chart | Not expected; verify readable fallback with totals |
| `order-form` | `ui://stockroom/order-form.html` | `show_order_form` | Renders fillable form; submit calls `create_order` | Renders fillable form; submit calls `create_order` | Not expected; verify fallback lists choices and date; use `create_order` in chat to save |
| `task-status` | `ui://stockroom/task-status.html` | `get_report_status`; `start_sales_report` when Tasks is supported | Renders if client supports result-level Tasks/MCP Apps; otherwise verify text status | Same | Not expected; verify text fallback with status/progress/summary |

## 1. Setup checklist

Use a **dedicated staging company** if possible. Writes here create real rows in staging and some tools spend Workers AI or Workflow budget. There are no delete tools for orders or policy documents, so cleanup is much easier with a throwaway staging company.

- [ ] Staging Worker is deployed and `<STAGING_MCP_URL>` loads (its `/mcp` OAuth sign-in works).
- [ ] You have an **admin account** (owner/admin) in the test company.
- [ ] You have a **member account** in the same test company for 403 checks.
- [ ] Verify staging has at least one customer, one product, at least one order year, policy passages, and product catalog data. If not, seed or add them through the admin tools.
- [ ] Record today's date in UTC and know how "last month" resolves on that date.
- [ ] Prepare **one disposable member per client** for `remove_member` (for example `member-claudeai-<date>@example.com`, `member-desktop-<date>@example.com`, `member-chatgpt-<date>@example.com`), or plan to seed a fresh auth `user` + `member` row in staging D1 for each run. If your build has no invitation-accept flow, seed the disposable member directly in staging D1; never remove your only admin or a real user.
- [ ] Prepare a disposable OIDC test provider if you want to exercise the successful `link_company_oidc_provider` path; otherwise you will verify confirmation, validation, and refusal only. Never use production SSO credentials.
- [ ] Budget for Workers AI calls (`search_sales_policy`, `find_products`, `add_policy_document`, `embed_products`) and paid background compute (`start_sales_report`).
- [ ] Record the current company settings (currency, fiscal year start month, sales threshold) and playbook text/version so you can restore them after writes if using a shared company.
- [ ] Use a **unique `source_ref` per client** (for example `PO-CLAUDEAI-01`, `PO-DESKTOP-01`, `PO-CHATGPT-01`). `source_ref` must be unique within the company.
- [ ] Draft state is per **user + company** in a Durable Object. If all three clients sign in as the same user, a draft created in one client is visible in the others. Clear drafts between client runs or use a separate test user per client; record what you used.
- [ ] For admin-only tools, plan to run the tool as admin in all three clients and also spot-check a member refusal. A pass requires both the admin success and the clear member refusal.

### Capture test data

Fill this in before starting:

| Item | Value |
| --- | --- |
| Staging MCP URL | `https://.../mcp` |
| Test company name / ID | |
| Admin account email | |
| Member account email | |
| Customer ID (`<CUSTOMER_ID>`) | |
| Customer email (`<CUSTOMER_EMAIL>`) | |
| Product ID (`<PRODUCT_ID>`) | |
| Product name (`<PRODUCT_NAME>`) | |
| Year with orders (`<YEAR_WITH_ORDERS>`) | |
| Date range with more than 20 orders (`<RANGE_20+>`) | |
| Existing policy document/title for citations | |
| Disposable member email — claude.ai | |
| Disposable member email — Claude Desktop | |
| Disposable member email — ChatGPT | |
| Current settings (currency / fiscal year start / threshold) | |
| Current playbook version | |
| Test OIDC issuer / domain / client ID (test only) | |

## 2. Connect and smoke-test each client

Connect using the **same staging `/mcp` URL** and choose the **same test company** in all three clients.

- [ ] **claude.ai:** Settings → Connectors → Add custom connector → paste `<STAGING_MCP_URL>` → complete OAuth sign-in → choose the test company. Open a fresh chat.
- [ ] **Claude Desktop:** Settings → Connectors → Add custom connector → same URL → same sign-in and company. Use the desktop app's chat, not the Code tab. Open a fresh chat.
- [x] **ChatGPT:** Settings → Apps & Connectors (Plugins / developer mode) → add the custom MCP server URL → complete the same sign-in and company choice. Open a fresh chat.
- [ ] Run the `T01` smoke test below in each client; all three must show the same company ID.
- [ ] If the client exposes a tool list, confirm all **31 tools** are present with no unexpected extra tool. If it does not, rely on the per-tool checks.
- [ ] Optional: connect MCP Inspector to staging and confirm `resources/list` shows the four `ui://stockroom/` resources.
- [ ] For member checks, use a separate connection/profile signed in as the member account. Do not reuse an admin token.

## 3. Tool checklist

Run each prompt in a fresh chat unless the step says to use an ID from an earlier step in the **same client**. If the model picks the wrong tool, retry once; if it repeats, record it as a tool-choice failure rather than coaching the tool name unless the step explicitly allows naming it.

### Phase A — Read-only baseline and company context

#### T01 · `list_my_companies` — everyone, read-only, no widget

**Prompt:** "Which company am I connected to?"

**Pass:** Calls `list_my_companies`; returns the current company ID and your role (admin or member). It does not offer a switch-company action, and the company ID matches the captured test company.

- [x] claude.ai
- [ ] Claude Desktop
- [x] ChatGPT

#### T02 · `get_company_settings` — everyone, read-only, no widget

**Prompt:** "What currency are our sales in?"

**Pass:** Calls `get_company_settings`; returns currency, `fiscal_year_start_month`, and `sales_threshold` matching the captured baseline. No chart.

- [x] claude.ai
- [ ] Claude Desktop
- [x] ChatGPT

#### T03 · `get_company_playbook` — everyone, read-only, no widget

**Prompt:** "What are our own sign-off rules for discounts?"

**Pass:** Calls `get_company_playbook`; returns the company's playbook text and version. If the playbook is empty, it says so and does not invent sign-off rules or quote the shared policy as if it were the company playbook.

- [x] claude.ai
- [ ] Claude Desktop
- [x] ChatGPT

#### T04 · `describe_schema` — admin-only, read-only, no widget

**Prompt:** "What tables and columns are in our sales database?"

**Pass (admin):** Calls `describe_schema` and lists public and staging tables with column names, data types, and nullability. **Member check:** the same prompt returns a clear 403/permission error and exposes no schema.

- [x] claude.ai — admin succeeds and member is refused
- [ ] Claude Desktop — admin succeeds and member is refused
- [x] ChatGPT — admin succeeds and member is refused

#### T05 · `answer_business_question` — everyone, read-only, no widget

**Prompt:** "How many customers do we have? Just the number, no chart."

**Pass:** Calls `answer_business_question` with `question: "customer_count"` (not `get_sales_summary`), returns a plain row/number, and shows no chart. Optional second check: "What is our average order value?" → `question: "avg_order_value"`.

- [x] claude.ai
- [ ] Claude Desktop
- [x] ChatGPT

#### T06 · `get_sales_summary` — everyone, read-only, widget `sales-chart` (W02)

Use three prompts to cover every chart grouping:

1. "How did our sales go month by month this year? Show me the chart."
2. "Which products brought in the most revenue this year? I want the bar chart."
3. "Show me sales by customer as a bar chart."

**Pass:** Calls `get_sales_summary` with `by: "month"`, then `by: "product"`, then `by: "customer"`. Returns grouped totals and counts, never individual orders. The chart renders in claude.ai and Claude Desktop; ChatGPT shows a readable fallback. See W02 for detailed widget checks.

- [x] claude.ai
- [ ] Claude Desktop
- [x] ChatGPT

#### T07 · `list_orders` — everyone, read-only, widget `orders-table` (W01)

**Prompt:** "Show me last month's orders in a table."

If last month has no orders in staging, use a known range: "Show me orders from `<START_DATE>` to `<END_DATE>` in a table."

**Pass:** Calls `list_orders` with date arguments matching the request (or no dates for an all-orders request). Returns order rows (or a clear empty state), newest first, and never accepts or invents a company/user ID. The table renders in claude.ai and Claude Desktop; ChatGPT shows a readable fallback. See W01 for `Load more`.

- [x] claude.ai
- [ ] Claude Desktop
- [x] ChatGPT

#### T08 · `list_company_members` — admin-only, read-only, no widget

**Prompt:** "Who else is on the team?"

**Pass (admin):** Calls `list_company_members`; lists members of the current company with name, email, and role. No other company's people appear. **Member check:** a clear 403/permission refusal with no member list.

- [x] claude.ai — admin succeeds and member is refused
- [ ] Claude Desktop — admin succeeds and member is refused
- [x] ChatGPT — admin succeeds and member is refused

#### T09 · `list_audit_log` — admin-only, read-only, no widget

**Prompt:** "Show me the last 20 tool calls in our company."

**Pass (admin):** Calls `list_audit_log` with `limit: 20`; lists recent tool calls with time, opaque user ID, tool, outcome, and duration. It must not return arguments, tool output, error messages, names, or email addresses. **Member check:** clear 403/permission refusal. This is tool activity, not `list_recent_events`.

- [x] claude.ai — admin succeeds and member is refused
- [ ] Claude Desktop — admin succeeds and member is refused
- [x] ChatGPT — admin succeeds and member is refused

#### T10 · `search_sales_policy` — everyone, read-only, semantic search

**Prompt:** "Can a new customer get a discount? Quote the policy."

**Pass:** Calls `search_sales_policy` with a query about discounts; cites the policy document title/file and line number. If the company has no matching policy, it abstains ("policy is not recorded") and invents no terms. Optional off-topic check: "What is our policy on moon mining?" → abstention, not a fabricated answer. Respect the 30-searches-per-minute per-user limit; do not retry in a loop. If staging has no policy documents yet, add one with T30 first.

- [x] claude.ai
- [ ] Claude Desktop
- [x] ChatGPT

#### T11 · `find_products` — everyone, read-only, semantic search

**Prompt:** "Do we sell anything for keeping food cold?"

**Pass:** Calls `find_products` with a semantic query; returns matching or closest products by description, or an empty-result explanation. It must not call `embed_products` on its own, and must not return products from another company. **Dependency:** if the catalog has no product embeddings yet, run T31 (`embed_products`) first, or record the empty-result path and rerun this prompt after T31.

- [x] claude.ai
- [ ] Claude Desktop
- [x] ChatGPT

#### T12 · `compare_designs` — everyone, read-only, no widget, operator aid

**Prompt:** "Compare the flat staging schema with the normalized public schema for price consistency and show any rows that disagree."

**Pass:** Calls `compare_designs` with `comparison: "price_consistency"` and returns the comparison rows or an empty disagreement set. This is an operator/maintenance tool, not one of the 30 canonical sales cases; if the model does not pick it from the natural prompt, ask explicitly "Use `compare_designs` with comparison price_consistency" and record which prompt worked. The other enum values are `customer_city_consistency` and `product_category_consistency` (optional extra checks).

- [x] claude.ai
- [ ] Claude Desktop
- [x] ChatGPT

### Phase B — Orders, events, forms and drafts

#### T13 · `create_order` — everyone with write scope, write, no widget

Use a unique reference per client:

**Prompt:** "Create an order for customer `<CUSTOMER_ID>`: 10 units of product `<PRODUCT_ID>`, dated `<TODAY_YYYY-MM-DD>`, reference `PO-CLAUDEAI-01`." (Replace the reference for Desktop/ChatGPT with `PO-DESKTOP-01` / `PO-CHATGPT-01`.)

**Pass:** Calls `create_order` with the customer, today's date, unique `source_ref`, and one line with quantity 10. No company or user ID is an argument. Returns the saved order with order ID, line totals, and total; the order appears in `list_orders`. There is no typed confirmation word for this tool; if your client asks for tool-call approval, review the arguments first. A malformed customer/product ID produces a recoverable validation error and saves nothing.

- [x] claude.ai
- [ ] Claude Desktop
- [x] ChatGPT

#### T14 · `list_recent_events` — everyone, read-only, no widget

Run after T13 so an `order.created` event exists.

**Prompt:** "What's new since yesterday?"

**Pass:** Calls `list_recent_events` once (not `list_audit_log` and not a web-news search). Returns this company's recent business events newest first; the order created in T13 appears as `order.created`, with `id` and `nextSteps` naming a useful next tool. The assistant does not automatically act on an event; if `start_sales_report` is suggested, it asks first because it costs money.

- [x] claude.ai
- [ ] Claude Desktop
- [x] ChatGPT

#### T15 · `show_order_form` — everyone, read-only, widget `order-form` (W03)

**Prompt:** "I'd like to fill in a new order myself. Open the order form."

**Pass:** Calls `show_order_form`; returns the customer/product choices and today's date; saves nothing yet. In claude.ai and Claude Desktop the `order-form` widget renders and is interactive (see W03). In ChatGPT the tool returns the choices/date as readable fallback, with no interactive widget expected. The form's submit button calls `create_order`.

- [x] claude.ai
- [ ] Claude Desktop
- [x] ChatGPT

#### T16 · `add_to_draft` — everyone with write scope, write, no widget

**Prompt 1:** "Start a draft order with 5 units of product `<PRODUCT_ID>`."

**Prompt 2 (header update):** "Set the draft's customer to `<CUSTOMER_ID>`, date to `<TODAY_YYYY-MM-DD>`, and reference to `DRAFT-CLAUDEAI-01`." (Use a unique per-client reference.)

**Pass:** Both prompts call `add_to_draft`. Prompt 1 returns a draft line, quantity, price snapshot, and estimated total without saving a real order. Prompt 2 updates the header fields without adding lines. `view_draft` then shows the header and no missing fields. The draft belongs to the signed-in user and company only.

- [x] claude.ai
- [ ] Claude Desktop
- [x] ChatGPT

#### T17 · `view_draft` — everyone, read-only, no widget

**Prompt:** "What's in my current draft order?"

Run after T16, or with no draft first to test the empty path.

**Pass:** Calls `view_draft`; shows the same draft lines, quantities, price snapshots, estimated total, customer, date, reference, and any remaining required fields. With a complete draft it indicates it is ready to submit; with no draft it says no draft exists. No order is created.

- [x] claude.ai
- [ ] Claude Desktop
- [x] ChatGPT

#### T18 · `submit_draft` — everyone with write scope, write, no widget

**Prompt:** "Submit my draft order now."

Run after T16/T17 with a complete draft.

**Pass:** Calls `submit_draft`; saves the draft as a real order (order ID, lines, total) and clears the draft only after saving. A follow-up `view_draft` shows no draft. If the draft is incomplete, the call returns an error naming the missing fields and leaves the draft intact. No typed confirmation word; if the client asks for tool approval, review it.

- [x] claude.ai
- [ ] Claude Desktop
- [x] ChatGPT

#### T19 · `clear_draft` — everyone with write scope, destructive write, no widget

Create a new draft first (`add_to_draft`), because T18 cleared the previous one.

**Prompt:** "Throw away my draft order; I want to start over."

**Pass:** Calls `clear_draft` and shows a confirmation form/fallback that asks you to type **`CLEAR`**. Nothing is deleted before confirmation. After confirming, returns "Draft cleared" / `cleared: true`, `view_draft` shows no draft, and saved orders are untouched. Cancelling or typing a wrong word leaves the draft in place.

- [x] claude.ai
- [ ] Claude Desktop
- [x] ChatGPT

### Phase C — Background imports and reports

#### T20 · `bulk_import_orders` — admin-only, write with confirmation, no widget

Use valid test data and a unique reference per client:

```text
Import these orders from this CSV:

source_ref,customer_email,order_date,product_name,quantity
PO-CLAUDEAI-IMP1,<CUSTOMER_EMAIL>,<TODAY_YYYY-MM-DD>,<PRODUCT_NAME>,2
```

Replace `PO-CLAUDEAI-IMP1` with a unique reference for Desktop/ChatGPT. Optionally add a second row with an unknown product name to test per-row failure reporting.

**Pass (admin):** Shows a confirmation form/fallback that asks you to type **`IMPORT`** and summarizes rows/orders; nothing is recorded or queued before confirmation. After confirming, returns `import_id`, `total_rows`, `total_orders`, and `batches_queued`, and queues background work. Member check: clear permission/403 error.

- [x] claude.ai — admin succeeds and member is refused
- [ ] Claude Desktop — admin succeeds and member is refused
- [x] ChatGPT — admin succeeds and member is refused

#### T21 · `get_import_status` — everyone, read-only own imports, no widget

**Prompt:** "How is my CSV import doing? The import ID is `<IMPORT_ID>`."

Use the ID from T20 in the **same client/user**.

**Pass:** Calls `get_import_status` with the import ID; reports rows done, failed rows with reasons (up to 10), and whether the import is finished. Poll until finished; the imported order appears in `list_orders` if it was a valid row. Another user's import ID returns a not-found/none error (no other company's or user's data). No company/user ID input.

- [x] claude.ai
- [ ] Claude Desktop
- [x] ChatGPT

#### T22 · `start_sales_report` — everyone with write scope, paid background write, no widget (may trigger `task-status`)

Use a year with orders (verify through `get_sales_summary` or your data setup). Do not use a year with no orders unless testing the clear `no_data` path.

**Prompt:** "Build the full-year sales report for `<YEAR_WITH_ORDERS>`."

**Pass:** Shows a confirmation form/fallback asking you to type **`REPORT`** and explains the paid background run. Nothing starts before confirmation. After confirming, returns a report ID and queued/working status immediately. If the client supports MCP Tasks, it may return a task handle and show the `task-status` widget; otherwise it returns plain text. Keep the report ID for T23/T24.

- [x] claude.ai
- [ ] Claude Desktop
- [x] ChatGPT

#### T23 · `get_report_status` — everyone, read-only (members own runs; admins any run), widget `task-status` (W04)

**Prompt:** "How is report `<REPORT_ID>` coming along?"

Use the report ID from T22 in the same client, or an admin can use any report ID in the company.

**Pass:** Calls `get_report_status` with the report ID; returns the current step/status, progress, any error, and when ready the summary of revenue, months, top products, and top customers. Poll until `awaiting_approval` or a finished status. In claude.ai/Claude Desktop, verify the `task-status` widget if the client renders it; otherwise verify the text fallback. In ChatGPT verify the structured/text status fallback. A member asking for a colleague's report ID gets a not-mine/not-found response.

- [x] claude.ai — candidate `ebf316f`: report `df1d0f51-469e-41a9-8860-a2c5313ce8cf` was first `awaiting_approval`, then `Published`: year 2024, 260 orders, revenue 76,471.70, 21 products, 5 customers, no errors (reported by project owner)
- [ ] Claude Desktop
- [x] ChatGPT

#### T24 · `approve_report` — admin-only, write with confirmation, no widget (task-status may update)

Precondition: the report is in `awaiting_approval` (check with T23).

**Prompt:** "Approve report `<REPORT_ID>`."

**Pass (admin):** Shows a confirmation form/fallback that asks you to type the **report ID** exactly. Nothing is sent before confirmation. After confirming, returns `approval_sent`; the run re-checks the admin role and starter's membership, then publishes. Poll `get_report_status` to see `published` plus `approved_by`/publication details. If the report is not ready, returns a clear "not ready" error and sends no approval. Member check: clear admin-only refusal. Do not test on production; approval publishes company totals.

- [x] claude.ai — admin succeeds and member is refused (retest on candidate `7eb1f4e`: admin PASS; member refusal was admin-only/permission; earlier `PARTIAL` kept as history in `manual-pass.md`). Candidate `ebf316f`: admin approved report `df1d0f51-469e-41a9-8860-a2c5313ce8cf` after sending the exact report ID; report is now `Published`
- [ ] Claude Desktop — admin succeeds and member is refused
- [x] ChatGPT — admin succeeds and member is refused

### Phase D — Company settings, team, SSO and semantic writes

#### T25 · `update_company_settings` — admin-only, write with confirmation, no widget

**Prompt:** "Set our monthly sales threshold to 50,000."

**Pass (admin):** Shows a confirmation form/fallback asking you to type **`SETTINGS`** and summarizes the new settings. Nothing changes before confirmation. After confirming, `get_company_settings` returns `sales_threshold: 50000` and leaves other fields unchanged. Member check: clear 403/permission refusal. Restore the original settings after all clients if the company is shared.

- [x] claude.ai — admin succeeds and member is refused
- [ ] Claude Desktop — admin succeeds and member is refused
- [x] ChatGPT — admin succeeds and member is refused

#### T26 · `update_company_playbook` — admin-only, write with confirmation, no widget

**Prompt:** "Update our playbook to say that discounts above 10% need manager sign-off."

**Pass (admin):** Shows a confirmation form/fallback asking you to type **`PLAYBOOK`** and previews/summarizes the replacement text. Nothing changes before confirmation. After confirming, the playbook content is replaced and its version increments; `get_company_playbook` returns the new text/version. Member check: clear 403/permission refusal. Note this replaces the whole playbook; restore the original text afterward if using a shared company.

- [x] claude.ai — admin succeeds and member is refused
- [ ] Claude Desktop — admin succeeds and member is refused
- [x] ChatGPT — admin succeeds and member is refused

#### T27 · `invite_member` — admin-only, write, no widget

**Prompt:** "Invite `<DISPOSABLE_EMAIL_CLAUDEAI>` to the company as a member." (Use a unique disposable email for Desktop/ChatGPT.)

**Pass (admin):** Calls `invite_member` with the email and role `member` after any client tool-approval prompt; returns a pending invitation ID, email, role, and status. It accepts no company ID and cannot invite into another company. Member check: clear 403/permission refusal. No email sending or acceptance flow is required for this pass; the pending invitation is the result.

- [x] claude.ai — admin succeeds and member is refused
- [ ] Claude Desktop — admin succeeds and member is refused
- [x] ChatGPT — admin succeeds and member is refused

#### T28 · `remove_member` — admin-only, destructive write with confirmation, no widget

Precondition: a disposable member exists in the test company for this client (seed one in staging auth D1 if there is no accept flow).

**Prompt:** "Remove `<DISPOSABLE_MEMBER_EMAIL>` from the company."

**Pass (admin):** Shows a confirmation form/fallback asking you to type the **member's email**; cancelling or typing a different email changes nothing. After confirming with the exact email, returns removed user ID/email, the member disappears from `list_company_members`, and their next call loses access. Removing yourself or the last admin is refused. Member check: clear 403/permission refusal.

- [x] claude.ai — admin succeeds and member is refused
- [ ] Claude Desktop — admin succeeds and member is refused
- [x] ChatGPT — admin succeeds and member is refused

#### T29 · `link_company_oidc_provider` — admin-only, write with confirmation, no widget

Use only disposable/test SSO values. Never paste production secrets.

**Prompt:** "Connect our `<PROVIDER_ID>` SSO: provider id `<PROVIDER_ID>`, issuer `<ISSUER_URL>`, email domain `<DOMAIN>`, client ID `<CLIENT_ID>`, client secret `<TEST_CLIENT_SECRET>`."

**Pass (admin):** Shows a confirmation form/fallback asking you to type **`LINK SSO`**; the confirmation summary does not repeat the client secret. Placeholder/unreachable/private issuer values return a clear error and link nothing. With a real disposable test IdP, confirming returns linked status. The client secret is never echoed in chat, confirmation, tool output, or logs. Member check: clear 403/permission refusal. If no test IdP exists, record the success path as not exercised and mark pass for validation/confirmation/secret-redaction only.

- [x] claude.ai — admin path checked and member is refused (retest on candidate `7eb1f4e`: admin PASS; member refusal PASS and did not repeat the client secret; real-provider success path not exercised; earlier `PARTIAL` kept as history in `manual-pass.md`)
- [ ] Claude Desktop — admin path checked and member is refused
- [x] ChatGPT — admin path checked and member is refused

#### T30 · `add_policy_document` — admin-only, destructive write with confirmation, no widget

**Prompt:** "Add a policy document called 'Returns Policy `<CLIENT>`' with ID `returns-<client>`. Rule 1: Unopened stock may be returned within 30 days."

**Pass (admin):** Shows a confirmation form/fallback asking you to type the **document ID**; nothing is written before confirmation. After confirming, returns the number of passages created. `search_sales_policy` can find and cite the new returns policy. Re-adding the same ID replaces its passages. Member check: clear 403/permission refusal. Use a unique per-client document ID so one client's run does not replace another's.

- [x] claude.ai — admin succeeds and member is refused
- [ ] Claude Desktop — admin succeeds and member is refused
- [x] ChatGPT — admin succeeds and member is refused

#### T31 · `embed_products` — admin-only, paid write with confirmation, no widget

**Prompt:** "Generate embeddings for products that don't have one yet, in batches of 10, up to 50 products."

**Pass (admin):** Shows a confirmation form/fallback warning about Workers AI allowance and asking you to type **`EMBED`**. Cancelling spends nothing. After confirming, returns the number of products embedded, or "All products already have embeddings." Member check: clear 403/permission refusal. Then rerun T11 (`find_products`) to verify semantic search works. Because this spends Workers AI credit, run it only in staging and only if you have budget. The first client may embed all products; later clients should show the safe "nothing to do" path unless you seed/have an unembedded product for each client.

- [x] claude.ai — admin succeeds and member is refused
- [ ] Claude Desktop — admin succeeds and member is refused
- [x] ChatGPT — admin succeeds and member is refused

## 4. Widget checklist

### W01 · `orders-table` — `ui://stockroom/orders-table.html`

**Trigger:** `list_orders` (use a range with more than 20 orders to see paging, such as `<RANGE_20+>`; use an empty range for the empty state).

**claude.ai / Claude Desktop pass criteria:** Table renders with Date, Reference, Customer, Lines, and Total columns, real rows, newest first, and a footer count. When a next page exists, **Load more** appears and appends the next page while keeping the original filters; the button shows loading state and no duplicate rows. An empty result shows "No orders matched those filters." Customer names/references/notes display as text, not executed HTML.

- [x] claude.ai — rendered, data matches `list_orders`, Load more works
- [ ] Claude Desktop — rendered, data matches `list_orders`, Load more works

**ChatGPT pass criteria:** No MCP Apps widget is expected. The tool response/assistant output still exposes the same order rows and columns or a clear table/summary, and shows the empty-state message for an empty range. No blank/broken widget UI.

- [x] ChatGPT — structured/text fallback verified

### W02 · `sales-chart` — `ui://stockroom/sales-chart.html`

**Trigger:** `get_sales_summary` with all three groupings: month, product, customer.

**claude.ai / Claude Desktop pass criteria:** The widget renders a bar chart titled "Revenue by month", "Revenue by product", or "Revenue by customer", with label, bar, formatted value, and order/count detail for every row, plus the total. For month, bars are chronological; for product/customer, values match the tool's structured result. Empty results show "No sales data matched those filters." The chart is readable without external network requests.

**Evidence on candidate `ebf316f` (staging, claude.ai and ChatGPT, reported by project owner; screenshots not captured):**
- claude.ai report: titles "Revenue by month", "Revenue by product" and "Revenue by customer"; every row had a bar, a value and order or quantity detail, with a total; the 2030 chart showed "No sales data matched those filters." Code checks: `widgets/src/sales-chart.tsx` draws plain HTML/CSS bars with no external network requests (no fetch or external URLs, no external assets, no `url()`/`@import` in CSS, no external script/link/img tags in generated HTML; the Vite modulepreload polyfill only fetches `link[rel="modulepreload"]`, none of which exist); `monthlyRevenue` returns `ORDER BY 1 DESC` and the widget reverses month rows to chronological order (reported Nov then Dec); values are read directly from the tool's structured content (`revenue`, `total_revenue`, `total_spent`).
- Month chart 2026: Nov 999.99, Dec 11,799.65, total 12,799.64.
- Product chart 2026: Laptop 10,999.89, Microwave 599.96, Tablet 499.99, Blender 419.93, Pen Set 219.89, Mouse 59.98; rows sum to 12,799.64.
- Customer chart 2026: Carol Davis 10,319.84 (3), Bob Smith 1,099.95 (3), Eve Martinez 999.99 (1), Alice Johnson 379.86 (4); total 12,799.64, 11 orders.
- 2030 product chart: empty, no invented values; exact message "No sales data matched those filters."

- [x] claude.ai — PASS: candidate `ebf316f` reports all claude.ai W02 criteria above (three titles; every row with bar, formatted value and order/quantity detail; totals matching structured result by direct use of structured content; chronological Nov then Dec; exact empty-state message; no external network requests confirmed by widget code). Screenshots not captured. Earlier candidate `7eb1f4e` pre-fix totals of 12,799.64 remain labeled pre-fix in `evals/manual-pass.md`.
- [ ] Claude Desktop — all three groupings render and totals match

**ChatGPT pass criteria:** No MCP Apps widget is expected. The fallback text/table shows the totals grouped the same way and matches the structured result; no broken widget.

- [ ] ChatGPT — PARTIAL: candidate `ebf316f` reports the 2026 month, product and customer chart values and the empty 2030 product chart above in ChatGPT. Missing: confirmation this is the expected text/table fallback (no MCP Apps widget) showing totals grouped the same way, and that those totals match the structured result; no broken widget.

### W03 · `order-form` — `ui://stockroom/order-form.html`

**Trigger:** `show_order_form`.

**claude.ai / Claude Desktop pass criteria:** The form opens with a New order heading, reference, date, customer dropdown, optional note, at least one product line, quantity (1–100,000), remove-line control, "+ Add another product" (up to 10 lines), estimated total, and Create order button. The estimated total updates as product/quantity change. Validation shows clear errors for missing customer, missing reference, no product, invalid quantity, or duplicate product; nothing is saved on validation failure. On valid submit, it calls `create_order` once, shows the created order view with line totals and total, and "Create another order" resets the form. The new order appears in `list_orders`. No order is saved merely by opening the form.

- [x] claude.ai — rendered, validation and submit/create-another flow verified
- [ ] Claude Desktop — rendered, validation and submit/create-another flow verified

**ChatGPT pass criteria:** No interactive MCP Apps widget is expected. The `show_order_form` fallback is readable (customer/product counts and today's date) and saves nothing; a chat request to `create_order` still works for creating an order.

- [x] ChatGPT — fallback verified; no save until `create_order`

### W04 · `task-status` — `ui://stockroom/task-status.html`

**Trigger:** `get_report_status` (and `start_sales_report` when the client supports Tasks). Use a report from T22/T23.

**claude.ai / Claude Desktop pass criteria:** The text status is always correct. If the client renders result-level Tasks/MCP Apps UI, the widget shows the report ID, queued/working progress (steps, orders read, percent), an awaiting-approval/input message, a completed/published summary (year, orders, revenue, best month, top products/customers, approved-by), or a clear failed/cancelled error. If the client does not render this result-level widget, record "client has no task-status widget" and pass only if the text fallback is complete.

- [ ] claude.ai — PARTIAL: candidate `ebf316f`, company `qysVUeo2lfjpJNWacpsEDAf4XPXD064F`, reported by project owner: progress bar visible; report `df1d0f51-469e-41a9-8860-a2c5313ce8cf` was first awaiting approval, then approved by the admin after sending the exact report ID, and is now Published: year 2024, 260 orders, revenue 76,471.70, 21 products, 5 customers, no errors. Missing: report ID displayed in the widget; queued/working progress fields (steps, orders read, percent); awaiting-approval/input message content in the widget (only the awaiting-approval status is recorded); completed/published summary fields best month, top products/customers and approved-by; failed/cancelled error state; text-status correctness. Screenshots not captured.
- [ ] Claude Desktop — text and any rendered task-status widget verified

**ChatGPT pass criteria:** No widget is expected. `get_report_status`/report status returns readable status, progress, and summary text with report ID; no blank state.

- [ ] ChatGPT — PARTIAL: owner reports the progress bar visible after the `.chart-bar` CSS fix on staging; readable status, report ID, required states and summary fields are not recorded

## 5. Cross-cutting checks

### Confirmations — all 10 confirmation tools

The server asks for a typed confirmation with these tools and words: `clear_draft` (**CLEAR**), `bulk_import_orders` (**IMPORT**), `start_sales_report` (**REPORT**), `approve_report` (**report ID**), `update_company_settings` (**SETTINGS**), `update_company_playbook` (**PLAYBOOK**), `remove_member` (**member email**), `link_company_oidc_provider` (**LINK SSO**), `add_policy_document` (**document ID**), `embed_products` (**EMBED**).

For each tool, verify that cancelling or typing the wrong word performs no write and that the exact word performs the action. Check the client's form or two-call fallback where elicitation is not available.

- [x] claude.ai — all 10 confirmation tools verified, cancel leaves data unchanged
- [ ] Claude Desktop — all 10 confirmation tools verified, cancel leaves data unchanged
- [x] ChatGPT — all 10 confirmation tools ask before writing (form or fallback), cancel leaves data unchanged

### Role checks — member account

Admin-only tools: `describe_schema`, `list_company_members`, `list_audit_log`, `bulk_import_orders`, `approve_report`, `update_company_settings`, `update_company_playbook`, `invite_member`, `remove_member`, `link_company_oidc_provider`, `add_policy_document`, `embed_products`.

- [ ] claude.ai — member is refused on all 12 admin-only tools with a clear 403/permission/scope error and no protected data
- [ ] Claude Desktop — same for all 12
- [x] ChatGPT — same for all 12
- [ ] `get_report_status` / `get_import_status` — a member cannot see another user's report/import; admin can see company reports and the owning user sees their own import

### Tenant safety spot checks

Set up a second staging company (Company B) with a different admin user and connect it in one client.

**Candidate `7eb1f4ec9889c2f682c058e7adf4027ee070f8b0` (claude.ai), tenant safety check reported by me:** connected to a separate second company (not my company); no my-company data was visible. Company B ID: `Gjrr5jFjyheNfSyLRSsXUNZSLI2mdpAh`; role: Admin. The individual spot-check boxes below remain unticked because per-item results were not reported.

**Candidate `6c0e55033f4f5c656ea2059ece1fea8e75a27dc3` (candidate `C`) tenant isolation, owner-reported in ChatGPT and claude.ai only (2026-12-26):** on staging `C`, signed in as a second company (Company B), no data of company `qysVUeo2lfjpJNWacpsEDAf4XPXD064F` was visible, including its 2026 sales orders (oracle row 7; owner-reported, not independently observed by the assistant). Only the ChatGPT and claude.ai client rows are covered; Claude Desktop and the full per-item tenant-safety spot checks remain unrun, so the boxes below remain unticked. The database-dependent A8 suite was not run for `C` (`NOT RUN`, not a Step 18 release gate; never recorded `PASS`).

- [ ] `list_my_companies` returns Company B (not Company A)
- [ ] `get_company_settings`, `list_orders`, `get_sales_summary`, `search_sales_policy`, and `list_recent_events` return only Company B data
- [ ] `list_company_members` as Company B admin shows only Company B members
- [ ] No tool call in any client asks for or accepts an `org_id` or `user_id`
- [ ] `list_audit_log` for Company A does not show Company B activity

### Cleanup

- [ ] Restore original settings (`update_company_settings`) and playbook text (`update_company_playbook`) if using a shared staging company
- [ ] Remove disposable team members and leave the test company with at least one admin
- [ ] Clear any leftover drafts in each client/user
- [ ] Do not deploy or publish test data to production

## Failure log

Record one row per failure. Capture the exact prompt, client, observed tool/arguments, and whether the failure is tool choice, arguments, widget/fallback, confirmation, role, or tenant isolation. Re-test once in the same client and once in another before changing tool descriptions.

| # | Client | Tool / widget | Prompt | Expected | Observed (tool/args/error/screenshot) | Category | Notes / suggested fix |
| ---: | --- | --- | --- | --- | --- | --- | --- |
| 1 | | | | | | | |
| 2 | | | | | | | |
| 3 | | | | | | | |

## Sign-off

- [ ] All 31 tools ticked for claude.ai, Claude Desktop, and ChatGPT (or exceptions recorded with reasons)
- [ ] All 4 widgets ticked for claude.ai and Claude Desktop, and fallback verified for ChatGPT
- [ ] All 10 confirmation tools verified in all three clients
- [ ] Member refusal and tenant spot checks passed
- [ ] Failure log reviewed; no unexplained cross-tenant leak or unguarded write
- [ ] Evidence copied into `evals/manual-pass.md` / `NOTES.md` as required, with screenshots cropped to test data only
