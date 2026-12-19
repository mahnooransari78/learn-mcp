// Deployment configuration for the Cloudflare CLI (`cf`), used from step 18 on.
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
// The Worker code stays the same in every environment: the same binding names (DB,
// SETTINGS_CACHE, HYPERDRIVE, AI, USER_STATE, SALES_REPORT, ORDER_IMPORTS, EVENTS,
// BETTER_AUTH_URL, BETTER_AUTH_SECRET, MCP_CONFIRMATION_SECRET and
// ENTERPRISE_APP_DATABASE_URL) point at that environment's own resources.

import { bindings, defineConfig, exports, triggers, type WorkerConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };
import { environments, type EnvironmentResources } from "./config/environments.ts";

function configFor(env: EnvironmentResources): { worker: WorkerConfig } {
  return {
    worker: {
      name: env.workerName,
      entrypoint,
      compatibilityDate: "2026-12-17",
      // Custom domains are attached by cf deploy. This bootcamp uses workers.dev, so
      // domains is empty and workersDev is true; set both in config/environments.ts to
      // move a mode to a custom domain without touching the Worker code.
      domains: env.domains,
      workersDev: env.workersDev,
      env: {
        DB: bindings.d1({ id: env.d1.id, name: env.d1.name }),
        SETTINGS_CACHE: bindings.kv({ id: env.kvNamespaceId }),
        // Shared tier goes through Hyperdrive (pooled, caching disabled, least
        // privilege app_connector role). The dedicated tier uses
        // ENTERPRISE_APP_DATABASE_URL, the secret below.
        HYPERDRIVE: bindings.hyperdrive({ id: env.hyperdriveId }),
        AI: bindings.ai(),
        // The Durable Object and Workflow classes are exported by this same Worker;
        // each environment's Worker gets its own namespace and workflow.
        USER_STATE: bindings.durableObject({
          worker: env.workerName,
          exportName: "UserState",
        }),
        SALES_REPORT: bindings.workflow({
          name: env.workflowName,
          worker: env.workerName,
          exportName: "GenerateSalesReportWorkflow",
        }),
        ORDER_IMPORTS: bindings.queue({ name: env.queues.orderImports }),
        EVENTS: bindings.queue({ name: env.queues.events }),
        // Better Auth builds OAuth callback URLs and checks Origin headers against
        // this origin. Locally .dev.vars overrides it with http://localhost:8787.
        BETTER_AUTH_URL: bindings.text(env.publicUrl),
        BETTER_AUTH_SECRET: bindings.secret(),
        MCP_CONFIRMATION_SECRET: bindings.secret(),
        ENTERPRISE_APP_DATABASE_URL: bindings.secret(),
      },
      exports: {
        UserState: exports.durableObject({ storage: "sqlite" }),
        GenerateSalesReportWorkflow: exports.workflow({ name: env.workflowName }),
      },
      triggers: [
        triggers.queue({
          name: env.queues.orderImports,
          maxBatchSize: 5,
          maxBatchTimeout: 10,
          maxRetries: 5,
          retryDelay: 60,
          deadLetterQueue: env.queues.orderImportsDlq,
        }),
        triggers.queue({
          name: env.queues.events,
          maxBatchSize: 10,
          maxBatchTimeout: 5,
          maxRetries: 5,
          retryDelay: 30,
          deadLetterQueue: env.queues.eventsDlq,
        }),
      ],
      observability: {
        enabled: true,
        headSamplingRate: 1,
        // OAuth callbacks carry a code and state in the query string; drop the
        // whole query rather than rely on Wrangler's credential-name heuristics.
        redactQueryString: true,
        logs: {
          invocationLogs: true,
          persist: true,
        },
        traces: {
          enabled: true,
          persist: true,
        },
      },
    },
  };
}

export default defineConfig(({ mode }) => {
  switch (mode) {
    case "development":
    case undefined:
      return configFor(environments.development);
    case "staging":
      return configFor(environments.staging);
    case "production":
      return configFor(environments.production);
    default:
      // An unknown mode must not quietly deploy the development Worker.
      throw new Error(
        `Unknown mode "${mode}". Use --mode development, --mode staging or --mode production.`,
      );
  }
});
