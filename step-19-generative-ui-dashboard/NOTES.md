https://learn-mcp-step-19.learn-mcp-steps.workers.dev/mcp

# Step 19: Generative UI Dashboard — notes

## What I built

I turned the sales server into an intent-driven dashboard with five composable MCP Apps
widgets: `kpi-card`, `sales-chart`, `orders-table`, `order-form` and `task-status`. The tools
point at their widget through `_meta.ui.resourceUri`, and the `monthly-sales-review` skill
maps what the user asks for to the right tool and widget. The model chooses the screen; the
server supplies the data and the approved parts.

The widget library is deliberately small. Read-only questions open one primary widget (and at
most one supporting widget), stateful draft orders reuse the same `order-form` in different
modes, and imports and annual reports share `task-status`. Text-first questions stay text: no
widget is the right answer for policy search, semantic product search, recent events, raw
JSON rows and the company playbook.

## How I evaluated it

I ran the original 20-prompt manual evaluation in `evals/manual-eval.json` in both
claude.ai and ChatGPT against the staging company. The recorded results are in
`evals/manual-results.json` and `evals/manual-pass.md`. Two report-approval cases
(`report-member-denial` and `report-admin-approve`) were added afterwards and remain
`not_run` until recorded in both clients.

- **20/20 passed in Claude and 20/20 passed in ChatGPT for the original 20 prompts.**
- 15 prompts rendered the expected widget (cases 1–15), and the five text-only prompts
  (cases 18–22) correctly opened no widget.
- The real-client pass was needed because the automated API evals cannot see MCP Apps
  widgets, confirmations or how a client blends the server instructions with its own prompt.
- The automated `tool-choice.json` set (31 cases) and the read-only connector cases cover
  tool and argument selection; the manual pass is where the widgets were verified.

## Where generative UI worked well

### 1. Read-only questions mapped cleanly to a small set of widgets

The first six cases were the clearest wins. The same user intent, phrased naturally, landed
on the expected tool and widget every time in both clients:

- "headline sales numbers" → `get_sales_kpis` → `kpi-card`
- "month by month this year" → `get_sales_summary(by: month)` → `sales-chart`
- "which products brought in the most revenue" → `get_sales_summary(by: product)` → `sales-chart`
- "10 most recent orders" / "last month's orders" → `list_orders` → `orders-table`

One tool (`get_sales_summary`) serves month, product and customer views because the model
fills the `by` argument, and the widget renders whatever grouping comes back. That is the
composable-widget idea working: I did not need three separate widgets or a menu for each
view. The wording in `widgets/widgets.json` did real work here: each description says when
to use that widget *and* when to use its neighbour instead, which kept the model from opening
a chart when the user wanted a table or a single number.

### 2. Stateful work reused one widget across a whole conversation

The draft-order flow (cases 7–11: add items, view, complete, submit, clear) stayed on
`order-form` throughout, with the widget showing the per-user draft from the Durable Object.
The model could chain a lookup (`get_sales_kpis` / `get_sales_summary`) with an action
(`add_to_draft`) in one request, and it kept the supporting widget to at most one alongside
the form. Using the same form for "empty", "draft", "submitted" and "cleared" states meant
fewer widgets and a consistent screen.

### 3. One status widget covered unrelated background jobs

CSV imports (cases 12–13) and annual reports (cases 14–15) have different tools, queues and
Workflows behind them, but both surface through `task-status`. The model only had to pick
start-vs-check tools; the widget handled queued, running, complete, waiting-for-approval,
published, stopped and failed states. That made long-running work feel like a natural chat
follow-up ("how is the import I just started doing?") without designing a separate UI per
job type.

### 4. Deciding *not* to show a widget worked

The five text-only prompts (cases 18–22) passed as text-only answers in both clients. Policy
search, product search, recent events, raw category rows asked for as JSON and the company
playbook all stayed conversational. Case 21 explicitly said "no chart", and the model
respected it. This matters
because a fixed dashboard would have forced those into a panel; here the right interface for
some intents is no widget at all, and the eval set treated that as a first-class outcome.

