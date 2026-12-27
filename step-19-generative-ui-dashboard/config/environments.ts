// Resource names and public IDs for each environment, shared by cloudflare.config.ts
// (the `cf` deployment config) and scripts/check-deploy-target.ts.
//
// Only names and public IDs belong here. Secrets (BETTER_AUTH_SECRET,
// MCP_CONFIRMATION_SECRET, ENTERPRISE_APP_DATABASE_URL) are uploaded per Worker with
// `cf workers secrets update` or `cf deploy --secrets-file` and are declared in
// cloudflare.config.ts as bindings.secret(), never with values.
//
// `development` uses step 19's own development resources (the D1 database below, its KV
// namespace, step-19 Neon branch through Hyperdrive, queues and Workflow), so the live dev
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
    workerName: "learn-mcp-step-19",
    publicUrl: "https://learn-mcp-step-19.learn-mcp-steps.workers.dev",
    domains: [],
    workersDev: true,
    // Step 19's own development auth database, separate from earlier steps and from staging
    // and production.
    d1: { id: "9395186f-e73d-4895-84f9-aedf81e5dfe3", name: "learn-mcp-step-19-auth-dev" },
    kvNamespaceId: "0532518ebaba4b3ea7b5020db56cef13",
    // Points at the step-19 Neon branch with query caching disabled.
    hyperdriveId: "15f4021c22ae44cb8a7feeae6958856f",
    workflowName: "sales-report-step-19",
    queues: {
      orderImports: "order-imports-step-19",
      orderImportsDlq: "order-imports-step-19-dlq",
      events: "events-step-19",
      eventsDlq: "events-step-19-dlq",
    },
  },

  // Staging resources are placeholders for step 19 until they are provisioned.
  // Neon branch step-19-staging will be a child of step-19; Hyperdrive
  // (learn-mcp-step-19-hd-staging) uses the least-privilege app_connector role with
  // query caching off. The Workflow is created by the deploy. Upload the three secrets
  // to the staging Worker with:
  //      cf workers secrets update BETTER_AUTH_SECRET --worker learn-mcp-step-19-staging
  //    (repeat for MCP_CONFIRMATION_SECRET and ENTERPRISE_APP_DATABASE_URL).
  //    In CI, the deploy workflow uploads them from the staging environment's secrets.
  staging: {
    workerName: "learn-mcp-step-19-staging",
    // Served on workers.dev, like development. The account's subdomain is learn-mcp-steps.
    publicUrl: "https://learn-mcp-step-19-staging.learn-mcp-steps.workers.dev",
    domains: [],
    workersDev: true,
    d1: {
      id: "REPLACE_WITH_STEP19_STAGING_D1_ID",
      name: "learn-mcp-step-19-auth-staging",
    },
    kvNamespaceId: "REPLACE_WITH_STEP19_STAGING_KV_ID",
    hyperdriveId: "REPLACE_WITH_STEP19_STAGING_HYPERDRIVE_ID",
    workflowName: "sales-report-step-19-staging",
    queues: {
      orderImports: "order-imports-step-19-staging",
      orderImportsDlq: "order-imports-step-19-staging-dlq",
      events: "events-step-19-staging",
      eventsDlq: "events-step-19-staging-dlq",
    },
  },

  // TODO before the first production deploy: provision separate production resources
  // (Neon branch step-19-production, Hyperdrive learn-mcp-step-19-hd-production,
  // D1 learn-mcp-step-19-auth-production, KV namespace, queues) and replace these
  // placeholders. Create fresh secrets rather than reusing staging's.
  // Staging and production must never share a D1 database, Neon branch, KV
  // namespace, queue, Workflow or secret.
  production: {
    workerName: "learn-mcp-step-19-production",
    // Served on workers.dev, like development. The account's subdomain is learn-mcp-steps.
    publicUrl: "https://learn-mcp-step-19-production.learn-mcp-steps.workers.dev",
    domains: [],
    workersDev: true,
    d1: {
      id: "REPLACE_WITH_STEP19_PRODUCTION_D1_ID",
      name: "learn-mcp-step-19-auth-production",
    },
    kvNamespaceId: "REPLACE_WITH_STEP19_PRODUCTION_KV_ID",
    hyperdriveId: "REPLACE_WITH_STEP19_PRODUCTION_HYPERDRIVE_ID",
    workflowName: "sales-report-step-19-production",
    queues: {
      orderImports: "order-imports-step-19-production",
      orderImportsDlq: "order-imports-step-19-production-dlq",
      events: "events-step-19-production",
      eventsDlq: "events-step-19-production-dlq",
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
