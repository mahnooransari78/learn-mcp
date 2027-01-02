https://learn-mcp-step-09.learn-mcp-step01.workers.dev/mcp

# Step 09 — Generative UI with MCP Apps: my notes

Worker `learn-mcp-step-09`, deployed 2026-12-08, version `a731e52f-fcc3-4aa2-8a39-50116f6ca1f7`.
Neon branch `step-09` (shared tier) and `step-09-enterprise` (dedicated tier), both reached through
Hyperdrive. D1 holds auth only.

## What this step adds

Three React widgets, each served as a self-contained `ui://` resource and attached to a tool with
`_meta.ui.resourceUri`:

| Widget | `ui://` resource | Tool | What it shows |
| --- | --- | --- | --- |
| Orders table | `ui://stockroom/orders-table.html` | `list_orders` | Orders newest first, with a **Load more** button |
| Sales chart | `ui://stockroom/sales-chart.html` | `get_sales_summary` | Bars by month, product or customer |
| New order form | `ui://stockroom/order-form.html` | `show_order_form` | Customer + product lines form; saving calls `create_order` |

Only standard `@modelcontextprotocol/ext-apps` APIs are used, so the same widget code runs in any
host that supports MCP Apps. Every tool still returns short text content, so a host without widget
support (or without the iframe) shows a usable answer.

Routing is written into the tool descriptions and the server `instructions`: a list of orders opens
the table, totals open the chart, "let me fill in an order" opens the form, and a fully dictated
order goes straight to `create_order`.

## Widget build

Widgets are React, bundled by Vite into one HTML file each (JS and CSS inlined), because the
sandbox CSP blocks external requests. `npm run build:widgets` writes them to `widgets/dist/` and
then a generated TypeScript module (`widgets/generated/widget-html.ts`) that the Worker imports, so
the HTML is inside the Worker bundle and a `resources/read` needs no disk or network.

`build:widgets` is prepended to `dev`, `deploy`, `typecheck` and `test`, so a stale bundle cannot be
deployed by accident. Both output folders are gitignored.

Each bundle is about 452–457 KB raw, ~128–129 KB gzip. The whole Worker is 1458 KiB gzip against
Cloudflare's 3 MiB limit.

## Test results (2026-12-08)

- `npm run typecheck` passed: `wrangler types` plus four `tsc` projects.
- `npm test` passed: 52 database and tenant-isolation tests, then the retrieval eval.
- `npm run build:widgets` passed and produced all three bundles.
- `wrangler deploy` succeeded, and the live Worker passed its smoke test: the OAuth discovery
  documents resolved and an unauthenticated `POST /mcp` returned 401 with `WWW-Authenticate`.

Client matrix. "Passed" means I saw it, dated. Everything else is still open.

| Check | Claude web | Claude Desktop | ChatGPT |
| --- | --- | --- | --- |
| Orders table renders and paginates | Passed 2026-12-08 | To test | To test |
| Sales chart renders (month, product, customer) | Passed 2026-12-08 | To test | To test |
| Order form renders and saves | Passed 2026-12-08 | To test | To test |
| Theming, light and dark | To test | To test | n/a |
| Duplicate-reference error shows the tool message | To test | To test | n/a |
| Empty state (company with no orders) | To test | To test | To test |
| Text-only fallback is correct | n/a | n/a | To test |

The 2026-12-08 pass covered Claude web. A full pass was repeated in Claude and ChatGPT on
2027-01-02 (see the client testing record below).

In Claude web the table, the chart and the form all rendered, and the form save wrote `Po-01`
(2026-12-07, $1,299.89) to Neon, so the submit reached `create_order` through the host.

## Client testing (2027-01-02)

All step-09 tests passed in **Claude** and **ChatGPT** connected to the live `/mcp` URL above:

- Orders table widget renders and paginates.
- Sales chart widget renders for month, product and customer totals.
- Order form widget renders and saves an order through `create_order`.
- Tool descriptions route each prompt to the correct widget.
- Widget content stays within the signed-in company, and tool callbacks re-check the
  caller's company.
- Claude and ChatGPT both render the widgets and handle the tool replies correctly.


## Test data

| Account | Company | Tier | Notes |
| --- | --- | --- | --- |
| `dua12@gmail.com` | My company (`6FVm…`) | shared | Seeded with the demo dataset: 261 orders, 273 lines, 5 customers, 21 products, $77,471.69 |
| `admin@shared.dev` | My company (`LXT3…`) | shared | Demo data present |
| `admin@acme.dev` | Acme Enterprise (`b9b3…`) | dedicated | Enterprise route |
| `dual@both.dev` | Both of the above | — | Used to see `/select-company` |
| `brightline.admin@stockroom.test` | Brightline Distribution | shared | 0 orders and 0 customers — use for empty states |
| `cedarridge.admin@stockroom.test` | Cedar Ridge Supply | dedicated | Same, on the enterprise route |

- The December 2026 order `rls-audit-0ca0833d-…` (2026-12-05, $999.99) came from the test suite,
  not from the demo seed. `npm run seed` copies demo company 1, and the suite had already written
  that order there.
- `Po-01` (2026-12-07, $1,299.89) is my own form save.
- The rest of the demo data is 2024, so "revenue by month" with no year filter shows the full curve
  and "this year" shows only December 2026.

## Running it locally

```bash
npm install
npm run dev      # builds the widgets, then wrangler dev against the step-09 Neon branch
npm test         # database and tenant-isolation tests plus the retrieval eval
npm run deploy   # builds the widgets, then wrangler deploy
```

Secrets live in `.dev.vars` (never committed) with placeholders in `.dev.vars.example`. The deployed
Worker has one secret, `BETTER_AUTH_SECRET`. Database access goes through Hyperdrive, so no database
password is stored on the Worker.
