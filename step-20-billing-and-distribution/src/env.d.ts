// The secrets this Worker reads. `wrangler types` generates the bindings that are in
// wrangler.jsonc (DB for D1); secrets are not in that file, so they are declared here.
// If a future `wrangler types` also generates them, the identical declarations merge.
declare namespace Cloudflare {
  interface Env {
    // Signs Better Auth cookies and the signed OAuth query. A long random string.
    BETTER_AUTH_SECRET: string;
    // The Worker's origin, for example https://learn-mcp-step-07.<you>.workers.dev
    BETTER_AUTH_URL: string;
    // The queue names this deployment consumes (one pair per environment). The Worker's
    // queue handler routes on these instead of a hard-coded development queue name.
    EVENTS_QUEUE_NAME: string;
    ORDER_IMPORTS_QUEUE_NAME: string;
    // Neon owner connection string: migrations and seeding only. It has BYPASSRLS,
    // so the Worker must never use it.
    DATABASE_URL: string;
    // Connector role connection string for the shared tier (local dev / tests fallback).
    APP_DATABASE_URL: string;
    // Connector role connection string for the dedicated/enterprise tier (local dev / tests fallback).
    ENTERPRISE_APP_DATABASE_URL?: string;
    // Per-company settings cache (tenant-scoped keys). Optional in local tests.
    SETTINGS_CACHE?: KVNamespace;
    // Signs the sealed confirmation state for destructive tools (step 16). At least 32
    // random characters. When it is missing, every destructive tool refuses to run.
    MCP_CONFIRMATION_SECRET?: string;
    // Stripe test-mode secret key (starts with sk_test_). Never log or expose it to a widget.
    STRIPE_SECRET_KEY?: string;
    // Stripe webhook signing secret for POST /stripe/webhook (starts with whsec_).
    // Never log it or return it to a caller.
    STRIPE_WEBHOOK_SECRET?: string;
  }
}

// Ensure module augmentation is visible to plain `Env` usage in some toolchains.
interface Env extends Cloudflare.Env {}
