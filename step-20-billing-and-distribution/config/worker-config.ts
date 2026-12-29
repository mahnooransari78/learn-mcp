import { bindings, exports, triggers, type WorkerConfig } from "cf/config";
import type { EnvironmentResources } from "./environments.ts";
import { queueDeploymentFor } from "./queue-deployment.ts";

// Builds the `cf` Worker config for one environment. It lives apart from
// cloudflare.config.ts so tests can inspect the real bindings, vars and triggers without
// loading the Worker entrypoint (which imports `cloudflare:workers`).

export function workerConfigFor(
  env: EnvironmentResources,
  entrypoint: NonNullable<WorkerConfig["entrypoint"]>,
): { worker: WorkerConfig } {
  const queues = queueDeploymentFor(env);

  return {
    worker: {
      name: env.workerName,
      entrypoint,
      compatibilityDate: "2026-12-28",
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
        ORDER_IMPORTS: bindings.queue({ name: queues.bindings.ORDER_IMPORTS }),
        EVENTS: bindings.queue({ name: queues.bindings.EVENTS }),
        // Better Auth builds OAuth callback URLs and checks Origin headers against
        // this origin. Locally .dev.vars overrides it with http://localhost:8787.
        BETTER_AUTH_URL: bindings.text(env.publicUrl),
        // Standard listing profile: Claude listing, custom connectors and the web upgrade
        // flow. A separate ChatGPT directory deployment would use "chatgpt" (no prices,
        // upgrade links or checkout; see src/listing-surface.ts and DISTRIBUTION.md §4).
        LISTING_SURFACE: bindings.text("standard"),
        // The queue handler compares batch.queue against these names, so each deployment
        // recognises only its own environment's queues.
        EVENTS_QUEUE_NAME: bindings.text(queues.vars.EVENTS_QUEUE_NAME),
        ORDER_IMPORTS_QUEUE_NAME: bindings.text(queues.vars.ORDER_IMPORTS_QUEUE_NAME),
        BETTER_AUTH_SECRET: bindings.secret(),
        MCP_CONFIRMATION_SECRET: bindings.secret(),
        ENTERPRISE_APP_DATABASE_URL: bindings.secret(),
        // Stripe test-mode secret key used by the step 20 billing tools.
        STRIPE_SECRET_KEY: bindings.secret(),
        // Stripe webhook signing secret used by POST /stripe/webhook.
        STRIPE_WEBHOOK_SECRET: bindings.secret(),
      },
      exports: {
        UserState: exports.durableObject({ storage: "sqlite" }),
        GenerateSalesReportWorkflow: exports.workflow({ name: env.workflowName }),
      },
      triggers: [
        triggers.queue(queues.triggers.orderImports),
        triggers.queue(queues.triggers.events),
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
