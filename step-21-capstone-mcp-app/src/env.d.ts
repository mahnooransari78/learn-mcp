// The secrets this Worker reads. `wrangler types` generates the bindings that are in
// wrangler.jsonc (DB for D1); secrets are not in that file, so they are declared here.
// If a future `wrangler types` also generates them, the identical declarations merge.
declare namespace Cloudflare {
  interface Env {
    // Signs Better Auth cookies and the signed OAuth query. A long random string.
    BETTER_AUTH_SECRET: string;
    // The Worker's origin, for example https://learn-mcp-step-21.<you>.workers.dev
    BETTER_AUTH_URL: string;
    // Neon owner connection string: migrations and seeding only. It has BYPASSRLS,
    // so the Worker must never use it.
    DATABASE_URL: string;
    // Connector role connection string (local dev / tests fallback for Hyperdrive).
    APP_DATABASE_URL: string;
    // Signs the sealed confirmation state for destructive tools. At least 32 random
    // characters. When it is missing, every destructive tool refuses to run.
    MCP_CONFIRMATION_SECRET?: string;
  }
}

// Ensure module augmentation is visible to plain `Env` usage in some toolchains.
interface Env extends Cloudflare.Env {}
