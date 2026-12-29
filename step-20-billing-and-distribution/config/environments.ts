// Resource names and public IDs for each environment, shared by cloudflare.config.ts
// (the `cf` deployment config) and scripts/check-deploy-target.ts.
//
// Only names and public IDs belong here. Secrets (BETTER_AUTH_SECRET,
// MCP_CONFIRMATION_SECRET, ENTERPRISE_APP_DATABASE_URL, STRIPE_SECRET_KEY and
// STRIPE_WEBHOOK_SECRET) are uploaded per Worker with `cf workers secrets update` or `cf deploy --secrets-file`
// and are declared in cloudflare.config.ts as bindings.secret(), never with values.
//
// `development` uses step 20's own development resources (the D1 database below, its KV
// namespace, step-20 Neon branch through Hyperdrive, queues and Workflow), so the live dev
// Worker and local tests keep working. `staging` and `production` each need their own
// separate set of D1, KV, Neon branch (through Hyperdrive), queues and Workflow. Their IDs
// are REPLACE_WITH_... placeholders until those resources are created. Replace every
// placeholder before deploying that mode; `npm run check:deploy-target -- --mode <mode>`
// refuses to deploy while a placeholder is still in place.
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
    workerName: "learn-mcp-step-20",
    publicUrl: "https://learn-mcp-step-20.learn-mcp-steps.workers.dev",
    domains: [],
    workersDev: true,
    // Step 20's own development auth database, separate from earlier steps and from staging
    // and production.
    d1: { id: "76d04a57-6aa4-420f-802f-b4710816a6a0", name: "learn-mcp-step-20-auth-dev" },
    kvNamespaceId: "d6f77995add84aeeb39d655b8975d749",
    // Points at the step-20 Neon branch with query caching disabled.
    hyperdriveId: "821b0ec1ef374e6aabc355cabca9f3f1",
    workflowName: "sales-report-step-20",
    queues: {
      orderImports: "order-imports-step-20",
      orderImportsDlq: "order-imports-step-20-dlq",
      events: "events-step-20",
      eventsDlq: "events-step-20-dlq",
    },
  },

  // Staging resources are placeholders for step 20 until they are provisioned.
  // Neon branch step-20-staging will be a child of step-20; Hyperdrive
  // (learn-mcp-step-20-hd-staging) uses the least-privilege app_connector role with
  // query caching off. The Workflow is created by the deploy. Upload the four secrets
  // to the staging Worker with:
  //      cf workers secrets update BETTER_AUTH_SECRET --worker learn-mcp-step-20-staging
  //    (repeat for MCP_CONFIRMATION_SECRET, ENTERPRISE_APP_DATABASE_URL, STRIPE_SECRET_KEY
  //    and STRIPE_WEBHOOK_SECRET).
  //    In CI, the deploy workflow uploads them from the staging environment's secrets.
  staging: {
    workerName: "learn-mcp-step-20-staging",
    // Served on workers.dev, like development. The account's subdomain is learn-mcp-steps.
    publicUrl: "https://learn-mcp-step-20-staging.learn-mcp-steps.workers.dev",
    domains: [],
    workersDev: true,
    d1: {
      id: "REPLACE_WITH_STEP20_STAGING_D1_ID",
      name: "learn-mcp-step-20-auth-staging",
    },
    kvNamespaceId: "REPLACE_WITH_STEP20_STAGING_KV_ID",
    hyperdriveId: "REPLACE_WITH_STEP20_STAGING_HYPERDRIVE_ID",
    workflowName: "sales-report-step-20-staging",
    queues: {
      orderImports: "order-imports-step-20-staging",
      orderImportsDlq: "order-imports-step-20-staging-dlq",
      events: "events-step-20-staging",
      eventsDlq: "events-step-20-staging-dlq",
    },
  },

  // TODO before the first production deploy: provision separate production resources
  // (Neon branch step-20-production, Hyperdrive learn-mcp-step-20-hd-production,
  // D1 learn-mcp-step-20-auth-production, KV namespace, queues) and replace these
  // placeholders. Create fresh secrets rather than reusing staging's.
  // Staging and production must never share a D1 database, Neon branch, KV
  // namespace, queue, Workflow or secret.
  production: {
    workerName: "learn-mcp-step-20-production",
    // Served on workers.dev, like development. The account's subdomain is learn-mcp-steps.
    publicUrl: "https://learn-mcp-step-20-production.learn-mcp-steps.workers.dev",
    domains: [],
    workersDev: true,
    d1: {
      id: "REPLACE_WITH_STEP20_PRODUCTION_D1_ID",
      name: "learn-mcp-step-20-auth-production",
    },
    kvNamespaceId: "REPLACE_WITH_STEP20_PRODUCTION_KV_ID",
    hyperdriveId: "REPLACE_WITH_STEP20_PRODUCTION_HYPERDRIVE_ID",
    workflowName: "sales-report-step-20-production",
    queues: {
      orderImports: "order-imports-step-20-production",
      orderImportsDlq: "order-imports-step-20-production-dlq",
      events: "events-step-20-production",
      eventsDlq: "events-step-20-production-dlq",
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
