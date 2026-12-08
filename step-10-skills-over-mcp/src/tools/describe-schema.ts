import type { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import type { SalesStore } from "../sales/store";
import { logDatabaseFailure, toolError } from "./errors";

export function registerDescribeSchema(server: McpServer, store: SalesStore) {
  server.registerTool(
    "describe_schema",
    {
      title: "Describe database schema",
      description:
        "List every table and column in the public and staging schemas, with its data type " +
        "and whether it is nullable. Read-only.",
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
    },
    async () => {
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
