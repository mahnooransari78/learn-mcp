import type { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod/v4";

// Registers `greet` on the McpServer that createServer() just built for this request.
export function registerGreet(server: McpServer): void {
  server.registerTool(
    "greet",
    {
      title: "Greet someone",
      description:
        "Returns a short, friendly greeting addressed to the given name. " +
        "It only produces greeting text; it does not look up, store or send anything. " +
        "For the current time, see get_time.",
      inputSchema: z.object({
        name: z
          .string()
          .trim()
          .min(1)
          .max(100)
          .describe('The name of the person to greet, for example "Ada". 1 to 100 characters.'),
      }),
      outputSchema: z.object({
        greeting: z.string(),
      }),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: false,
      },
    },
    async ({ name }) => {
      const output = { greeting: `Hello, ${name}! Nice to meet you.` };
      return {
        content: [{ type: "text", text: output.greeting }],
        structuredContent: output,
      };
    },
  );
}
