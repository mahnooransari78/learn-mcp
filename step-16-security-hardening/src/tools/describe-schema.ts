import type { McpServer, ScopeChallengeHandler } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import type { SalesStore } from "../sales/store";
import type { Identity } from "../tenant";
import { logDatabaseFailure, toolError } from "./errors";

// Admin-only, and the second reason is privacy: the schema is not tenant data, but it is
// still information about the client's database. A member can ask the sales questions the
// server exposes; only an admin needs to see every table and column. The role check is
// separate from the `admin:members` scope, because a scope is consent, not authority.
export function registerDescribeSchema(server: McpServer, store: SalesStore, identity: Identity, scopeChallenge?: ScopeChallengeHandler) {
  server.registerTool(
    "describe_schema",
    {
      title: "Describe database schema",
      description:
        "List every table and column in the public and staging schemas, with its data type " +
        "and whether it is nullable. Admin-only: a member gets a 403 error. Read-only.",
      inputSchema: z.object({}),
      outputSchema: z.object({
        schema: z.array(z.object({
          table_schema: z.string(),
          table_name: z.string(),
          column_name: z.string(),
          data_type: z.string(),
          is_nullable: z.string(),
        })),
      }),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      scopeChallenge,
    },
    async () => {
      if (identity.role !== "admin") {
        return toolError(
          "403: only company admins can describe the database schema. Ask an admin of this company.",
        );
      }
      try {
        const schema = await store.describeSchema();
        const text = JSON.stringify(schema, null, 2);
        return { content: [{ type: "text" as const, text }], structuredContent: { schema } };
      } catch (error) {
        logDatabaseFailure("describe_schema", error);
        return toolError("Failed to describe schema. Try again in a moment.");
      }
    },
  );
}
