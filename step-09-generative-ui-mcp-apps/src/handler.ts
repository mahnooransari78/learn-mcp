import { createMcpHandler, type StatelessMcpHandler } from "agents/mcp/server";
import { createServer } from "./server";

// Builds the MCP handler. index.ts calls this once when the Worker starts.
// The McpServer is created per request inside the handler.
export function createHandler(): StatelessMcpHandler {
  const handler: StatelessMcpHandler = createMcpHandler(async () => await createServer());
  return handler;
}
