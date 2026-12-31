# Stockroom Inventory evaluation

The capstone has no paid API eval script. The evaluation of tool and screen choice lives in
**real clients**: 25 realistic prompts from a stockroom worker (staff role) and a stockroom
manager, run by hand in claude.ai, Claude Desktop and ChatGPT because clients differ in MCP
Apps widget and elicitation support.

`evals/manual-eval.json` holds the 25 prompts with the expected tool, arguments, MCP Apps
screen (widget), confirmation word and role check for each. It covers all 29 tools and all
4 widgets (`stock-table`, `reorder-form`, `purchase-order-card`, `kpi-dashboard`):

- **11 stockroom worker cases** (staff): company context, low stock, product detail, reorder
  suggestions, a PO card, creating and submitting a PO, receiving a delivery, a stock-count
  CSV import and its status, and a manager-only action that must be refused for staff.
- **14 stockroom manager cases**: KPIs, settings read and update, members list, invite,
  audit log, supplier create/update, product create/update, reorder rules, stock adjustment,
  PO approval (of the worker's submitted PO) and PO cancellation.

`evals/tools.snapshot.json` is the committed `tools/list` snapshot the offline validation
checks against. `widgets/widgets.json` is the widget manifest. Validation fails if a case
names an unknown tool or widget, or if any tool or widget is not covered.

## Commands

Run from `step-21-capstone-mcp-app/`:

```bash
npm run eval:manual -- validate   # check 25 cases against the tool snapshot and widget manifest
npm run eval:manual -- print      # print all 25 prompts with expectations
npm run eval:manual -- record     # guided recording for claude.ai, Claude Desktop and ChatGPT
npm run eval:manual -- record --client claude
npm run eval:manual -- record --client desktop
npm run eval:manual -- record --client chatgpt
npm run eval:manual -- record --only import-stock-count,import-status
npm run eval:manual -- report     # rebuild evals/manual-pass.md from saved results
```

`validate` runs offline and needs no credentials. It is the check CI runs.

## Recording results

The recorder prints one prompt at a time, asks what happened in the selected client, and
saves after every answer to `evals/manual-results.json`; it also regenerates
`evals/manual-pass.md`, the readable record. Use `--reset` to clear saved results for the
selected cases and clients before recording. Edit the JSON or rerun `record` to fix an entry,
then run `report`.

Before you start:

- Use a **staging or test** deployment of the Step 21 Worker, never production data.
- Connect two test users in the **same** seeded company (for example Brightline Supply):
  a stockroom worker (staff) and a stockroom manager. Each connection is bound to one
  company and one user's role, so use a separate connection (or reconnect) per persona.
- Start **one fresh conversation per persona** in each client and send the prompts in order.
  Worker cases 1–11 share one conversation (the import status depends on the import started
  earlier, and submit depends on the draft PO created earlier). Manager cases 12–25 share
  another conversation (updates depend on the supplier and product created earlier). Case 24
  approves the PO that case 7 submitted, so use the same staging company for both personas.
- Run write and destructive cases only on test data. These cases create a supplier,
  product, purchase order, invitation and import, update settings and stock, and cancel a
  seeded PO. Use fresh names, SKUs and emails on reruns, and record what you actually saw.
- Confirmations must appear **before** the change for every gated tool
  (`update_company_settings` SETTINGS, `create_purchase_order` CREATE,
  `approve_purchase_order` APPROVE, `receive_purchase_order` RECEIVE,
  `cancel_purchase_order` CANCEL, `adjust_stock` ADJUST, `start_stock_import` IMPORT,
  `resume_stock_import` RESUME, `remove_member` the member's email). Declining or typing
  the wrong word must change nothing.
- The expected screen is the MCP Apps resource the expected tool points at. Claude and
  ChatGPT may render MCP Apps or show structured text depending on their current support;
  record what you see. A complete text fallback passes where the client does not support
  MCP Apps. For a text-only case (`Expected screen: none`), record `no widget (expected)`;
  record `wrong / missing` if a widget appears.

## Limits of this evaluation

- The manual pass is by hand in real clients; it proves tool choice, confirmations, role
  checks and rendering for the prompts you actually ran. It does not prove other prompts or
  other client versions.
- Validation only checks the case set against the saved `tools.snapshot.json` and
  `widgets/widgets.json`. If tool definitions change intentionally, refresh
  `evals/tools.snapshot.json` from the deployed server, record why it changed, review the
  diff, and rerun `validate` before recording results for the new commit.
- Results belong to the exact deployed commit and staging Worker version you tested; never
  reuse an earlier run's results for a new deployment.