### 5. Both clients rendered the widgets

All 15 widget cases rendered in Claude and in ChatGPT, not just the text fallback. Keeping
the payloads standard MCP Apps and server-driven (no client-specific APIs) paid off: the same
server worked in both clients without a fork.

## Where a fixed UI would have been better

### 1. Detailed form entry and editing

An `order-form` in chat is good for "start a draft with 5 units of our best-selling product"
because the model resolves the product. It is slower for fine-grained entry: picking a
customer from a long list, setting dates, editing line quantities, fixing a validation
error, or completing several fields. A fixed order screen with dropdowns, a date picker,
inline totals and validation is faster, more predictable and easier to audit. In the manual
pass, cases 9–10 needed the model to resolve "top customer this year" and "today" into IDs
and dates before the form was complete; a fixed form would not ask the model to guess those
mappings at all.

### 2. Destructive and costly actions as chat confirmations

Clearing a draft, importing a CSV and starting a paid report correctly require
confirmations (words `CLEAR`, `IMPORT`, `REPORT` or an elicitation form). The confirmation
logic is good governance, but in daily use a fixed UI would present these as buttons with
clear consequences and a visible result. Typing a confirmation word into chat is clunkier
than clicking "Delete draft" or "Run report" in a screen that already shows the target.

### 3. Monitoring long-running work

`task-status` shows one job's snapshot per tool call. To see progress change, the user has
to ask again, and there is no persistent list of past imports or reports to revisit. A fixed
"Jobs" or "Reports" page with live progress, history, failed-row download and retry buttons
would be better for operators. Generative UI is good at *starting* the job from intent; it
is not a replacement for a job console.

### 4. At-a-glance monitoring and comparing views

The skill limits an answer to one primary widget plus at most one supporting widget. A sales
manager who wants revenue, trend, top products and recent orders together would need several
prompts and scrolls. That is exactly where a fixed dashboard wins: a stable layout showing
several panels side by side, saved for the next visit. Generative UI is intent-driven and
ephemeral; a fixed dashboard is better for habitual, repeated monitoring.

### 5. Dense tables and exports

`orders-table` is paged for chat, which keeps the payload small and the answer readable, but
it is not a spreadsheet. Sorting by column, complex filters, bulk selection, exporting CSV
and scanning many rows are fixed-UI tasks. Case 21 ("give me the rows as JSON, no chart") is
another export-style request that a fixed reporting view handles more naturally than chat.

### 6. Data entry that arrives as bulk text

Pasting a CSV into the prompt (case 12) works and the queue processes it, but it is an awkward
way to feed a system. A fixed upload screen with a file picker, column preview and validation
report before queueing is better for bulk imports. Chat is convenient for a small pasted
sample; it is not a file-management UI.

### 7. Admin and repeatable settings

The server also has membership, SSO-linking, company settings and playbook tools that are
not dashboard widgets. Those are predictable, permission-sensitive, repeatable tasks where a
fixed admin screen with role-aware controls is clearer than asking chat. Generative UI should
not try to replace every settings page.

### 8. Discoverability and trust

A fixed dashboard tells the user what it can show. With generative UI, the user has to know
what to ask, and a catalogue of 30+ tools means the model has to choose correctly. Our
original 20 manual cases passed, but that required clear tool and widget descriptions and a
skill. For a
new user who just wants "the sales screen", a fixed default view plus generative UI as the
flexible front door is a better combination than generative UI alone.

## Takeaway

Generative UI worked best where the question was exploratory, the answer was one of a small
number of approved parts, or the workflow was conversational and stateful: snapshots, trends,
orders, building a draft over messages, starting and checking background jobs, and knowing
when to answer in plain text. A fixed UI is better for accurate data entry, dense tables and
exports, persistent job monitoring, side-by-side monitoring and repeatable admin tasks.

The practical design is hybrid, not either/or: use generative UI as the intent-driven entry
point and keep fixed screens behind it for deep editing, operations and export. The step 19
widget library already reflects that boundary, since all five widgets are small, safe
presentation components rather than full applications.
