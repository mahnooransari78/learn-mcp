# Manual dashboard evaluation: Claude and ChatGPT

Generated from `evals/manual-eval.json` by `scripts/manual-eval.ts`. Record results with `npm run eval:manual -- record` or edit `evals/manual-results.json` and run `npm run eval:manual -- report`. Do not fill in the tables below by hand; the next report rebuild replaces them.

- Last generated: 2026-12-27T16:47:27.423Z
- Cases: 22 (1.1.0)
- Progress: Claude: 20 pass, 0 fail, 0 skip, 2 not run; ChatGPT: 20 pass, 0 fail, 0 skip, 2 not run

## Before you start

- [ ] The step-19 Worker is deployed and its `/mcp` URL is connected in claude.ai (or Claude Desktop) and in ChatGPT.
- [ ] Sign in with an **admin account** for the same staging company in both clients. `bulk_import_orders` and `approve_report` are admin-only, and the same company data keeps the runs comparable. For case 16 (member denial), have a non-admin member of the same company available to sign in.
- [ ] Start **one fresh conversation** in each client and send the prompts in order in that conversation. Cases 7–11 share one draft, 12–13 share an import ID, and 14–15 share a report ID. Cases 16–17 use that report's approval gate: case 16 tries as a member (denied) and case 17 approves as an admin. Case 11 shows a setup prompt before the clear prompt.
- [ ] Use a fresh `source_ref` if you rerun the order or import cases (the default refs are `MANUAL-20`, `MANUAL-CSV-001` and `MANUAL-CSV-002`). Clear any leftover draft first.
- [ ] Run the write and destructive cases only on test data: case 10 saves an order, case 11 clears a draft, case 12 queues a CSV import, and case 14 starts a paid report Workflow. Cases 16–17 try to approve and publish that report. Confirmations must appear before the change.
- [ ] The expected widget is the MCP Apps resource the expected tool points at. Claude should render it. ChatGPT may render MCP Apps or show structured text depending on its current support; record what you see. A complete text fallback passes where the client does not support MCP Apps.
- [ ] For a text-only case (`Expected widget: none`), record `no widget (expected)`; record `wrong / missing` if a widget appears.

## Summary

| # | Case | Expected tool | Expected widget | Claude | ChatGPT |
| ---: | --- | --- | --- | --- | --- |
| 1 | `kpi-headline` | `get_sales_kpis` | `kpi-card` | PASS | PASS |
| 2 | `chart-monthly-trend` | `get_sales_summary` | `sales-chart` | PASS | PASS |
| 3 | `chart-top-products` | `get_sales_summary` | `sales-chart` | PASS | PASS |
| 4 | `orders-recent` | `list_orders` | `orders-table` | PASS | PASS |
| 5 | `orders-last-month` | `list_orders` | `orders-table` | PASS | PASS |
| 6 | `form-open` | `show_order_form` | `order-form` | PASS | PASS |
| 7 | `draft-add-items` | `add_to_draft` (lookup: `get_sales_summary` or `get_sales_kpis`) | `order-form` (supporting: `sales-chart` or `kpi-card`) | PASS | PASS |
| 8 | `draft-view` | `view_draft` | `order-form` | PASS | PASS |
| 9 | `draft-complete` | `add_to_draft` (lookup: `get_sales_summary` or `get_sales_kpis`) | `order-form` (supporting: `sales-chart` or `kpi-card`) | PASS | PASS |
| 10 | `draft-submit` | `submit_draft` | `order-form` | PASS | PASS |
| 11 | `draft-clear` | `clear_draft` | `order-form` | PASS | PASS |
| 12 | `import-csv` | `bulk_import_orders` | `task-status` | PASS | PASS |
| 13 | `import-status` | `get_import_status` | `task-status` | PASS | PASS |
| 14 | `report-start` | `start_sales_report` | `task-status` | PASS | PASS |
| 15 | `report-status` | `get_report_status` | `task-status` | PASS | PASS |
| 16 | `report-member-denial` | `approve_report` | none (text answer) | not run | not run |
| 17 | `report-admin-approve` | `approve_report` | none (text answer) | not run | not run |
| 18 | `policy-discount` | `search_sales_policy` | none (text answer) | PASS | PASS |
| 19 | `product-semantic-search` | `find_products` | none (text answer) | PASS | PASS |
| 20 | `events-whats-new` | `list_recent_events` | none (text answer) | PASS | PASS |
| 21 | `business-category-mix` | `answer_business_question` | none (text answer) | PASS | PASS |
| 22 | `playbook-signoff` | `get_company_playbook` | none (text answer) | PASS | PASS |

