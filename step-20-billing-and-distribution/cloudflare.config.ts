// Deployment configuration for the Cloudflare CLI (`cf`), used from Step 20 on.
//
// Local development (`npm run dev`) and the Vitest suite still read wrangler.jsonc.
// `cf` reads this file instead. Both get their resource names and IDs from
// config/environments.ts, so the two cannot drift apart.
//
// A mode is selected with --mode; without it the mode is undefined (builds through
// Wrangler leave it unset) and we fall back to development, never staging or
// production. Every deploy script in package.json passes --mode explicitly:
//
//   cf deploy --mode development
//   cf deploy --mode staging
//   cf deploy --mode production
//
// Secrets are declared with bindings.secret() and hold no values. Set them per Worker
// with `cf workers secrets update <NAME> --worker <WORKER_NAME>` (or pass
// --secrets-file to cf deploy). Never put a secret in this file.
//
// The Worker code stays the same in every environment: the same binding and var names
// (DB, SETTINGS_CACHE, HYPERDRIVE, AI, USER_STATE, SALES_REPORT, ORDER_IMPORTS, EVENTS,
// EVENTS_QUEUE_NAME, ORDER_IMPORTS_QUEUE_NAME, BETTER_AUTH_URL, BETTER_AUTH_SECRET,
// MCP_CONFIRMATION_SECRET, ENTERPRISE_APP_DATABASE_URL, STRIPE_SECRET_KEY and
// STRIPE_WEBHOOK_SECRET) point at that
// environment's own resources. Queue bindings, routing vars, triggers, and DLQs come from
// queueDeploymentFor(env) through config/worker-config.ts, so they match
// config/environments.ts.

import { defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };
import { environments } from "./config/environments.ts";
import { workerConfigFor } from "./config/worker-config.ts";

export default defineConfig(({ mode }) => {
  switch (mode) {
    case "development":
    case undefined:
      return workerConfigFor(environments.development, entrypoint);
    case "staging":
      return workerConfigFor(environments.staging, entrypoint);
    case "production":
      return workerConfigFor(environments.production, entrypoint);
    default:
      // An unknown mode must not quietly deploy the development Worker.
      throw new Error(
        `Unknown mode "${mode}". Use --mode development, --mode staging or --mode production.`,
      );
  }
});
