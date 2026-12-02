import { createMcpHandler, type StatelessMcpHandler } from "agents/mcp/server";
import type { ResourceNotifier } from "./notify";
import { createServer } from "./server";

// Builds the MCP handler with list-changed notifications wired in. index.ts calls this once
// when the Worker starts; the notification tests call it too, so the tests exercise the same
// wiring as the deployed Worker instead of a copy of it.
//
// The McpServer is created per request and cannot reach other requests' open
// subscriptions/listen streams, so list-changed notifications are published through the
// handler: handler.notify.resourcesChanged() sends one to every open stream that asked for
// it. The notifier looks the handler up when it is CALLED (at request time), which is why it
// can be defined before the handler it uses.
//
// Delivery is a courtesy, not a guarantee. It only reaches listen streams in this Worker
// isolate, and a client that never opens one simply calls resources/list again. A failed
// notification never fails the note change (see notifyResourcesChanged in notify.ts).
export function createHandler(): StatelessMcpHandler {
  const notifier: ResourceNotifier = {
    resourcesChanged: () => handler.notify.resourcesChanged(),
  };
  const handler: StatelessMcpHandler = createMcpHandler(() => createServer(notifier));
  return handler;
}