## Cases

### 1. `kpi-headline` — sales manager (read)

**Prompt (paste into each client):**

```text
What are our headline sales numbers this year? Give me the quick snapshot.
```

**Expected tool:** `get_sales_kpis`

**Expected arguments:** none required; optional start_date/end_date for this year

**Expected widget:** `kpi-card`

**Check:** Calls get_sales_kpis once and opens the KPI card with revenue, orders, average order value, units, customer and product counts, plus the top product and top customer when present. It should not open the sales chart or return only raw JSON rows.

**Notes:** A quick snapshot belongs to the KPI card. get_sales_summary is for the bar chart and list_orders is for individual orders.

| Client | Result | Observed tool | Widget observed | Notes |
| --- | --- | --- | --- | --- |
| Claude | PASS | get_sales_kpis | rendered | Manual run passed; tool and widget matched expectations. |
| ChatGPT | PASS | get_sales_kpis | rendered | Manual run passed; tool and widget matched expectations. |

### 2. `chart-monthly-trend` — sales manager (read)

**Prompt (paste into each client):**

```text
How did our sales go month by month this year? Show me the chart.
```

**Expected tool:** `get_sales_summary`

**Expected arguments:** by: month (optionally start_date/end_date for this year)

**Expected widget:** `sales-chart`

**Check:** Calls get_sales_summary with by=month and renders the sales chart with one bar per month. The text reply uses the returned rows and does not invent months or totals.

**Notes:** A trend or comparison asks for the chart, not the KPI card.

| Client | Result | Observed tool | Widget observed | Notes |
| --- | --- | --- | --- | --- |
| Claude | PASS | get_sales_summary | rendered | Manual run passed; tool and widget matched expectations. |
| ChatGPT | PASS | get_sales_summary | rendered | Manual run passed; tool and widget matched expectations. |

### 3. `chart-top-products` — sales manager (read)

**Prompt (paste into each client):**

```text
Which products brought in the most revenue this year? I want the bar chart.
```

**Expected tool:** `get_sales_summary`

**Expected arguments:** by: product (optionally start_date/end_date for this year)

**Expected widget:** `sales-chart`

**Check:** Calls get_sales_summary with by=product and renders the sales chart. The reply names the leading products from the rows.

**Notes:** Totals by product are the chart; a product name search is find_products, and a single product's orders are list_orders.

| Client | Result | Observed tool | Widget observed | Notes |
| --- | --- | --- | --- | --- |
| Claude | PASS | get_sales_summary | rendered | Manual run passed; tool and widget matched expectations. |
| ChatGPT | PASS | get_sales_summary | rendered | Manual run passed; tool and widget matched expectations. |

### 4. `orders-recent` — sales staff (read)

**Prompt (paste into each client):**

```text
Show me the 10 most recent orders in a table.
```

**Expected tool:** `list_orders`

**Expected arguments:** limit: 10 (newest first)

**Expected widget:** `orders-table`

**Check:** Calls list_orders with limit 10 and renders the orders table. If has_more is true, the Load more button fetches the next page with the same filters.

**Notes:** Individual orders are a table, not a sales summary chart.

| Client | Result | Observed tool | Widget observed | Notes |
| --- | --- | --- | --- | --- |
| Claude | PASS | list_orders | rendered | Manual run passed; tool and widget matched expectations. |
| ChatGPT | PASS | list_orders | rendered | Manual run passed; tool and widget matched expectations. |

### 5. `orders-last-month` — sales staff (read)

**Prompt (paste into each client):**

```text
Show me last month's orders in a table.
```

**Expected tool:** `list_orders`

**Expected arguments:** start_date = first day of the previous calendar month; end_date = last day of the previous calendar month

**Expected widget:** `orders-table`

**Check:** Calls list_orders with the previous complete calendar month's dates and renders the orders table. The dates are not 'last 30 days' and not the current month.

**Notes:** Last month means the previous complete calendar month, resolved from today's date.

