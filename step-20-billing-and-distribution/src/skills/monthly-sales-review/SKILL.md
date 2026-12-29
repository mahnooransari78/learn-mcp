---
name: monthly-sales-review
description: Run a monthly sales review end to end — pull revenue, product, customer and order data with get_sales_kpis, get_sales_summary and list_orders, show it in the KPI card, sales chart or orders table, and write a short narrative with recommendations backed by those numbers. Company admins can also approve a finished annual report with approve_report.
metadata:
  version: "3"
---

# Monthly sales review

Use this routine when someone asks for a monthly review, a month-end recap, "how did we do
last month", or a summary for a manager or board. Work through the steps in order. Every
number in the final answer must come from a tool result in this conversation.

## When an event brought you here

If the conversation started from `order.created` or `sales.threshold_reached`, the event has
already chosen the period or the customer. Use its month as the review month (or its customer
as the subject), start at step 2, and for a threshold crossing say how far the month is past
its target before recommending anything. The event's `nextSteps` names the same tools used in
step 5.

## 1. Agree the period

- "Last month" means the previous complete calendar month, not the last 30 days. State the
  start_date and end_date you will use (YYYY-MM-DD).
- If the user names a month, use its first and last day.
- The comparison period is the month before the review month, so you can say whether sales
  went up or down.
- Call get_company_settings once for the currency and fiscal_year_start_month. Write money in
  that currency. If the fiscal year starts in a month other than January, name the fiscal
  month the review covers.

## 2. Pull totals with get_sales_summary

For a quick headline or snapshot only, call get_sales_kpis once with the review period's
start_date and end_date. It opens the KPI card with revenue, order count, average order
value, units, customers, top product and top customer; stop there instead of also opening a
chart when the user only asked for the numbers.

For a full review, call get_sales_summary three times, with the review period as start_date
and end_date unless a row below says otherwise:

| Call | What it gives you |
| --- | --- |
| `by: "month"`, start_date = first day of the **comparison** month | one row per month: `month`, `order_count`, `revenue` — enough to compute the change |
| `by: "product"`, `limit: 5` | `name`, `product_id`, `order_count`, `total_quantity`, `total_revenue` |
| `by: "customer"`, `limit: 5` | `name`, `email`, `customer_id`, `order_count`, `total_spent` |

- Revenue and totals are decimal strings. Do not re-add or re-round them; use the rows.
- The `product_id` and `customer_id` values are what list_orders needs. Never ask the user
  for an id.
- If the comparison month has no row, say there is no earlier month to compare with instead
  of inventing a trend.

## 3. Check the orders with list_orders

- Call list_orders with the review dates and `limit: 20` to see the newest orders in the
  month.
- Drill in only when a row from step 2 needs explaining: pass that `customer_id` or
  `product_id` with the same dates.
- If `has_more` is true, fetch at most one more page with `next_cursor`. Say the list is a
  sample when more orders remain.
- Use orders to explain the totals: the largest order, a customer who stopped ordering, a
  quiet week. Do not paste the table into the narrative; the widget already shows it.

## 4. Add policy context only when it matters

- If the review touches discounts, returns, credit terms or late payment, call
  search_sales_policy with a short question.
- It returns passages with a document title and line number, or `abstained: true`.
- Cite the document and line when you use a passage. If it abstains, say the policy is not
  recorded; never guess a policy number.

## 5. Let the tools choose the widget

Pick the tool by the question. The tools open their approved widgets; you do not write HTML
or name a widget yourself.

| The user wants | Call | What appears |
| --- | --- | --- |
| a quick snapshot or headline: revenue, orders, average order value, customer count, top product or customer | `get_sales_kpis` | KPI card |
| revenue, order count or spend for a period, top products, best customers | `get_sales_summary` | sales chart (bar chart) |
| individual orders, "show me the orders", what came in this week | `list_orders` | orders table with Load more |
| category mix or one customer's order history as rows | `answer_business_question` | JSON rows, no widget |
| fill in a new order themselves | `show_order_form` | order form |
| build or check a draft over several messages | `add_to_draft`, `view_draft`, `submit_draft` | order form in draft mode |
| import orders from CSV, then check rows done or failed | `bulk_import_orders`, `get_import_status` | task-status with import progress and failures |
| build or check a full-year report | `start_sales_report`, `get_report_status` | task-status with report progress and results |
| approve a finished annual report, as a company admin | `approve_report` | text confirmation, then `get_report_status` shows the published report in task-status |
| a policy point: discounts, returns, credit terms, late payment | `search_sales_policy` | text with up to 3 cited passages, no widget |
| what's new or what happened since a time | `list_recent_events` | text event list with nextSteps, no widget |

- Get `customer_id` and `product_id` from the rows `get_sales_kpis` or
  `get_sales_summary` returns; never ask the user for an id.
- Use one primary widget plus at most one supporting widget per answer, for example the KPI
  card beside the sales chart, or the sales chart plus the orders table behind it. Do not
  repeat the same widget. Supporting text answers (policy, product search, JSON rows,
  recent events) open no widget.
- A review only reads: do not call `show_order_form`, `create_order`, draft, import or
  report-start tools.
- The one exception is an explicit request to approve a finished report: call
  `get_report_status` first, and call `approve_report` only when its status is
  `awaiting_approval`. Approving is admin-only and publishes the report to the company, so
  let the tool ask the user to confirm and type the report ID back, and never approve on
  your own initiative. If it is refused, say only a company admin can approve.

## 6. Write the narrative

Keep it under about 250 words, in this shape:

1. **Headline** — one sentence: revenue for the month, order count, and the change from the
   comparison month (or "no earlier month to compare").
2. **Three drivers** — the product, customer and order that explain most of the result, each
   with its figure.
3. **Risks** — a product or customer that fell, a concentration (for example the top customer
   is a large share of revenue), or a policy limit the data reaches.
4. **Recommendations** — two or three specific actions, each tied to a row you actually saw,
   such as "call the customer whose spend fell from X to Y" or "reorder the product that sold
   out".

Rules:

- Never invent, estimate or annualise a number. If a tool did not return it, it does not go in
  the answer.
- If two results disagree, say so and use the monthly aggregate for the headline.
- If the month has no orders, say that and stop. Do not pad the review.
- Use customer names, not ids or emails, in the narrative.
- Say plainly what the data cannot tell you, for example why a customer stopped buying.

## 7. Offer one follow-up

End with a single question, such as whether to drill into a customer or compare with the same
month last year. Do not call more tools until the user answers.

`references/review-outline.md` has a fill-in outline for a written recap.
