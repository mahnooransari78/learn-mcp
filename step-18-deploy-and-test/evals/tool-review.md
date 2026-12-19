# Whole-tool-set review

The eval set is built to make the confusing pairs show up. This page steps back from single cases and looks at all 31 tools: where they overlap, where the names mislead, and what to change. Each proposal is a decision for you: read it, run the two cases it names, then tick a decision in the table. Proposal 1a has been applied (see the Decisions table).

Tool descriptions are prompts. A model that picks the wrong tool is usually reading a description that sounds like another tool, or a name that promises more than the tool does.

## What the 30 cases already exercise

| Cluster | Cases | What the pair is testing |
| --- | --- | --- |
| Sales figures vs raw rows | 1, 2, 3, 16 | chart total vs table of orders vs a single number with no chart |
| Making an order | 4, 5, 6, 7, 8, 9 | direct create vs form vs draft vs submit vs clear |
| Background jobs | 10, 11, 12, 13, 14 | import vs report, and status polling for each |
| History | 15, 26 | business events vs tool-call audit |
| Company context | 19, 20, 27 | settings vs playbook vs which company am I in |
| Semantic lookup | 17, 18 | policy passages vs product descriptions |
| Operator aids | 30 | schema introspection, which no sales person asks for |

## The clusters, and what is wrong with each

### 1. Three ways to see sales figures

`get_sales_summary` (bar chart), `answer_business_question` (JSON rows) and `list_orders` (table) are all reasonable, but `answer_business_question`'s catalogue repeated most of what the other two do. **Applied:** the overlapping values were removed from the tool enum, and `get_sales_summary` and `list_orders` now lead their descriptions with when to use them.

| Removed from `answer_business_question` | Now answered by |
| --- | --- |
| `monthly_revenue`, `orders_by_month` | `get_sales_summary` `by: month` |
| `top_products`, `product_sales_count` | `get_sales_summary` `by: product` |
| `best_customers` | `get_sales_summary` `by: customer` |
| `recent_orders` | `list_orders` |

Only `category_breakdown`, `customer_purchase_history`, `avg_order_value` and `customer_count` are not covered elsewhere, and they are the four values the tool now accepts. `best_customers` also had a chart equivalent (`by: customer`), so it was removed under the same rule. The redundancy was the point of case 16: asked for "just the number, no chart", the model should pick the JSON tool. But a model reading a nine-item catalogue may pick it for a chart request too.

**Proposal 1a (applied).** The catalogue was trimmed to the four uncovered questions, and the description keeps the line: "For totals by month, product or customer use `get_sales_summary`; for individual orders use `list_orders`." This makes the tool a complement instead of a competitor.

**Proposal 1b.** Rename `answer_business_question` to `run_sales_query`. The current name promises every business question, including ones the chart and table tools answer better. A narrower name costs a rename in the eval case, the step README and any notes.

**Do nothing** if you want the JSON path to stay the general fallback for clients without widgets. In that case still add the "use `get_sales_summary` for a chart" line.

### 2. Six tools that end in an order

`create_order`, `submit_draft`, `show_order_form`, `add_to_draft`, `view_draft`, `clear_draft`. Each is clear alone; together the model has to choose. Two specific risks:

- **`create_order` vs `submit_draft`.** Both save a real order with the same validation. If the user has a draft, `create_order` silently ignores it; if the user has no draft, `submit_draft` fails. The descriptions explain the mechanics but not which to choose.
- **`add_to_draft` also updates the header** (customer, date, reference). The name says "add", so a model may not use it to change the customer.

**Proposal 2a.** Rename `add_to_draft` → `update_draft`. The description already covers both jobs; the name should too.

**Proposal 2b.** Add a choosing line to both descriptions: `create_order` — "If the user is building an order over several messages, use `add_to_draft` and then `submit_draft` instead." `submit_draft` — "Only when the user asks to submit the draft; otherwise create the order directly."

**Proposal 2c.** Leave `show_order_form` as the only `show_` tool, and keep its line "use when the person wants to fill it in themselves". Case 5 already checks it.

### 3. Two background jobs, two status tools

`start_sales_report` / `get_report_status` / `approve_report` and `bulk_import_orders` / `get_import_status` are two different jobs that share a shape. `get_import_status` and `get_report_status` are easy to confuse, and `start_sales_report` sounds like the chart tool.

**Proposal 3a.** Rename to `get_order_import_status` and `get_sales_report_status`, or keep the names and make each description's first sentence name its parent tool. (The first is clearer; the second is a smaller change.)

**Proposal 3b.** Start `start_sales_report` with the distinction: "Use for a full-year report the company keeps, not for a quick chart: for totals by month, product or customer use `get_sales_summary`." It also starts a paid Workflow, which the model should know before calling it.

**Proposal 3c.** Keep `approve_report` separate. It is an admin approval, not a read.

### 4. Two histories

`list_recent_events` (business events: an order was saved, a target was passed) and `list_audit_log` (tool calls and their outcome) are both "what happened". Cases 15 and 26 are deliberately close.

