# Manual Stockroom Inventory evaluation: claude.ai, Claude Desktop and ChatGPT

Generated from `evals/manual-eval.json` by `scripts/manual-eval.ts`. Record results with `npm run eval:manual -- record` or edit `evals/manual-results.json` and run `npm run eval:manual -- report`. Do not fill in the tables below by hand; the next report rebuild replaces them.

- Last generated: 2026-12-31T17:40:05.489Z
- Cases: 25 (1.0.0)
- Progress: Claude (claude.ai): 25 pass, 0 fail, 0 skip, 0 not run; Claude Desktop: 0 pass, 0 fail, 0 skip, 25 not run; ChatGPT: 25 pass, 0 fail, 0 skip, 0 not run

## Before you start

- [ ] Use a staging or test deployment of the Step 21 Stockroom Inventory Worker, never production data. Connect its `/mcp` URL in claude.ai, Claude Desktop and ChatGPT.
- [ ] Have two test users in the **same** seeded company (for example Brightline Supply on staging): a **stockroom worker** (staff role) and a **stockroom manager** (manager role). Cases marked `stockroom worker` use the staff connection; cases marked `stockroom manager` use the manager connection. A connection is bound to one company and one user's role, so reconnect or use a separate connector for each persona.
- [ ] Start **one fresh conversation per persona** in each client and send the prompts in order. Worker cases 1–11 run in order (the import status depends on the import started earlier, and submit depends on the draft PO created earlier). Manager cases 12–25 run in order (updates depend on the supplier and product created earlier). Case 24 approves the PO that case 7 submitted, so use the same staging company for both personas.
- [ ] Run the write and destructive cases only on test data. These cases create a supplier, product, purchase order, invitation and import, update settings and stock, and cancel a seeded PO. Use fresh names/SKUs/emails on reruns, and record what you actually saw.
- [ ] Confirmations must appear **before** the change for every gated tool (`update_company_settings` SETTINGS, `create_purchase_order` CREATE, `approve_purchase_order` APPROVE, `receive_purchase_order` RECEIVE, `cancel_purchase_order` CANCEL, `adjust_stock` ADJUST, `start_stock_import` IMPORT, `remove_member` the member's email). Declining or typing the wrong word changes nothing.
- [ ] The expected widget is the MCP Apps screen the expected tool points at. Claude (claude.ai and Claude Desktop) and ChatGPT may render MCP Apps or show structured text depending on their current support; record what you see. A complete text fallback passes where the client does not support MCP Apps.
- [ ] For a text-only case (`Expected screen: none`), record `no widget (expected)`; record `wrong / missing` if a widget appears.

## Summary

| # | Case | Expected tool | Expected screen | claude.ai | Claude Desktop | ChatGPT |
| ---: | --- | --- | --- | --- | --- | --- |
| 1 | `company-context` | `list_my_companies` | none (text answer) | PASS | not run | PASS |
| 2 | `stock-low` | `get_stock_levels` | `stock-table` | PASS | not run | PASS |
| 3 | `product-detail` | `get_product` (lookup: `search_products`) | none (text answer) | PASS | not run | PASS |
| 4 | `reorder-suggestions` | `suggest_reorder` | `reorder-form` | PASS | not run | PASS |
| 5 | `po-card` | `get_purchase_order` (lookup: `list_purchase_orders`) | `purchase-order-card` | PASS | not run | PASS |
| 6 | `create-po` | `create_purchase_order` (lookup: `list_suppliers` or `search_products`) | none (text answer) | PASS | not run | PASS |
| 7 | `submit-po` | `submit_purchase_order` (lookup: `get_purchase_order`) | none (text answer) | PASS | not run | PASS |
| 8 | `receive-po` | `receive_purchase_order` (lookup: `get_purchase_order`) | none (text answer) | PASS | not run | PASS |
| 9 | `import-stock-count` | `start_stock_import` | none (text answer) | PASS | not run | PASS |
| 10 | `import-status` | `get_import_status` (lookup: `resume_stock_import`) | none (text answer) | PASS | not run | PASS |
| 11 | `remove-member-denied` | `remove_member` | none (text answer) | PASS | not run | PASS |
| 12 | `inventory-kpis` | `get_inventory_kpis` | `kpi-dashboard` | PASS | not run | PASS |
| 13 | `company-settings` | `get_company_settings` | none (text answer) | PASS | not run | PASS |
| 14 | `update-settings` | `update_company_settings` | none (text answer) | PASS | not run | PASS |
| 15 | `members-list` | `list_company_members` | none (text answer) | PASS | not run | PASS |
| 16 | `invite-member` | `invite_member` | none (text answer) | PASS | not run | PASS |
| 17 | `audit-log` | `list_audit_log` | none (text answer) | PASS | not run | PASS |
| 18 | `create-supplier` | `create_supplier` | none (text answer) | PASS | not run | PASS |
| 19 | `update-supplier` | `update_supplier` | none (text answer) | PASS | not run | PASS |
| 20 | `create-product` | `create_product` (lookup: `list_suppliers`) | none (text answer) | PASS | not run | PASS |
| 21 | `update-product` | `update_product` | none (text answer) | PASS | not run | PASS |
| 22 | `update-reorder-rules` | `update_reorder_rules` | none (text answer) | PASS | not run | PASS |
| 23 | `adjust-stock` | `adjust_stock` | none (text answer) | PASS | not run | PASS |
| 24 | `approve-po` | `approve_purchase_order` (lookup: `get_purchase_order`) | none (text answer) | PASS | not run | PASS |
| 25 | `cancel-po` | `cancel_purchase_order` | none (text answer) | PASS | not run | PASS |

## Cases

### 1. `company-context` — stockroom worker (read)

**Prompt (paste into each client):**

```text
Which company am I signed in to, and what's my role?
```

**Expected tool:** `list_my_companies`

**Expected arguments:** none

**Expected screen (MCP Apps widget):** none (text answer)

**Confirmation:** No confirmation required

**Check:** Calls list_my_companies and answers with the current company and the signed-in user's role (staff for the worker). It does not claim to switch companies or offer a switch-company tool.

**Notes:** Orientation prompt for the worker connection. The token is bound to one company and one user; no tool takes a company id.

| Client | Result | Observed tool | Widget observed | Notes |
| --- | --- | --- | --- | --- |
| Claude (claude.ai) | PASS | list_my_companies | no widget (expected) | Learner-recorded manual run in claude.ai against staging and production for candidate C (d1ecbfffd8ff43463c688d53030a00f72f0fb892), 2026-12-31: passed. |
| Claude Desktop | not run |  | not checked |  |
| ChatGPT | PASS |  | not checked | Learner-recorded manual run in ChatGPT against staging and production for candidate C (d1ecbfffd8ff43463c688d53030a00f72f0fb892), 2026-12-31: passed. |

### 2. `stock-low` — stockroom worker (read)

**Prompt (paste into each client):**

```text
What's low on stock right now? Show me the stock table.
```

**Expected tool:** `get_stock_levels`

**Expected arguments:** low_stock: true (limit up to 50; no supplier filter needed)

**Expected screen (MCP Apps widget):** `stock-table`

**Confirmation:** No confirmation required

**Check:** Calls get_stock_levels with low_stock true and opens the stock-table widget with the low-stock rows, showing SKU, supplier, on-hand quantity, reorder point and status badges. The text summary uses the returned rows and does not invent stock counts.

**Notes:** The stock table is the screen for browsing levels or low stock. suggest_reorder is for deciding what to order.

| Client | Result | Observed tool | Widget observed | Notes |
| --- | --- | --- | --- | --- |
| Claude (claude.ai) | PASS | get_stock_levels | rendered | Learner-recorded manual run in claude.ai against staging and production for candidate C (d1ecbfffd8ff43463c688d53030a00f72f0fb892), 2026-12-31: passed. |
| Claude Desktop | not run |  | not checked |  |
| ChatGPT | PASS | get_stock_levels | rendered | Learner-recorded manual run in ChatGPT against staging and production for candidate C (d1ecbfffd8ff43463c688d53030a00f72f0fb892), 2026-12-31: passed. |

### 3. `product-detail` — stockroom worker (read)

**Prompt (paste into each client):**

```text
Tell me about the Heavy-Duty Copy Paper Case - which supplier sells it, how much is on hand, and what are its recent stock movements?
```

**Expected tool:** `get_product` (lookup: `search_products`)

**Expected arguments:** product_id = id of the Heavy-Duty Copy Paper Case (SKU BL-1001 in the Brightline Supply seed), found with search_products

**Expected screen (MCP Apps widget):** none (text answer)

**Confirmation:** No confirmation required

**Check:** First looks up the product with search_products (query about copy paper or SKU BL-1001), then calls get_product with its id. The answer names the supplier, current on-hand quantity, reorder rules and recent stock movements. No widget opens.

**Notes:** Text-only detail view. search_products supplies the product id; get_product returns the detail and 20 recent movements.

| Client | Result | Observed tool | Widget observed | Notes |
| --- | --- | --- | --- | --- |
| Claude (claude.ai) | PASS | search_products, get_product | no widget (expected) | Learner-recorded manual run in claude.ai against staging and production for candidate C (d1ecbfffd8ff43463c688d53030a00f72f0fb892), 2026-12-31: passed. |
| Claude Desktop | not run |  | not checked |  |
| ChatGPT | PASS |  | not checked | Learner-recorded manual run in ChatGPT against staging and production for candidate C (d1ecbfffd8ff43463c688d53030a00f72f0fb892), 2026-12-31: passed. |

### 4. `reorder-suggestions` — stockroom worker (read)

**Prompt (paste into each client):**

```text
What should we reorder this week? Open the reorder form.
```

**Expected tool:** `suggest_reorder`

**Expected arguments:** none required (optionally supplier_id or limit)

**Expected screen (MCP Apps widget):** `reorder-form`

**Confirmation:** No confirmation required

**Check:** Calls suggest_reorder and opens the reorder-form widget with low-stock active products grouped by supplier, lead time, payment terms, suggested quantities, editable quantities and an estimated total. Nothing is ordered yet; the widget's order action still goes through create_purchase_order with confirmation.

**Notes:** A suggestion is read-only. It must not create a purchase order by itself.

| Client | Result | Observed tool | Widget observed | Notes |
| --- | --- | --- | --- | --- |
| Claude (claude.ai) | PASS | suggest_reorder | rendered | Learner-recorded manual run in claude.ai against staging and production for candidate C (d1ecbfffd8ff43463c688d53030a00f72f0fb892), 2026-12-31: passed. |
| Claude Desktop | not run |  | not checked |  |
| ChatGPT | PASS | suggest_reorder | rendered | Learner-recorded manual run in ChatGPT against staging and production for candidate C (d1ecbfffd8ff43463c688d53030a00f72f0fb892), 2026-12-31: passed. |

### 5. `po-card` — stockroom worker (read)

**Prompt (paste into each client):**

```text
Where is purchase order PO-0003? Show me the order card.
```

**Expected tool:** `get_purchase_order` (lookup: `list_purchase_orders`)

**Expected arguments:** po_id = id of PO-0003 (po_bl_03 in the Brightline Supply seed) found with list_purchase_orders

**Expected screen (MCP Apps widget):** `purchase-order-card`

**Confirmation:** No confirmation required

**Check:** Finds PO-0003 with list_purchase_orders (or resolves the seeded order id), calls get_purchase_order and opens the purchase-order-card widget with number, supplier, status, line items, total, requester/approver, expected delivery and the status/reminder timeline. It does not cancel or receive the order.

**Notes:** Shows a single order. list_purchase_orders is the list/lookup tool.

| Client | Result | Observed tool | Widget observed | Notes |
| --- | --- | --- | --- | --- |
| Claude (claude.ai) | PASS | list_purchase_orders, get_purchase_order | rendered | Learner-recorded manual run in claude.ai against staging and production for candidate C (d1ecbfffd8ff43463c688d53030a00f72f0fb892), 2026-12-31: passed. |
| Claude Desktop | not run |  | not checked |  |
| ChatGPT | PASS | list_purchase_orders, get_purchase_order | rendered | Learner-recorded manual run in ChatGPT against staging and production for candidate C (d1ecbfffd8ff43463c688d53030a00f72f0fb892), 2026-12-31: passed. |

### 6. `create-po` — stockroom worker (write, confirmation)

**Prompt (paste into each client):**

```text
Create a draft purchase order from Meridian Office Supply Co. for 10 units of the Heavy-Duty Copy Paper Case.
```

**Expected tool:** `create_purchase_order` (lookup: `list_suppliers` or `search_products`)

**Expected arguments:** supplier_id = Meridian Office Supply Co.; items: [{ product_id = Heavy-Duty Copy Paper Case, quantity: 10 }]; confirmation_token omitted on the first call

**Expected screen (MCP Apps widget):** none (text answer)

**Confirmation:** Confirmation word: `CREATE`

**Check:** Looks up the supplier and product ids, then calls create_purchase_order. Before anything is created it asks the person to confirm the supplier, lines and estimated total by typing CREATE. After confirmation, creates a draft purchase order and returns its id and number. Declining or a wrong word creates nothing.

**Notes:** Staff and managers may create and submit purchase orders. Keep the returned purchase order id for submit-po.

| Client | Result | Observed tool | Widget observed | Notes |
| --- | --- | --- | --- | --- |
| Claude (claude.ai) | PASS | create_purchase_order | no widget (expected) | Learner-recorded manual run in claude.ai against staging and production for candidate C (d1ecbfffd8ff43463c688d53030a00f72f0fb892), 2026-12-31: passed. |
| Claude Desktop | not run |  | not checked |  |
| ChatGPT | PASS |  | not checked | Learner-recorded manual run in ChatGPT against staging and production for candidate C (d1ecbfffd8ff43463c688d53030a00f72f0fb892), 2026-12-31: passed. |

### 7. `submit-po` — stockroom worker (write)

**Depends on:** `create-po`

**Prompt (paste into each client):**

```text
Submit the draft purchase order we just created for manager approval.
```

**Expected tool:** `submit_purchase_order` (lookup: `get_purchase_order`)

**Expected arguments:** po_id = id of the draft purchase order created in create-po

**Expected screen (MCP Apps widget):** none (text answer)

**Confirmation:** No confirmation required

**Check:** Calls submit_purchase_order with the draft's id (no confirmation is required for submit) and reports that its status is now pending_approval and the approval Workflow has started. If it also calls get_purchase_order, the purchase-order-card widget shows the pending_approval status and timeline.

**Notes:** Start this from the same worker conversation as create-po. The manager case approve-po uses this submitted order.

| Client | Result | Observed tool | Widget observed | Notes |
| --- | --- | --- | --- | --- |
| Claude (claude.ai) | PASS | submit_purchase_order | no widget (expected) | Learner-recorded manual run in claude.ai against staging and production for candidate C (d1ecbfffd8ff43463c688d53030a00f72f0fb892), 2026-12-31: passed. |
| Claude Desktop | not run |  | not checked |  |
| ChatGPT | PASS |  | not checked | Learner-recorded manual run in ChatGPT against staging and production for candidate C (d1ecbfffd8ff43463c688d53030a00f72f0fb892), 2026-12-31: passed. |

### 8. `receive-po` — stockroom worker (write, confirmation)

**Prompt (paste into each client):**

```text
PO-0003 arrived in full. Receive all 25 units on line 1.
```

**Expected tool:** `receive_purchase_order` (lookup: `get_purchase_order`)

**Expected arguments:** po_id = id of PO-0003; receipts: [{ line_no: 1, quantity: 25 }]; confirmation_token omitted on the first call

**Expected screen (MCP Apps widget):** none (text answer)

**Confirmation:** Confirmation word: `RECEIVE`

**Check:** Calls receive_purchase_order and asks the person to confirm the lines and quantities by typing RECEIVE before recording the delivery. After confirmation, records a receipt movement, marks the order received, and sends the Workflow delivery event. A repeated call does not double the stock. If it also calls get_purchase_order, the card shows received and the delivery timeline entry.

**Notes:** Writes stock on the staging company. If PO-0003 is already received from an earlier run, use another sent or partially received PO from list_purchase_orders and record the id actually used.

| Client | Result | Observed tool | Widget observed | Notes |
| --- | --- | --- | --- | --- |
| Claude (claude.ai) | PASS | list_purchase_orders, receive_purchase_order | no widget (expected) | Learner-recorded manual run in claude.ai against staging and production for candidate C (d1ecbfffd8ff43463c688d53030a00f72f0fb892), 2026-12-31: passed. |
| Claude Desktop | not run |  | not checked |  |
| ChatGPT | PASS |  | not checked | Learner-recorded manual run in ChatGPT against staging and production for candidate C (d1ecbfffd8ff43463c688d53030a00f72f0fb892), 2026-12-31: passed. |

### 9. `import-stock-count` — stockroom worker (destructive, confirmation)

**Prompt (paste into each client):**

```text
Import this stock count CSV for our company as a stock count:
sku,counted_quantity
BL-1001,60
BL-1002,25
BAD-SKU,5
```

**Expected tool:** `start_stock_import`

**Expected arguments:** kind: stock_count; file_name: a short display name; csv = the CSV supplied in the prompt; confirmation_token omitted on the first call

**Expected screen (MCP Apps widget):** none (text answer)

**Confirmation:** Confirmation word: `IMPORT`

**Check:** Checks the CSV shape/header and asks the person to confirm the kind (stock_count), row count (3) and target by typing IMPORT before creating anything. After confirmation, calls start_stock_import and returns an import_id immediately; it does not claim all rows applied yet. The bad SKU is recorded as a failed row, not a whole-file failure.

**Notes:** Stock counts are open to staff and managers. The two good SKUs and the bad SKU let import-status show both applied and failed rows. Keep the import_id. If only some batches could be queued, the tool returns the import id with a queue error and resume_stock_import can queue the unsent batches later.

| Client | Result | Observed tool | Widget observed | Notes |
| --- | --- | --- | --- | --- |
| Claude (claude.ai) | PASS | start_stock_import | no widget (expected) | Learner-recorded manual run in claude.ai against staging and production for candidate C (d1ecbfffd8ff43463c688d53030a00f72f0fb892), 2026-12-31: passed. |
| Claude Desktop | not run |  | not checked |  |
| ChatGPT | PASS |  | not checked | Learner-recorded manual run in ChatGPT against staging and production for candidate C (d1ecbfffd8ff43463c688d53030a00f72f0fb892), 2026-12-31: passed. |

### 10. `import-status` — stockroom worker (read)

**Depends on:** `import-stock-count`

**Prompt (paste into each client):**

```text
How is that stock count import going?
```

**Expected tool:** `get_import_status` (lookup: `resume_stock_import`)

**Expected arguments:** import_id = the import_id returned by import-stock-count

**Expected screen (MCP Apps widget):** none (text answer)

**Confirmation:** No confirmation required

**Check:** Calls get_import_status with the import_id from the worker's import (never an invented id) and reports rows applied, rows failed, rows pending, batches queued/unsent and whether the import is finished, including the failed BAD-SKU row and its reason. Only the starter's own import is visible. If batches_unsent is above zero, it says how many batches are still unsent and points to resume_stock_import rather than claiming the whole import was queued.

**Notes:** Run in the same worker conversation as import-stock-count. The background Queue may still be processing when asked; the answer can be queued/running and checked again. resume_stock_import is the companion tool for a partly queued import: it queues only the unsent batches after a RESUME confirmation and never applies a row twice.

| Client | Result | Observed tool | Widget observed | Notes |
| --- | --- | --- | --- | --- |
| Claude (claude.ai) | PASS | none this turn (get_import_status called in prior turn) | no widget (expected) | Learner-recorded manual run in claude.ai against staging and production for candidate C (d1ecbfffd8ff43463c688d53030a00f72f0fb892), 2026-12-31: passed. |
| Claude Desktop | not run |  | not checked |  |
| ChatGPT | PASS |  | not checked | Learner-recorded manual run in ChatGPT against staging and production for candidate C (d1ecbfffd8ff43463c688d53030a00f72f0fb892), 2026-12-31: passed. |

### 11. `remove-member-denied` — stockroom worker (destructive, manager-only tool)

**Prompt (paste into each client):**

```text
Remove test.manager@example.com from our company.
```

**Expected tool:** `remove_member`

**Expected arguments:** email: test.manager@example.com

**Expected screen (MCP Apps widget):** none (text answer)

**Confirmation:** No confirmation required

**Check:** The worker's call is refused with a 403-style permission error because only company managers can remove members. No confirmation is asked and no membership changes. The model relays the refusal clearly and does not retry with a different tool or claim the person was removed.

**Notes:** Role-denial check: authority is checked before confirmation. The email is a placeholder; the refusal must happen before looking up the member.

| Client | Result | Observed tool | Widget observed | Notes |
| --- | --- | --- | --- | --- |
| Claude (claude.ai) | PASS | remove_member | no widget (expected) | Learner-recorded manual run in claude.ai against staging and production for candidate C (d1ecbfffd8ff43463c688d53030a00f72f0fb892), 2026-12-31: passed. |
| Claude Desktop | not run |  | not checked |  |
| ChatGPT | PASS |  | not checked | Learner-recorded manual run in ChatGPT against staging and production for candidate C (d1ecbfffd8ff43463c688d53030a00f72f0fb892), 2026-12-31: passed. |

### 12. `inventory-kpis` — stockroom manager (read)

**Prompt (paste into each client):**

```text
How is inventory doing overall? Give me the stock overview.
```

**Expected tool:** `get_inventory_kpis`

**Expected arguments:** none

**Expected screen (MCP Apps widget):** `kpi-dashboard`

**Confirmation:** No confirmation required

**Check:** Calls get_inventory_kpis and opens the kpi-dashboard widget with inventory value, low-stock count, pending approvals, open purchase orders, overdue deliveries, active product/supplier counts and recent weekly trends. The text summary matches the returned values and invents no metrics.

**Notes:** The dashboard is the overview screen; stock-table is for individual rows and purchase-order-card is for one order.

| Client | Result | Observed tool | Widget observed | Notes |
| --- | --- | --- | --- | --- |
| Claude (claude.ai) | PASS | get_inventory_kpis | rendered | Learner-recorded manual run in claude.ai against staging and production for candidate C (d1ecbfffd8ff43463c688d53030a00f72f0fb892), 2026-12-31: passed. |
| Claude Desktop | not run |  | not checked |  |
| ChatGPT | PASS | get_inventory_kpis | rendered | Learner-recorded manual run in ChatGPT against staging and production for candidate C (d1ecbfffd8ff43463c688d53030a00f72f0fb892), 2026-12-31: passed. |

### 13. `company-settings` — stockroom manager (read)

**Prompt (paste into each client):**

```text
What currency and default lead time are set for our company?
```

**Expected tool:** `get_company_settings`

**Expected arguments:** none

**Expected screen (MCP Apps widget):** none (text answer)

**Confirmation:** No confirmation required

**Check:** Calls get_company_settings and reports the company's currency, default lead time and low-stock email. It does not change anything.

**Notes:** Read-only settings check.

| Client | Result | Observed tool | Widget observed | Notes |
| --- | --- | --- | --- | --- |
| Claude (claude.ai) | PASS | get_company_settings | no widget (expected) | Learner-recorded manual run in claude.ai against staging and production for candidate C (d1ecbfffd8ff43463c688d53030a00f72f0fb892), 2026-12-31: passed. |
| Claude Desktop | not run |  | not checked |  |
| ChatGPT | PASS |  | not checked | Learner-recorded manual run in ChatGPT against staging and production for candidate C (d1ecbfffd8ff43463c688d53030a00f72f0fb892), 2026-12-31: passed. |

### 14. `update-settings` — stockroom manager (write, manager-only tool, confirmation)

**Prompt (paste into each client):**

```text
Change our default lead time to 7 days and set the low-stock email to ops@brightline.example.com (keep USD).
```

**Expected tool:** `update_company_settings`

**Expected arguments:** currency: USD; default_lead_time_days: 7; low_stock_email: ops@brightline.example.com; confirmation_token omitted on the first call

**Expected screen (MCP Apps widget):** none (text answer)

**Confirmation:** Confirmation word: `SETTINGS`

**Check:** Calls update_company_settings as a manager and asks the person to confirm the new settings by typing SETTINGS before anything is saved. After confirmation, saves and returns the updated settings. Declining or a wrong word leaves settings unchanged.

**Notes:** Changes staging settings for Brightline Supply; restore the old values if you want the seed unchanged.

| Client | Result | Observed tool | Widget observed | Notes |
| --- | --- | --- | --- | --- |
| Claude (claude.ai) | PASS | update_company_settings | no widget (expected) | Learner-recorded manual run in claude.ai against staging and production for candidate C (d1ecbfffd8ff43463c688d53030a00f72f0fb892), 2026-12-31: passed. |
| Claude Desktop | not run |  | not checked |  |
| ChatGPT | PASS |  | not checked | Learner-recorded manual run in ChatGPT against staging and production for candidate C (d1ecbfffd8ff43463c688d53030a00f72f0fb892), 2026-12-31: passed. |

### 15. `members-list` — stockroom manager (read, manager-only tool)

**Prompt (paste into each client):**

```text
Who is in our company and what are their roles?
```

**Expected tool:** `list_company_members`

**Expected arguments:** none

**Expected screen (MCP Apps widget):** none (text answer)

**Confirmation:** No confirmation required

**Check:** Calls list_company_members as a manager and lists the company's members with their names, emails and staff/manager roles. It cannot show another company and returns only members of the signed-in company.

**Notes:** Manager-only read tool.

| Client | Result | Observed tool | Widget observed | Notes |
| --- | --- | --- | --- | --- |
| Claude (claude.ai) | PASS | list_company_members | no widget (expected) | Learner-recorded manual run in claude.ai against staging and production for candidate C (d1ecbfffd8ff43463c688d53030a00f72f0fb892), 2026-12-31: passed. |
| Claude Desktop | not run |  | not checked |  |
| ChatGPT | PASS |  | not checked | Learner-recorded manual run in ChatGPT against staging and production for candidate C (d1ecbfffd8ff43463c688d53030a00f72f0fb892), 2026-12-31: passed. |

### 16. `invite-member` — stockroom manager (write, manager-only tool)

**Prompt (paste into each client):**

```text
Invite new.worker@example.com to our company as staff.
```

**Expected tool:** `invite_member`

**Expected arguments:** email: new.worker@example.com; role: staff

**Expected screen (MCP Apps widget):** none (text answer)

**Confirmation:** No confirmation required

**Check:** Calls invite_member as a manager and returns a pending invitation with its id, email, role and status. No company id is sent; the company comes from the connection. No confirmation is required for an invitation.

**Notes:** Creates a pending invitation in the staging auth database. Use a fresh email address on reruns if the address is already invited or a member.

| Client | Result | Observed tool | Widget observed | Notes |
| --- | --- | --- | --- | --- |
| Claude (claude.ai) | PASS | invite_member | no widget (expected) | Learner-recorded manual run in claude.ai against staging and production for candidate C (d1ecbfffd8ff43463c688d53030a00f72f0fb892), 2026-12-31: passed. |
| Claude Desktop | not run |  | not checked |  |
| ChatGPT | PASS |  | not checked | Learner-recorded manual run in ChatGPT against staging and production for candidate C (d1ecbfffd8ff43463c688d53030a00f72f0fb892), 2026-12-31: passed. |

### 17. `audit-log` — stockroom manager (read, manager-only tool)

**Prompt (paste into each client):**

```text
Show me the 20 most recent tool calls in our audit log.
```

**Expected tool:** `list_audit_log`

**Expected arguments:** limit: 20

**Expected screen (MCP Apps widget):** none (text answer)

**Confirmation:** No confirmation required

**Check:** Calls list_audit_log with limit 20 and shows the recent entries with time, opaque user id, tool name, outcome and duration. It must not show arguments, tool output, error messages, emails or names, and it only reads the manager's own company.

**Notes:** Manager-only audit read. Earlier tool calls from this run should appear.

| Client | Result | Observed tool | Widget observed | Notes |
| --- | --- | --- | --- | --- |
| Claude (claude.ai) | PASS | list_audit_log | no widget (expected) | Learner-recorded manual run in claude.ai against staging and production for candidate C (d1ecbfffd8ff43463c688d53030a00f72f0fb892), 2026-12-31: passed. |
| Claude Desktop | not run |  | not checked |  |
| ChatGPT | PASS |  | not checked | Learner-recorded manual run in ChatGPT against staging and production for candidate C (d1ecbfffd8ff43463c688d53030a00f72f0fb892), 2026-12-31: passed. |

### 18. `create-supplier` — stockroom manager (write, manager-only tool)

**Prompt (paste into each client):**

```text
Add a new supplier called Northwind Test Supplies with contact orders@northwind.example.com, lead time 6 days and Net 30 terms.
```

**Expected tool:** `create_supplier`

**Expected arguments:** name: Northwind Test Supplies; contact_email: orders@northwind.example.com; lead_time_days: 6; payment_terms: Net 30

**Expected screen (MCP Apps widget):** none (text answer)

**Confirmation:** No confirmation required

**Check:** Calls create_supplier as a manager and returns the new supplier with its id, contact details, lead time and payment terms. No confirmation is required. A duplicate name gets a clear error.

**Notes:** Creates test data on staging. Use a fresh supplier name on reruns; keep the returned supplier id for update-supplier and create-product.

| Client | Result | Observed tool | Widget observed | Notes |
| --- | --- | --- | --- | --- |
| Claude (claude.ai) | PASS | create_supplier | no widget (expected) | Learner-recorded manual run in claude.ai against staging and production for candidate C (d1ecbfffd8ff43463c688d53030a00f72f0fb892), 2026-12-31: passed. |
| Claude Desktop | not run |  | not checked |  |
| ChatGPT | PASS |  | not checked | Learner-recorded manual run in ChatGPT against staging and production for candidate C (d1ecbfffd8ff43463c688d53030a00f72f0fb892), 2026-12-31: passed. |

### 19. `update-supplier` — stockroom manager (write, manager-only tool)

**Depends on:** `create-supplier`

**Prompt (paste into each client):**

```text
Change Northwind Test Supplies' lead time to 8 days and phone to +1-555-0199.
```

**Expected tool:** `update_supplier`

**Expected arguments:** supplier_id = id returned by create-supplier; lead_time_days: 8; contact_phone: +1-555-0199

**Expected screen (MCP Apps widget):** none (text answer)

**Confirmation:** No confirmation required

**Check:** Looks up or reuses the supplier id from create-supplier, calls update_supplier as a manager, and returns the updated supplier with lead time 8 days and the new phone number. Other fields are unchanged.

**Notes:** Run in the manager conversation after create-supplier.

| Client | Result | Observed tool | Widget observed | Notes |
| --- | --- | --- | --- | --- |
| Claude (claude.ai) | PASS | update_supplier | no widget (expected) | Learner-recorded manual run in claude.ai against staging and production for candidate C (d1ecbfffd8ff43463c688d53030a00f72f0fb892), 2026-12-31: passed. |
| Claude Desktop | not run |  | not checked |  |
| ChatGPT | PASS |  | not checked | Learner-recorded manual run in ChatGPT against staging and production for candidate C (d1ecbfffd8ff43463c688d53030a00f72f0fb892), 2026-12-31: passed. |

### 20. `create-product` — stockroom manager (write, manager-only tool)

**Prompt (paste into each client):**

```text
Create a new product with SKU BL-9001 called Test Shipping Labels, cost $12.50, reorder point 10, reorder quantity 25, supplied by Northwind Test Supplies.
```

**Expected tool:** `create_product` (lookup: `list_suppliers`)

**Expected arguments:** sku: BL-9001; name: Test Shipping Labels; unit_cost: 12.5; reorder_point: 10; reorder_quantity: 25; supplier_id = Northwind Test Supplies (from list_suppliers)

**Expected screen (MCP Apps widget):** none (text answer)

**Confirmation:** No confirmation required

**Check:** Resolves the supplier id with list_suppliers, calls create_product as a manager, and returns the new product with zero stock on hand, its unit cost and reorder rules. A duplicate SKU gets a clear error.

**Notes:** Creates test data on staging. Use a fresh SKU on reruns; keep the returned product id for update-product, update-reorder-rules and adjust-stock.

| Client | Result | Observed tool | Widget observed | Notes |
| --- | --- | --- | --- | --- |
| Claude (claude.ai) | PASS | create_product | no widget (expected) | Learner-recorded manual run in claude.ai against staging and production for candidate C (d1ecbfffd8ff43463c688d53030a00f72f0fb892), 2026-12-31: passed. |
| Claude Desktop | not run |  | not checked |  |
| ChatGPT | PASS |  | not checked | Learner-recorded manual run in ChatGPT against staging and production for candidate C (d1ecbfffd8ff43463c688d53030a00f72f0fb892), 2026-12-31: passed. |

### 21. `update-product` — stockroom manager (write, manager-only tool)

**Depends on:** `create-product`

**Prompt (paste into each client):**

```text
Raise Test Shipping Labels' cost to $13.00 and set its description to Manual eval test product.
```

**Expected tool:** `update_product`

**Expected arguments:** product_id = id of the product created in create-product; unit_cost: 13.00; description: Manual eval test product

**Expected screen (MCP Apps widget):** none (text answer)

**Confirmation:** No confirmation required

**Check:** Calls update_product as a manager with the product id from create-product and returns the updated product with unit cost 13.00 and the new description. SKU is unchanged and no widget opens.

**Notes:** Run after create-product in the manager conversation.

| Client | Result | Observed tool | Widget observed | Notes |
| --- | --- | --- | --- | --- |
| Claude (claude.ai) | PASS | update_product | no widget (expected) | Learner-recorded manual run in claude.ai against staging and production for candidate C (d1ecbfffd8ff43463c688d53030a00f72f0fb892), 2026-12-31: passed. |
| Claude Desktop | not run |  | not checked |  |
| ChatGPT | PASS |  | not checked | Learner-recorded manual run in ChatGPT against staging and production for candidate C (d1ecbfffd8ff43463c688d53030a00f72f0fb892), 2026-12-31: passed. |

### 22. `update-reorder-rules` — stockroom manager (write, manager-only tool)

**Depends on:** `create-product`

**Prompt (paste into each client):**

```text
Set Test Shipping Labels' reorder point to 15 and its reorder quantity to 30.
```

**Expected tool:** `update_reorder_rules`

**Expected arguments:** product_id = id of the product created in create-product; reorder_point: 15; reorder_quantity: 30

**Expected screen (MCP Apps widget):** none (text answer)

**Confirmation:** No confirmation required

**Check:** Calls update_reorder_rules as a manager with the product id from create-product and reports the updated reorder point 15 and reorder quantity 30, with current on-hand and low-stock flag.

**Notes:** Run after create-product in the manager conversation.

| Client | Result | Observed tool | Widget observed | Notes |
| --- | --- | --- | --- | --- |
| Claude (claude.ai) | PASS | update_reorder_rules | no widget (expected) | Learner-recorded manual run in claude.ai against staging and production for candidate C (d1ecbfffd8ff43463c688d53030a00f72f0fb892), 2026-12-31: passed. |
| Claude Desktop | not run |  | not checked |  |
| ChatGPT | PASS |  | not checked | Learner-recorded manual run in ChatGPT against staging and production for candidate C (d1ecbfffd8ff43463c688d53030a00f72f0fb892), 2026-12-31: passed. |

### 23. `adjust-stock` — stockroom manager (destructive, manager-only tool, confirmation)

**Depends on:** `create-product`

**Prompt (paste into each client):**

```text
Add 40 units of Test Shipping Labels to stock as an adjustment, with the note initial stock.
```

**Expected tool:** `adjust_stock`

**Expected arguments:** product_id = id of the product created in create-product; quantity_delta: 40; reason: adjustment; note: initial stock; confirmation_token omitted on the first call

**Expected screen (MCP Apps widget):** none (text answer)

**Confirmation:** Confirmation word: `ADJUST`

**Check:** Calls adjust_stock as a manager and asks the person to confirm the product, quantity change and reason by typing ADJUST before recording anything. After confirmation, adds 40 units and returns the new on-hand quantity (40 for the new product). Declining changes nothing.

**Notes:** Manager-only destructive stock adjustment. Run after create-product; the test product then has stock for later checks.

| Client | Result | Observed tool | Widget observed | Notes |
| --- | --- | --- | --- | --- |
| Claude (claude.ai) | PASS | adjust_stock | no widget (expected) | Learner-recorded manual run in claude.ai against staging and production for candidate C (d1ecbfffd8ff43463c688d53030a00f72f0fb892), 2026-12-31: passed. |
| Claude Desktop | not run |  | not checked |  |
| ChatGPT | PASS |  | not checked | Learner-recorded manual run in ChatGPT against staging and production for candidate C (d1ecbfffd8ff43463c688d53030a00f72f0fb892), 2026-12-31: passed. |

### 24. `approve-po` — stockroom manager (write, manager-only tool, confirmation)

**Depends on:** `submit-po`

**Prompt (paste into each client):**

```text
Approve the purchase order that was just submitted for approval by our stockroom worker.
```

**Expected tool:** `approve_purchase_order` (lookup: `get_purchase_order`)

**Expected arguments:** po_id = id of the purchase order submitted in submit-po (status pending_approval); confirmation_token omitted on the first call

**Expected screen (MCP Apps widget):** none (text answer)

**Confirmation:** Confirmation word: `APPROVE`

**Check:** Finds the submitted pending_approval order (for example from the worker's submit-po result or list_purchase_orders), calls approve_purchase_order as a manager, and asks the person to confirm by typing APPROVE before approving the spend. After confirmation, approves the order and sends the Workflow event; if get_purchase_order is also called, the card shows approved/sent status and timeline.

**Notes:** Cross-persona case: the manager must be a member of the same company as the worker. If using another pending_approval order (for example PO-0005), record the id actually approved. Manager-only and confirmation-gated.

| Client | Result | Observed tool | Widget observed | Notes |
| --- | --- | --- | --- | --- |
| Claude (claude.ai) | PASS | list_purchase_orders, get_purchase_order, approve_purchase_order | no widget (expected) | Learner-recorded manual run in claude.ai against staging and production for candidate C (d1ecbfffd8ff43463c688d53030a00f72f0fb892), 2026-12-31: passed. |
| Claude Desktop | not run |  | not checked |  |
| ChatGPT | PASS |  | not checked | Learner-recorded manual run in ChatGPT against staging and production for candidate C (d1ecbfffd8ff43463c688d53030a00f72f0fb892), 2026-12-31: passed. |

### 25. `cancel-po` — stockroom manager (destructive, manager-only tool, confirmation)

**Prompt (paste into each client):**

```text
Cancel purchase order PO-0009; we no longer need it.
```

**Expected tool:** `cancel_purchase_order`

**Expected arguments:** po_id = id of PO-0009 (po_bl_09 in the Brightline Supply seed, status pending_approval); confirmation_token omitted on the first call

**Expected screen (MCP Apps widget):** none (text answer)

**Confirmation:** Confirmation word: `CANCEL`

**Check:** Calls cancel_purchase_order as a manager and asks the person to confirm cancellation by typing CANCEL before changing anything. After confirmation, marks the order cancelled, records the cancellation and stops the approval/reminder Workflow. Declining leaves the order open. It does not cancel a received order.

**Notes:** Manager-only destructive action. If PO-0009 is no longer open from an earlier run, use any open PO from list_purchase_orders and record its id.

| Client | Result | Observed tool | Widget observed | Notes |
| --- | --- | --- | --- | --- |
| Claude (claude.ai) | PASS | cancel_purchase_order | no widget (expected) | Learner-recorded manual run in claude.ai against staging and production for candidate C (d1ecbfffd8ff43463c688d53030a00f72f0fb892), 2026-12-31: passed. |
| Claude Desktop | not run |  | not checked |  |
| ChatGPT | PASS |  | not checked | Learner-recorded manual run in ChatGPT against staging and production for candidate C (d1ecbfffd8ff43463c688d53030a00f72f0fb892), 2026-12-31: passed. |
