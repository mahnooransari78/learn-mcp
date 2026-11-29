import type { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod/v4";

// Registers `get_time` on the McpServer that createServer() just built for this request.
export function registerGetTime(server: McpServer): void {
  server.registerTool(
    "get_time",
    {
      title: "Get current time",
      description:
        "Returns the current date and time in a given IANA time zone, " +
        'for example "Asia/Karachi" or "America/New_York". ' +
        "If no time zone is given, UTC is used. " +
        "Read-only: it does not change any clock or setting. " +
        "For a greeting, see greet.",
      inputSchema: z.object({
        timezone: z
          .string()
          .max(64)
          .optional()
          .describe('IANA time zone name, for example "Asia/Karachi" or "Europe/London". Optional; defaults to UTC.'),
      }),
      outputSchema: z.object({
        timezone: z.string(),
        iso: z.string(),
        local: z.string(),
      }),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: false,
      },
    },
    async ({ timezone }) => {
      const requested = timezone?.trim() || "UTC";

      // Intl is the validator: it throws a RangeError for a name it does not know.
      let formatter: Intl.DateTimeFormat;
      try {
        formatter = new Intl.DateTimeFormat("en-US", {
          timeZone: requested,
          dateStyle: "full",
          timeStyle: "long",
        });
      } catch {
        // A recoverable error: tells the model what went wrong and how to retry.
        return {
          isError: true,
          content: [
            {
              type: "text",
              text:
                `Unknown time zone "${requested}". Use an IANA name such as ` +
                '"Asia/Karachi", "America/New_York" or "UTC", or omit the parameter to use UTC.',
            },
          ],
        };
      }

      // Read the clock inside the handler so no time value lives in module scope.
      const now = new Date();
      const output = {
        timezone: formatter.resolvedOptions().timeZone,
        iso: now.toISOString(),
        local: formatter.format(now),
      };
      return {
        content: [{ type: "text", text: `Current time in ${output.timezone}: ${output.local}` }],
        structuredContent: output,
      };
    },
  );
}
