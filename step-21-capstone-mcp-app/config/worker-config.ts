import { bindings, exports, triggers, type WorkerConfig } from "cf/config";
import {
  READ_LIMIT_PER_MINUTE,
  RATE_LIMIT_PERIOD_SECONDS,
  WRITE_LIMIT_PER_MINUTE,
} from "../src/rate-limit.ts";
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
        // All companies share the step-21 Neon branch through Hyperdrive (pooled, caching
        // disabled, least-privilege app_connector role), with row-level security per
        // transaction.
        HYPERDRIVE: bindings.hyperdrive({ id: env.hyperdriveId }),
        // The purchase-order approval Workflow class is exported by this same Worker.
        PO_APPROVAL: bindings.workflow({
          name: env.workflowName,
          worker: env.workerName,
          exportName: "PurchaseOrderApprovalWorkflow",
        }),
        // CSV stock-import queue producer. The same Worker consumes the queue below.
        STOCK_IMPORTS: bindings.queue({ name: queues.queue }),
        // Per-user tool rate limits: 120 read calls and 20 write calls per minute. The
        // Workers Rate Limiting binding counts per Cloudflare location and is approximate;
        // each mode has its own namespaces so staging/production never share counters.
        READ_LIMIT: bindings.rateLimit({
          namespace: env.readLimitNamespaceId,
          simple: { limit: READ_LIMIT_PER_MINUTE, period: RATE_LIMIT_PERIOD_SECONDS },
        }),
        WRITE_LIMIT: bindings.rateLimit({
          namespace: env.writeLimitNamespaceId,
          simple: { limit: WRITE_LIMIT_PER_MINUTE, period: RATE_LIMIT_PERIOD_SECONDS },
        }),
        // Better Auth builds OAuth callback URLs and checks Origin headers against
        // this origin. Locally .dev.vars overrides it with http://localhost:8787.
        BETTER_AUTH_URL: bindings.text(env.publicUrl),
        BETTER_AUTH_SECRET: bindings.secret(),
        MCP_CONFIRMATION_SECRET: bindings.secret(),
      },
      exports: {
        PurchaseOrderApprovalWorkflow: exports.workflow({ name: env.workflowName }),
      },
      triggers: [triggers.queue(queues.trigger)],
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