**Proposal 4a.** Rename `list_audit_log` → `list_tool_activity`, and lead with "Admin-only. Tool calls, not business events: for orders and targets use `list_recent_events`." "Audit log" sounds like the place to look for business history.

**Proposal 4b.** If you keep the name, add the same cross-reference line and keep the eval pair.

### 5. Company context: four reads that sound alike

`get_company_settings`, `get_company_playbook`, `search_sales_policy` and `list_my_companies` all answer "tell me about us". They are genuinely different (settings values, our own rules text, the shared policy with citations, the current connection) but their first lines do not say so.

**Proposal 5a.** Do not merge. Merging settings and playbook would break their separate caches, write tools and the company-playbook skill, for little gain.

**Proposal 5b.** Add one "not this" line to each: settings — "for our own discount sign-off rules, use `get_company_playbook`"; playbook — "for the shared policy passages, use `search_sales_policy`"; policy — "for the company's own rules, use `get_company_playbook`".

**Proposal 5c.** Rename `list_my_companies` → `get_current_company`. The server binds one company per connection; the plural name suggests a list and a switch that do not exist. Case 27's prompt already says "Which company am I connected to?".

### 6. Operator aids in the client toolset

`describe_schema`, `compare_designs` and `embed_products` are maintenance and teaching tools, not things a sales manager asks for. They are admin-gated or harmless, but they widen the tool set the model chooses from, and `describe_schema` exposes internal schema names.

**Proposal 6a.** Remove `compare_designs` and `embed_products` from the client toolset (and from this step's eval set, where they are already excluded). `compare_designs` belongs to the step 5 lesson, and `embed_products` should run as a scheduled job or a one-off script, not as a model choice.

**Proposal 6b.** Keep `describe_schema` but rename it `debug_describe_schema` and mark it "operator only" in the description, or gate it behind a `DEBUG_TOOLS` var so it is absent in production.

**Proposal 6c.** If you keep all three, accept that the tool review records them as accepted exceptions, and leave case 30 as the check that the model only reaches `describe_schema` for a schema question.

### 7. Metadata consistency

Four tools have `annotations.title` but no top-level `title`: `search_sales_policy`, `find_products`, `add_policy_document`, `embed_products`. The other 27 have both. Clients that show a title fall back to the raw name for these four.

**Proposal 7a.** Add the missing top-level `title` values so every tool has the same shape. This is a small, safe fix with no effect on choice.

## Decisions

Tick one box per row. "Run the pair" means run those cases before and after with `npm run evals -- --only <ids>` (choice-only is enough for a description change) and check nothing else moved.

| # | Proposal | Type | Cases to re-run | Decision | Notes |
| --- | --- | --- | --- | --- | --- |
| 1a | Trim `answer_business_question` catalogue to four questions and cross-reference the chart/table tools | description | 1, 2, 16 | ☑ yes ☐ no | Applied; also removed `best_customers` (covered by `get_sales_summary` by customer). `get_sales_summary` and `list_orders` descriptions now lead with when to use them. |
| 1b | Rename `answer_business_question` → `run_sales_query` | rename | 16 | ☐ yes ☐ no | Breaks saved prompts and step docs |
| 2a | Rename `add_to_draft` → `update_draft` | rename | 6 | ☐ yes ☐ no | |
| 2b | Add create-vs-draft choosing lines to `create_order` and `submit_draft` | description | 4, 8 | ☐ yes ☐ no | |
| 3a | Rename the two status tools (`get_order_import_status`, `get_sales_report_status`) | rename | 11, 13 | ☐ yes ☐ no | Or only add "parent tool" first lines |
| 3b | Lead `start_sales_report` with "not a quick chart; starts a paid Workflow" | description | 12 | ☐ yes ☐ no | |
| 4a | Rename `list_audit_log` → `list_tool_activity` and cross-reference events | rename + description | 15, 26 | ☐ yes ☐ no | |
| 5b | Add "not this" cross-references to settings, playbook and policy reads | description | 17, 19, 20 | ☐ yes ☐ no | |
| 5c | Rename `list_my_companies` → `get_current_company` | rename | 27 | ☐ yes ☐ no | |
| 6a | Remove `compare_designs` and `embed_products` from the client toolset | removal | none (not in the set) | ☐ yes ☐ no | Keeps the step 5 / step 8 lessons; move them to a script |
| 6b | Gate `describe_schema` behind `DEBUG_TOOLS` or rename `debug_describe_schema` | removal or rename | 30 | ☐ yes ☐ no | |
| 7a | Add the missing top-level `title` to the four semantic tools | metadata | none | ☐ yes ☐ no | Safe with any choice |

## If you approve a change

1. Change the tool registration in `src/server.ts` (and the widget mapping in `src/ui/widgets.ts` if a name is used there).
2. Update the case in `evals/tool-choice.json` if a tool or argument name changed.
3. Run the named cases: `npm run evals -- --part choice --only <ids>`.
4. Run `npm run typecheck` and `npm run test:worker`, because tests call tools by name.
5. Refresh the snapshot: `npm run evals -- --save-tools evals/tools.snapshot.json --dry-run`.
6. Record what you changed and why in `NOTES.md` for the step. Do not edit the step `README.md`.
