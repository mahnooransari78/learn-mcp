// The secrets this Worker reads. `wrangler types` generates the bindings that are in
// wrangler.jsonc (DB for D1); secrets are not in that file, so they are declared here.
// If a future `wrangler types` also generates them, the identical declarations merge.
declare namespace Cloudflare {
  interface Env {
    // Signs Better Auth cookies and the signed OAuth query. A long random string.
    BETTER_AUTH_SECRET: string;
    // The Worker's origin, for example https://learn-mcp-step-06.<you>.workers.dev
    BETTER_AUTH_URL: string;
    // Neon owner connection string: migrations and seeding only. It has BYPASSRLS,
    // so the Worker must never use it. server.ts uses HYPERDRIVE first and never falls
    // back to this value.
    DATABASE_URL: string;
    // The connector role's connection string on the local development branch
    // (step-06-dev). It is the fallback when the store runs outside Wrangler (the tests)
    // or when the Hyperdrive binding is absent. It comes from .dev.vars.
    APP_DATABASE_URL: string;
  }
}
