// Used only by `npm run auth:generate`, which writes the D1 schema SQL for Better Auth. It is
// never imported by the Worker. The command-line tool runs in Node, where a Worker's D1
// binding does not exist, so this builds the same auth options on an in-memory SQLite
// database just so the tool can read the table definitions.
import { DatabaseSync } from "node:sqlite";
import { createAuth } from "./auth/auth";

export const auth = createAuth(
  { baseURL: "http://localhost:8787", secret: "schema-generation-only", allowLoopbackRedirects: true },
  // The generator only reads the options; it never talks to this object as a D1 database.
  new DatabaseSync(":memory:") as unknown as D1Database,
);
