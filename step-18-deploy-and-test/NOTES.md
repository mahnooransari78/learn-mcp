https://learn-mcp-step-18-production.learn-mcp-steps.workers.dev/mcp

# Step 18: Deploy and test — notes

## What I built

I took the Stockroom sales server from step 17 and set it up for production on Cloudflare Workers. The server still has 31 tools and 4 widgets. This step adds:

- Separate development, staging and production settings, each with its own Worker, D1 auth database, KV namespace, Hyperdrive/Neon branch, queues, Workflow and Durable Object namespace.
- Deploy scripts for each environment, with a target check that runs before every deploy.
- A CI workflow that runs typecheck, offline tests, Worker tests and architecture checks. On a push to `main`, it deploys staging and runs the deterministic staging evals: the tool snapshot check and the retrieval baseline.
- Release and rollback notes (`RELEASE_CHECKLIST.md`, `RELEASE.md`) and a manual cross-client test plan for claude.ai, Claude Desktop and ChatGPT.
- Fixes for OAuth sign-in and the task-status widget.

## Choices I made

- **Separate dev, staging and production.** Each environment has its own resources and its own secrets. All three are served on `workers.dev`; a custom domain was not used.
- **CI deploy.** Pushes to `main` deploy staging and run the deterministic evals. Production is manual only: I run the workflow with `deploy_production` set to true, and it deploys only after staging deploy and staging evals pass.
- **Shared production database.** Both `DEPLOY_DATABASE_URL` and `ENTERPRISE_APP_DATABASE_URL` point to the same clean production Neon branch (`step-18-production`) with the `app_connector` role. There is no separate production enterprise database yet. This was accepted as a known limitation, so separation is not verified.

## How to run and connect it

Run these from `step-18-deploy-and-test/`:

```bash
npm install
npm run dev          # local Worker
npm run typecheck
npm test             # offline tests, Worker tests and retrieval eval
npm run deploy:development
npm run deploy:staging
npm run deploy:production
```

Each deploy script builds the widgets and skills and runs the target check first.

To connect it, add the `/mcp` URL above as a custom connector or custom MCP server:

- **claude.ai / Claude Desktop:** Settings → Connectors → Add custom connector, paste the URL, sign in and choose a company.
- **ChatGPT:** Settings → Apps & Connectors (or custom MCP server), add the URL and complete the same sign-in.

Secrets stay in `.dev.vars` locally and in each environment's secrets; they are never committed.

## One problem and its fix

The sales chart bars and the task-status progress bar were invisible in the widgets on staging. The fix was a small CSS change in `widgets/src/lib/styles.css` (commit "Fix invisible chart and progress bars in widgets"): I added `display: block` to `.chart-track` and `.chart-bar` so the bars render. After the fix, the bars were visible in both claude.ai and ChatGPT.

## Video

Video: <link>
