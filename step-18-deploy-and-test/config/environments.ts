// Resource names and public IDs for each environment, shared by cloudflare.config.ts
// (the `cf` deployment config) and scripts/check-deploy-target.ts.
//
// Only names and public IDs belong here. Secrets (BETTER_AUTH_SECRET,
// MCP_CONFIRMATION_SECRET, ENTERPRISE_APP_DATABASE_URL) are uploaded per Worker with
// `cf workers secrets update` or `cf deploy --secrets-file` and are declared in
// cloudflare.config.ts as bindings.secret(), never with values.
//
// `development` uses step 18's own development resources (the D1 database below, its KV
// namespace, step-18 Neon branch through Hyperdrive, queues and Workflow), so the live dev
// Worker and local tests keep working. `staging` and `production` each get their own
// separate set of D1, KV, Neon branch (through Hyperdrive), queues and Workflow. Replace
// every REPLACE_WITH_... value after creating those resources (see the comments below).
// `npm run check:deploy-target -- --mode <mode>` refuses to deploy while a placeholder is
// still in place.
//
// Staging and production are served on workers.dev (no custom domain), so `domains` is
// empty and `workersDev` is true. To move a mode to a custom domain later, set `domains`
// to the hostname, `publicUrl` to https://<that hostname> and `workersDev` to false.

export type Mode = "development" | "staging" | "production";

export const modes: readonly Mode[] = ["development", "staging", "production"];

export interface Queues {
  /** Bulk order imports from step 12. */
  orderImports: string;
  /** Dead-letter queue for messages that still fail after retries. */
  orderImportsDlq: string;
  /** Events for webhook delivery from step 15. */
  events: string;
  /** Dead-letter queue for events that still fail after retries. */
  eventsDlq: string;
}

export interface EnvironmentResources {
  workerName: string;
  /** Public origin used by Better Auth for OAuth callbacks and Origin checks. */
  publicUrl: string;
  /** Custom domains attached on deploy. Empty when the Worker is served on workers.dev. */
  domains: string[];
  /** Whether the <worker>.<subdomain>.workers.dev URL stays on. */
  workersDev: boolean;
  d1: { id: string; name: string };
  kvNamespaceId: string;
  hyperdriveId: string;
  workflowName: string;
  queues: Queues;
}

export const environments: Record<Mode, EnvironmentResources> = {
  development: {
    workerName: "learn-mcp-step-18",
    publicUrl: "https://learn-mcp-step-18.learn-mcp-steps.workers.dev",
    domains: [],
    workersDev: true,
    // Step 18's own development auth database, separate from earlier steps and from staging
    // and production.
    d1: { id: "b92c52f9-994d-4994-8d7b-099e29c7ee04", name: "learn-mcp-step-18-auth-dev" },
    kvNamespaceId: "da0112e630554669b3d001b9004f8fde",
    // Points at the step-18 Neon branch with query caching disabled.
    hyperdriveId: "23b40c11a23f4982b7deadf78b8ed6d7",
    workflowName: "sales-report-step-18",
    queues: {
      orderImports: "order-imports-step-18",
      orderImportsDlq: "order-imports-step-18-dlq",
      events: "events-step-18",
      eventsDlq: "events-step-18-dlq",
    },
  },

  // Staging resources, separate from development and production. Neon branch
  // step-18-staging is a child of step-18; Hyperdrive (learn-mcp-step-18-hd-staging) uses
  // the least-privilege app_connector role with query caching off. The Workflow is
  // created by the deploy. Upload the three secrets to the staging Worker with:
  //      cf workers secrets update BETTER_AUTH_SECRET --worker learn-mcp-step-18-staging
  //    (repeat for MCP_CONFIRMATION_SECRET and ENTERPRISE_APP_DATABASE_URL).
  //    In CI, the deploy workflow uploads them from the staging environment's secrets.
  staging: {
    workerName: "learn-mcp-step-18-staging",
    // Served on workers.dev, like development. The account's subdomain is learn-mcp-steps.
    publicUrl: "https://learn-mcp-step-18-staging.learn-mcp-steps.workers.dev",
    domains: [],
    workersDev: true,
    d1: { id: "5d6b6b62-5df6-4fb2-a92f-503970e9efd1", name: "learn-mcp-step-18-auth-staging" },
    kvNamespaceId: "18113d3b228a4b4aab59d5445ecff7ca",
    hyperdriveId: "2389da9e57cf4139bf0e10101c1bb6ed",
    workflowName: "sales-report-step-18-staging",
    queues: {
      orderImports: "order-imports-step-18-staging",
      orderImportsDlq: "order-imports-step-18-staging-dlq",
      events: "events-step-18-staging",
      eventsDlq: "events-step-18-staging-dlq",
    },
  },

  // TODO before the first production deploy: repeat the staging steps with
  // production names (Neon branch step-18-production, Hyperdrive
  // learn-mcp-step-18-hd-production, D1 learn-mcp-step-18-auth-production), and create
  // fresh secrets rather than reusing staging's.
  // Staging and production must never share a D1 database, Neon branch, KV
  // namespace, queue, Workflow or secret.
  production: {
    workerName: "learn-mcp-step-18-production",
    // Served on workers.dev, like development. The account's subdomain is learn-mcp-steps.
    publicUrl: "https://learn-mcp-step-18-production.learn-mcp-steps.workers.dev",
    domains: [],
    workersDev: true,
    d1: { id: "REPLACE_WITH_PRODUCTION_D1_DATABASE_ID", name: "learn-mcp-step-18-auth-production" },
    kvNamespaceId: "REPLACE_WITH_PRODUCTION_KV_NAMESPACE_ID",
    hyperdriveId: "REPLACE_WITH_PRODUCTION_HYPERDRIVE_ID",
    workflowName: "sales-report-step-18-production",
    queues: {
      orderImports: "order-imports-step-18-production",
      orderImportsDlq: "order-imports-step-18-production-dlq",
      events: "events-step-18-production",
      eventsDlq: "events-step-18-production-dlq",
    },
  },
};

export function isMode(value: string | undefined): value is Mode {
  return value !== undefined && (modes as readonly string[]).includes(value);
}

/** True while a resource ID still holds a REPLACE_WITH_... placeholder. */
export function isPlaceholder(value: string): boolean {
  return value.startsWith("REPLACE_WITH_");
}
