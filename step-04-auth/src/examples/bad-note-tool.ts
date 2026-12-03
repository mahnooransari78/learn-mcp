import type { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import type { NoteStore } from "../notes/store";

// A DELIBERATELY BAD tool, kept only so COMPARISON.md can point at real code.
// It is NOT registered in createServer(), so it is never deployed or shown to a model.
//
// What is wrong with it, on purpose:
//  - the name "notes" says nothing about what the tool does
//  - no title and no description, so the model has only the name to go on
//  - one tool does reads AND writes AND deletes, chosen by a free-text `action`
//  - `action` is a plain string and `data` is z.any(): nothing is constrained or explained
//  - no annotations, so a host must assume this tool may delete data, and every call
//    needs confirmation (or none does)
//  - failures are thrown, and results are an unlabelled JSON string with no structuredContent
export function registerBadNoteTool(server: McpServer, store: NoteStore): void {
  server.registerTool(
    "notes",
    {
      inputSchema: z.object({
        action: z.string(),
        data: z.any().optional(),
      }),
    },
    async ({ action, data }) => {
      if (action === "list") {
        return { content: [{ type: "text", text: JSON.stringify(await store.list()) }] };
      }
      if (action === "get") {
        return { content: [{ type: "text", text: JSON.stringify(await store.get(data)) }] };
      }
      if (action === "add") {
        return { content: [{ type: "text", text: JSON.stringify(await store.create(data)) }] };
      }
      if (action === "remove") {
        return { content: [{ type: "text", text: JSON.stringify(await store.delete(data)) }] };
      }
      throw new Error("bad action");
    },
  );
}
