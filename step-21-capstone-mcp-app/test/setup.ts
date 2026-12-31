import { env } from "cloudflare:workers";
import authSchema from "../migrations/0001_better_auth.sql?raw";

// Vitest setup for the Worker tests. Some Worker tests exercise Better Auth's D1 tables
// (for example token verification and OAuth hardening), so make sure the auth schema is
// present in the local test database. The statements are idempotent for the fresh test
// database; a table that already exists is skipped.
const statements = authSchema
  .replace(/^\s*--.*$/gm, "")
  .split(";")
  .map((statement) => statement.trim())
  .filter(Boolean);

for (const statement of statements) {
  try {
    await env.DB.prepare(statement).run();
  } catch (error) {
    // `CREATE TABLE` without IF NOT EXISTS fails when two test workers share the database.
    const message = error instanceof Error ? error.message : String(error);
    if (!/already exists/i.test(message)) throw error;
  }
}
