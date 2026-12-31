// Resource names and public IDs for each environment, shared by cloudflare.config.ts
// (the `cf` deployment config) and scripts/check-deploy-target.ts.
//
// Only names and public IDs belong here. Secrets (BETTER_AUTH_SECRET and
// MCP_CONFIRMATION_SECRET) are uploaded per Worker with `cf workers secrets update` or
// `cf deploy --secrets-file` and are declared in cloudflare.config.ts as bindings.secret(),
// never with values.
//
// `development` uses step 21's own development resources (the D1 database below and the
// step-21 Neon branch through Hyperdrive), so the live dev Worker and local tests keep
// working. `staging` and `production` each use their own separate D1 database and Neon
// branch (through Hyperdrive). All three modes are provisioned in the bootcamp's second
// Cloudflare account (workers.dev subdomain learn-mcp-step21);
// `npm run check:deploy-target -- --mode <mode>` checks every target before deploying.
//
// Staging and production are served on workers.dev (no custom domain), so `domains` is
// empty and `workersDev` is true. To move a mode to a custom domain later, set `domains`
// to the hostname, `publicUrl` to https://<that hostname> and `workersDev` to false.

export type Mode = "development" | "staging" | "production";

export const modes: readonly Mode[] = ["development", "staging", "production"];

export interface EnvironmentResources {
  workerName: string;
  /** Public origin used by Better Auth for OAuth callbacks and Origin checks. */
  publicUrl: string;
  /** Custom domains attached on deploy. Empty when the Worker is served on workers.dev. */
  domains: string[];
  /** Whether the <worker>.<subdomain>.workers.dev URL stays on. */
  workersDev: boolean;
  d1: { id: string; name: string };
  hyperdriveId: string;
  /** Purchase-order approval Workflow. Each environment gets its own. */
  workflowName: string;
  /** CSV stock-import Queue and its dead-letter queue. Each environment gets its own. */
  importsQueueName: string;
  importsDlqName: string;
  /**
   * Cloudflare Workers Rate Limiting binding namespaces (READ_LIMIT and WRITE_LIMIT).
   * Each environment gets its own pair, and read and write never share a namespace, so a
   * limit in one environment or bucket never counts against another. Limits are enforced
   * per Cloudflare location and are approximate.
   */
  readLimitNamespaceId: string;
  writeLimitNamespaceId: string;
}

export const environments: Record<Mode, EnvironmentResources> = {
  development: {
    workerName: "learn-mcp-step-21",
    publicUrl: "https://learn-mcp-step-21.learn-mcp-step21.workers.dev",
    domains: [],
    workersDev: true,
    // Step 21's own development auth database, separate from earlier steps and from staging
    // and production.
    d1: { id: "2381fc1f-9136-4a29-a1d8-6c71003613c3", name: "learn-mcp-step-21-auth-dev" },
    // Points at the step-21 Neon branch with query caching disabled.
    hyperdriveId: "b979588b4aa54282920bb2681064099b",
    workflowName: "po-approval-step-21",
    importsQueueName: "stock-imports-step-21",
    importsDlqName: "stock-imports-step-21-dlq",
    readLimitNamespaceId: "210001",
    writeLimitNamespaceId: "210002",
  },

  // Staging resources are provisioned separately from development and production.
  // Neon branch step-21-staging is a child of step-21; Hyperdrive
  // (learn-mcp-step-21-hd-staging) uses the least-privilege app_connector role with
  // query caching off. Upload the secrets to the staging Worker with:
  //      cf workers secrets update BETTER_AUTH_SECRET --worker learn-mcp-step-21-staging
  //    (repeat for MCP_CONFIRMATION_SECRET).
  //    In CI, the deploy workflow uploads them from the staging environment's secrets.
  staging: {
    workerName: "learn-mcp-step-21-staging",
    // Served on workers.dev, like development. The account's subdomain is learn-mcp-step21.
    publicUrl: "https://learn-mcp-step-21-staging.learn-mcp-step21.workers.dev",
    domains: [],
    workersDev: true,
    d1: {
      id: "f92b7fc3-b3a6-43c2-a5a0-42a8c2829af1",
      name: "learn-mcp-step-21-auth-staging",
    },
    hyperdriveId: "318fec3f50884d92bdf7515b2b44dc0a",
    workflowName: "po-approval-step-21-staging",
    importsQueueName: "stock-imports-step-21-staging",
    importsDlqName: "stock-imports-step-21-staging-dlq",
    readLimitNamespaceId: "210101",
    writeLimitNamespaceId: "210102",
  },

  // Production resources are provisioned separately from staging and development
  // (Neon branch step-21-production, Hyperdrive learn-mcp-step-21-hd-production, D1
  // learn-mcp-step-21-auth-production). Create fresh secrets rather than reusing staging's.
  // Staging and production must never share a D1 database, Neon branch or secret.
  production: {
    workerName: "learn-mcp-step-21-production",
    // Served on workers.dev, like development. The account's subdomain is learn-mcp-step21.
    publicUrl: "https://learn-mcp-step-21-production.learn-mcp-step21.workers.dev",
    domains: [],
    workersDev: true,
    d1: {
      id: "38db05d2-53bc-4465-92dc-c3ccca2feec4",
      name: "learn-mcp-step-21-auth-production",
    },
    hyperdriveId: "bc1544b78bdf4798ac9b5876a52184e7",
    workflowName: "po-approval-step-21-production",
    importsQueueName: "stock-imports-step-21-production",
    importsDlqName: "stock-imports-step-21-production-dlq",
    readLimitNamespaceId: "210201",
    writeLimitNamespaceId: "210202",
  },
};

export function isMode(value: string | undefined): value is Mode {
  return value !== undefined && (modes as readonly string[]).includes(value);
}

/** True while a resource ID still holds a REPLACE_WITH_... placeholder. */
export function isPlaceholder(value: string): boolean {
  return value.startsWith("REPLACE_WITH_");
}