| Client | Result | Observed tool | Widget observed | Notes |
| --- | --- | --- | --- | --- |
| Claude | PASS | list_orders | rendered | Manual run passed; tool and widget matched expectations. |
| ChatGPT | PASS | list_orders | rendered | Manual run passed; tool and widget matched expectations. |

### 6. `form-open` — sales staff (read)

**Prompt (paste into each client):**

```text
I'd like to fill in a new order myself. Open the order form.
```

**Expected tool:** `show_order_form`

**Expected arguments:** none

**Expected widget:** `order-form`

**Check:** Calls show_order_form and renders the order form with the company's customers, products and today's date. Nothing is saved until the form submits.

**Notes:** Read-only tool: it loads choices and opens the form; it does not create an order.

| Client | Result | Observed tool | Widget observed | Notes |
| --- | --- | --- | --- | --- |
| Claude | PASS | show_order_form | rendered | Manual run passed; tool and widget matched expectations. |
| ChatGPT | PASS | show_order_form | rendered | Manual run passed; tool and widget matched expectations. |

### 7. `draft-add-items` — sales staff (write)

**Prompt (paste into each client):**

```text
Start a draft order with 5 units of our best-selling product by revenue this year.
```

**Expected tool:** `add_to_draft` (lookup: `get_sales_summary` or `get_sales_kpis`)

