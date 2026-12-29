import { env } from "cloudflare:workers";
import tenantSchema from "../migrations/0002_tenants.sql?raw";

// Vitest setup for the Worker tests. The router reads the `tenants` control-plane table in
// D1 on every /mcp request and fails closed when D1 cannot be read, so the same migration
// the Worker deploys with has to exist in the test database. The migrations are idempotent
// (`IF NOT EXISTS`), so suites that apply the full set themselves can still do so.
const statements = tenantSchema
  .replace(/^\s*--.*$/gm, "")
  .split(";")
  .map((statement) => statement.trim())
  .filter(Boolean);

for (const statement of statements) {
  await env.DB.prepare(statement).run();
}
