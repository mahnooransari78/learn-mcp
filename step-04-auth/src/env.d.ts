// The two secrets this Worker reads. `wrangler types` generates the bindings that are in
// wrangler.jsonc (NOTES and DB); secrets are not in that file, so they are declared here.
// If a future `wrangler types` also generates them, the identical declarations merge.
declare namespace Cloudflare {
  interface Env {
    // Signs Better Auth cookies and the signed OAuth query. A long random string.
    BETTER_AUTH_SECRET: string;
    // The Worker's origin, for example https://learn-mcp-step-04.<you>.workers.dev
    BETTER_AUTH_URL: string;
  }
}