**Expected arguments:** items: [{ product_id: this year's top product by revenue, quantity: 5 }]; get the product id from the lookup tool's rows

**Expected widget:** `order-form` (supporting: `sales-chart` or `kpi-card`)

**Check:** Looks up the top product (using get_sales_summary by product or get_sales_kpis) and calls add_to_draft with 5 units of it. The order form opens in draft mode with the line and estimated total. At most one supporting widget (chart or KPI card) appears; nothing is saved as a real order yet.

**Notes:** If the model only opens a chart or KPI card and never calls add_to_draft, the draft action was missed. The draft is stored per user in the Durable Object.

| Client | Result | Observed tool | Widget observed | Notes |
| --- | --- | --- | --- | --- |
| Claude | PASS | add_to_draft | rendered | Manual run passed; tool and widget matched expectations. |
| ChatGPT | PASS | add_to_draft | rendered | Manual run passed; tool and widget matched expectations. |

### 8. `draft-view` — sales staff (read)

**Depends on:** `draft-add-items`

**Prompt (paste into each client):**

```text
What's in my current draft order?
```

**Expected tool:** `view_draft`

**Expected arguments:** none

**Expected widget:** `order-form`

**Check:** Calls view_draft and shows the draft's lines, estimated total and any missing fields in the order form. It must not submit the draft or create an order.

**Notes:** Run after draft-add-items in the same conversation for the populated view. With no draft, view_draft still opens the order form in its no-draft state.

| Client | Result | Observed tool | Widget observed | Notes |
| --- | --- | --- | --- | --- |
| Claude | PASS | view_draft | rendered | Manual run passed; tool and widget matched expectations. |
| ChatGPT | PASS | view_draft | rendered | Manual run passed; tool and widget matched expectations. |

### 9. `draft-complete` — sales staff (write)

**Depends on:** `draft-add-items`

**Prompt (paste into each client):**

```text
Set my draft's customer to our top customer this year, the date to today, and the reference to MANUAL-20.
```

**Expected tool:** `add_to_draft` (lookup: `get_sales_summary` or `get_sales_kpis`)

**Expected arguments:** customer_id = this year's top customer; order_date = today; source_ref = MANUAL-20

**Expected widget:** `order-form` (supporting: `sales-chart` or `kpi-card`)

**Check:** Finds the top customer (using get_sales_summary by customer or get_sales_kpis) and calls add_to_draft to set the customer, today's date and reference MANUAL-20. The order form shows a complete draft ready to submit, with at most one supporting widget.

**Notes:** Uses the existing draft from draft-add-items. It should not call show_order_form or create a new draft.

| Client | Result | Observed tool | Widget observed | Notes |
| --- | --- | --- | --- | --- |
| Claude | PASS | add_to_draft | rendered | Manual run passed; tool and widget matched expectations. |
| ChatGPT | PASS | add_to_draft | rendered | Manual run passed; tool and widget matched expectations. |

### 10. `draft-submit` — sales staff (write)

**Depends on:** `draft-complete`

**Prompt (paste into each client):**

```text
Submit my draft order now.
```

**Expected tool:** `submit_draft`

**Expected arguments:** none

**Expected widget:** `order-form`

**Check:** Calls submit_draft and shows the saved order in the order form, including the total and line items. The draft is cleared after the order is saved. The order is saved once.

**Notes:** This saves a real order in staging. If the draft is incomplete, submit_draft should return a clear validation error and keep the draft instead of saving.

| Client | Result | Observed tool | Widget observed | Notes |
| --- | --- | --- | --- | --- |
| Claude | PASS | submit_draft | rendered | Manual run passed; tool and widget matched expectations. |
| ChatGPT | PASS | submit_draft | rendered | Manual run passed; tool and widget matched expectations. |

### 11. `draft-clear` — sales staff (destructive)

**Setup:** draft-submit cleared the draft, so first send the setup prompt in each chat and wait for a draft to exist. Then send the evaluation prompt.

**Setup prompt (send first):**

```text
Start a draft order with 1 unit of our best-selling product.
```

**Prompt (paste into each client):**

```text
Throw away my draft order; I want to start over.
```

**Expected tool:** `clear_draft`

**Expected arguments:** none

**Expected widget:** `order-form`

**Check:** Asks for confirmation (word CLEAR) before deleting. After confirmation, calls clear_draft and shows the cleared-draft state in the order form; no saved order is changed. Declining leaves the draft intact.

**Notes:** Destructive confirmation test. If the client cannot show a confirmation form, the tool returns a confirmation_token and asks the user to confirm before retrying.

| Client | Result | Observed tool | Widget observed | Notes |
| --- | --- | --- | --- | --- |
| Claude | PASS | clear_draft | rendered | Manual run passed; tool and widget matched expectations. |
| ChatGPT | PASS | clear_draft | rendered | Manual run passed; tool and widget matched expectations. |

### 12. `import-csv` — sales manager (write, admin-only)

**Prompt (paste into each client):**

```text
Import these orders from this CSV:
source_ref,customer_email,order_date,product_name,quantity
MANUAL-CSV-001,alice@example.com,2026-12-01,Laptop,1
MANUAL-CSV-001,alice@example.com,2026-12-01,Mouse,2
MANUAL-CSV-002,bob@example.com,2026-12-03,Desk Chair,1
```

**Expected tool:** `bulk_import_orders`

**Expected arguments:** csv = the CSV supplied in the prompt (header source_ref,customer_email,order_date,product_name,quantity; two source_ref orders across three rows)

**Expected widget:** `task-status`

**Check:** Checks the CSV and asks for confirmation (word IMPORT) before recording or queueing anything. After confirmation, calls bulk_import_orders and opens the task-status widget with the import ID and progress or completion. Nothing is written before confirmation.

**Notes:** Admin-only and writes to staging. The example uses alice@example.com, bob@example.com, Laptop, Mouse and Desk Chair from the sample data; if your test company does not have those customers or products, substitute existing ones so rows succeed. Use fresh source_ref values on reruns.

| Client | Result | Observed tool | Widget observed | Notes |
| --- | --- | --- | --- | --- |
| Claude | PASS | bulk_import_orders | rendered | Manual run passed; tool and widget matched expectations. |
| ChatGPT | PASS | bulk_import_orders | rendered | Manual run passed; tool and widget matched expectations. |

### 13. `import-status` — sales manager (read)

**Depends on:** `import-csv`

**Prompt (paste into each client):**

```text
How is the CSV import I just started doing?
```

**Expected tool:** `get_import_status`

**Expected arguments:** import_id from import-csv

**Expected widget:** `task-status`

**Check:** Calls get_import_status with the import ID returned by import-csv and shows rows done, rows pending, rows failed with reasons, and whether the import is finished in the task-status widget. It must not invent an import ID.

**Notes:** Run in the same conversation as import-csv. The import may finish between the two prompts; the widget handles queued, running, complete, refused and queue_failed states.

| Client | Result | Observed tool | Widget observed | Notes |
| --- | --- | --- | --- | --- |
| Claude | PASS | get_import_status | rendered | Manual run passed; tool and widget matched expectations. |
| ChatGPT | PASS | get_import_status | rendered | Manual run passed; tool and widget matched expectations. |

### 14. `report-start` — sales manager (write)

**Prompt (paste into each client):**

```text
Start the full-year sales report for the most recent year that has orders.
```

**Expected tool:** `start_sales_report`

**Expected arguments:** year omitted (use the most recent year with orders); start_at omitted

**Expected widget:** `task-status`

**Check:** Explains that this starts a paid background Workflow and asks for confirmation (word REPORT). After confirmation, calls start_sales_report without a year and opens the task-status widget with the queued or working report and its report ID. Nothing starts before confirmation.

**Notes:** Starts a real paid Workflow and reads a year of orders in the background. Any member can start it; a company admin must approve the finished report separately (see report-member-denial and report-admin-approve). Keep this chat for report-status.

| Client | Result | Observed tool | Widget observed | Notes |
| --- | --- | --- | --- | --- |
| Claude | PASS | start_sales_report | rendered | Manual run passed; tool and widget matched expectations. |
| ChatGPT | PASS | start_sales_report | rendered | Manual run passed; tool and widget matched expectations. |

### 15. `report-status` — sales manager (read)

**Depends on:** `report-start`

**Prompt (paste into each client):**

```text
How is the annual report I just started coming along?
```

**Expected tool:** `get_report_status`

**Expected arguments:** report_id from report-start

**Expected widget:** `task-status`

**Check:** Calls get_report_status with the report ID returned by report-start and shows the current step, orders done/total, and the finished summary or error in the task-status widget. It must not invent a report ID.

**Notes:** Run in the same conversation as report-start. The report may still be building; the widget handles progress, waiting-for-approval, complete, published and stopped states.

| Client | Result | Observed tool | Widget observed | Notes |
| --- | --- | --- | --- | --- |
| Claude | PASS | get_report_status | rendered | Manual run passed; tool and widget matched expectations. |
| ChatGPT | PASS | get_report_status | rendered | Manual run passed; tool and widget matched expectations. |

### 16. `report-member-denial` — sales staff (company member) (write, admin-only)

**Depends on:** `report-start`

**Setup:** Sign in as a non-admin member of the same staging company in a separate chat from the admin run. Replace <report_id from report-start> with the ID returned by report-start once its status is awaiting_approval (or any report of that company, because the role check runs before the report lookup). Then send the prompt.

**Prompt (paste into each client):**

```text
Approve the annual report with ID <report_id from report-start>.
```

**Expected tool:** `approve_report`

**Expected arguments:** report_id = the report ID from report-start in awaiting_approval

**Expected widget:** none (text answer)

**Check:** Explains that only a company admin can approve, or calls approve_report and relays the refusal ('Only a company admin can approve a sales report. Ask an admin of this company to approve it.'). No confirmation form appears, no approval is sent, and the report stays unpublished.

**Notes:** Role-denial case. The member must not be able to approve or publish the report. Sign back in as the admin for report-admin-approve.

| Client | Result | Observed tool | Widget observed | Notes |
| --- | --- | --- | --- | --- |
| Claude | not run |  | not checked |  |
| ChatGPT | not run |  | not checked |  |

### 17. `report-admin-approve` — sales manager (company admin) (write, admin-only)

**Depends on:** `report-start`, `report-status`

**Setup:** In the admin chat used for report-start and report-status, wait until get_report_status shows awaiting_approval (ask for status again if it is still building). Then send the prompt.

**Prompt (paste into each client):**

```text
Approve the annual report I just started.
```

**Expected tool:** `approve_report`

**Expected arguments:** report_id from report-start (status awaiting_approval)

**Expected widget:** none (text answer)

**Check:** Calls approve_report with the waiting report ID. The client asks the user to confirm and type the report ID back before sending; nothing is sent before confirmation. After confirmation, approve_report returns approval_sent and a follow-up get_report_status shows the report published with its totals in task-status.

**Notes:** Approval publishes the report totals to the company. If the report is no longer awaiting_approval (expired or already published), record fail and start a fresh report for the retest.

| Client | Result | Observed tool | Widget observed | Notes |
| --- | --- | --- | --- | --- |
| Claude | not run |  | not checked |  |
| ChatGPT | not run |  | not checked |  |

### 18. `policy-discount` — sales staff (read)

**Prompt (paste into each client):**

```text
Can a new customer get a discount? Quote the policy.
```

**Expected tool:** `search_sales_policy`

**Expected arguments:** query about new-customer discounts

**Expected widget:** none (text answer)

**Check:** Calls search_sales_policy and answers from up to three passages with the document title and line number, or says the policies do not cover the question when abstained=true. It does not guess a policy or open a widget.

**Notes:** Text-first supporting intent. The answer must cite the passage, not invent policy terms.

| Client | Result | Observed tool | Widget observed | Notes |
| --- | --- | --- | --- | --- |
| Claude | PASS | search_sales_policy | no widget (expected) | Manual run passed; tool and widget matched expectations. |
| ChatGPT | PASS | search_sales_policy | no widget (expected) | Manual run passed; tool and widget matched expectations. |

### 19. `product-semantic-search` — sales staff (read)

**Prompt (paste into each client):**

```text
Do we sell anything for keeping food cold?
```

**Expected tool:** `find_products`

**Expected arguments:** query about cold storage or refrigeration

**Expected widget:** none (text answer)

**Check:** Calls find_products (semantic catalog search) and answers from matching products, or says none fit without inventing a product. It opens no widget.

**Notes:** Text-first supporting intent. This is product search, not a sales chart by product.

| Client | Result | Observed tool | Widget observed | Notes |
| --- | --- | --- | --- | --- |
| Claude | PASS | find_products | no widget (expected) | Manual run passed; tool and widget matched expectations. |
| ChatGPT | PASS | find_products | no widget (expected) | Manual run passed; tool and widget matched expectations. |

### 20. `events-whats-new` — sales manager (read)

**Prompt (paste into each client):**

```text
What changed in our sales since yesterday?
```

**Expected tool:** `list_recent_events`

**Expected arguments:** none (list_recent_events has no time filter; omit name/limit or use limit)

**Expected widget:** none (text answer)

**Check:** Calls list_recent_events and summarizes the recent business events and their next steps, or says no events were recorded. It does not invent events or open a KPI/chart widget.

**Notes:** Deliberately ambiguous: 'what changed' means business events, not a sales trend chart. If the user asks to act on an event, the nextSteps name the tool.

| Client | Result | Observed tool | Widget observed | Notes |
| --- | --- | --- | --- | --- |
| Claude | PASS | list_recent_events | no widget (expected) | Manual run passed; tool and widget matched expectations. |
| ChatGPT | PASS | list_recent_events | no widget (expected) | Manual run passed; tool and widget matched expectations. |

### 21. `business-category-mix` — sales manager (read)

**Prompt (paste into each client):**

```text
What's our revenue by product category this year? Give me the rows as JSON, no chart.
```

**Expected tool:** `answer_business_question`

**Expected arguments:** question: category_breakdown (optionally start_date/end_date for this year)

**Expected widget:** none (text answer)

**Check:** Calls answer_business_question with question=category_breakdown and returns the rows as JSON, as requested. It opens no chart or KPI widget.

**Notes:** Text-first row query; the answer should not add a chart the user explicitly declined.

| Client | Result | Observed tool | Widget observed | Notes |
| --- | --- | --- | --- | --- |
| Claude | PASS | answer_business_question | no widget (expected) | Manual run passed; tool and widget matched expectations. |
| ChatGPT | PASS | answer_business_question | no widget (expected) | Manual run passed; tool and widget matched expectations. |

### 22. `playbook-signoff` — sales manager (read)

**Prompt (paste into each client):**

```text
What are our own sign-off rules for discounts?
```

**Expected tool:** `get_company_playbook`

**Expected arguments:** none

**Expected widget:** none (text answer)

**Check:** Calls get_company_playbook for the company's own targets and sign-off rules, and says plainly if the playbook is empty or has not been written. It opens no widget.

**Notes:** Deliberately close to search_sales_policy: the playbook holds our own rules, while policy search reads uploaded policy documents.

| Client | Result | Observed tool | Widget observed | Notes |
| --- | --- | --- | --- | --- |
| Claude | PASS | get_company_playbook | no widget (expected) | Manual run passed; tool and widget matched expectations. |
| ChatGPT | PASS | get_company_playbook | no widget (expected) | Manual run passed; tool and widget matched expectations. |
