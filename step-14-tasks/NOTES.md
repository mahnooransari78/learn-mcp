https://learn-mcp-step-14.learn-mcp-steps.workers.dev/mcp

# Step 14 — Tasks extension

## Client support for Tasks

The Tasks extension is `io.modelcontextprotocol/tasks`. Checking the official
support matrix on 2026-12-12
(https://modelcontextprotocol.io/extensions/client-matrix), no host app lists
Tasks support yet: Claude (web, Desktop and Code) and ChatGPT do not advertise
the capability.

So in both clients this server takes its planned fallback. `start_sales_report`
returns a normal tool result, and progress is followed with
`get_report_status`. The Tasks methods themselves (`tasks/get`, `tasks/update`,
`tasks/cancel`) are exercised by the automated tests, including tenant
isolation, cancelling a task, a starter removed while the task waits (the task
ends cancelled, not failed), and the confirmation gate.

## Verified end to end in Claude

- Report ID: `5ebf60c2-9e83-45bd-8c98-d2ec87bed0ba`
- `start_sales_report` was called without a year, so the run chose 2024, the
  most recent year with orders.
- Progress seen through `get_report_status`: building with the step
  "reading orders" at 0 of 260 orders, then waiting for a company admin at
  260 of 260.
- The signed-in user was a company admin, so `approve_report` was called. The
  run re-checked the admin role and the starter's membership before
  publishing.
- Published at `2026-12-11T20:25:54.434Z`.
- Result: 2024, 260 orders, revenue 76,471.70, 21 products and 5 customers.
  Best month 2024-03 with 9,951.37. Top products: Laptop (16,999.83), Desk
  Chair (15,599.48), Vacuum (12,249.51). Top customers: Alice Johnson
  (36,118.94), Eve Martinez (17,213.95), David Wilson (12,658.95).
- No tool returned an error during the run.

Screenshots: `claude.png` shows the run and the published result. `chatgpt.png`
is added after the same test in ChatGPT.

## Automated tests

`npm test` on the step-14 branch: 155 node tests pass, 37 Worker (vitest) tests
pass, and the retrieval eval passes all metrics. `npm run typecheck` passes.

## Deployment

- Worker `learn-mcp-step-14` on the step-14 Cloudflare account, version
  `5c71d61b-cb3a-495e-bfce-857aee0f79f5`.
- Before deploying, `npm run check:deploy-target` confirmed the Hyperdrive
  config `learn-mcp-step-14-hd` and `.dev.vars` both use the step-14 Neon
  branch.
- Bindings: D1 `learn-mcp-step-14-auth`, KV `SETTINGS_CACHE`, Hyperdrive
  `HYPERDRIVE`, Workers AI, the `UserState` Durable Object, the
  `sales-report-step-14` Workflow, and the `order-imports-step-14` queue with
  its dead-letter queue. Secrets `BETTER_AUTH_SECRET` and
  `ENTERPRISE_APP_DATABASE_URL` are set on the Worker.
- `/mcp` without a token returns 401 with an OAuth discovery challenge, as it
  should.
