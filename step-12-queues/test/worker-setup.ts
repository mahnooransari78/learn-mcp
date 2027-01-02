import { env } from "cloudflare:workers";
import tenantSchema from "../migrations/0002_tenants.sql?raw";

// Vitest setup for the Worker tests. The tools go through the real app and server, and
// createServer() routes the verified company through routeTenant(), which reads the `tenants`
// table in D1. The test doubles replace only the token check and membership lookup, so this
// migration (from `npm run db:migrate:local`) must be in the local test database or every tool
// call fails closed with tenant_route.lookup_failed. The statements are idempotent.
const statements = tenantSchema
  .replace(/^\s*--.*$/gm, "")
  .split(";")
  .map((statement) => statement.trim())
  .filter(Boolean);

for (const statement of statements) {
  try {
    await env.DB.prepare(statement).run();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (!/already exists/i.test(message)) throw error;
  }
}
