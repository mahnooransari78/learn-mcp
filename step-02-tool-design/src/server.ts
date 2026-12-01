import { McpServer } from "@modelcontextprotocol/server";
import { env } from "cloudflare:workers";
import { NoteStore } from "./notes/store";
import { registerCreateNote } from "./tools/create-note";
import { registerDeleteNote } from "./tools/delete-note";
import { registerGetNote } from "./tools/get-note";
import { registerListNotes } from "./tools/list-notes";

// The factory. The handler in index.ts calls this on EVERY request, so each
// request gets its own McpServer. Never create the McpServer at module level:
// a shared instance would be connected to several concurrent requests at once.
export function createServer(): McpServer {
  const server = new McpServer({
    name: "learn-mcp-step-02",
    version: "0.1.0",
  });

  // The notes live in Workers KV (the NOTES binding), never in this Worker's memory.
  // Cloudflare may run many copies of the Worker, and any of them can answer the next
  // call, so a variable holding notes would be empty or out of date on another copy.
  // The binding is read here, per request, and wrapped in a store that keeps no data.
  const store = new NoteStore(env.NOTES);

  // Tools are registered inside the factory, on this request's own server.
  registerListNotes(server, store);
  registerGetNote(server, store);
  registerCreateNote(server, store);
  registerDeleteNote(server, store);

  return server;
}
