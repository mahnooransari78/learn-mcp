import type { McpServer } from "@modelcontextprotocol/server";
import { currentUserState } from "./user-state/client";
import type { UserState } from "./user-state/durable-object";
import { enforceRequestLimit, type LimitMode } from "./tools/write-limit";

// The per-user limit for every protocol method that is not a tool call.
//
// Tool calls pass through installToolGuards (src/audit.ts), which applies the read/AI limit
// and writes the audit row. Events, Tasks, resources and skills are registered on the
// low-level server instead, so without this guard they would be the one way to loop the
// server for free: a poll every millisecond, or a resources/read of a large widget.
//
// The method spends the same two budgets as tools. Read methods (catalogue, poll, task
// status, resources, skills) count against the 120/minute read window; the methods that
// change durable state (webhook subscribe/unsubscribe, task approve/cancel) count against
// the 20/minute write window. The keys are the exact MCP method names.
export const PROTOCOL_LIMITS: Readonly<Record<string, LimitMode>> = {
  "events/list": "read",
  "events/poll": "read",
  "events/subscribe": "write",
  "events/unsubscribe": "write",
  "tasks/get": "read",
  "tasks/update": "write",
  "tasks/cancel": "write",
  "resources/list": "read",
  "resources/templates/list": "read",
  "resources/read": "read",
  "resources/directory/read": "read",
  "skills/list": "read",
  "skills/get": "read",
};

// The two counters on the caller's UserState object. Narrowed to a plain shape so a test
// can pass a fake without starting the Workers runtime.
export type ProtocolLimitConsumer = Pick<UserState, "consumeRead" | "consumeWrite">;

// Wraps the low-level setRequestHandler ONCE, before events, tasks, resources and skills
// are registered, so every handler on a listed method passes through the limit.
//
// The wrapper forwards the call-time arguments unchanged. That matters because the SDK
// uses two registration forms: `(method, handler)` where the handler receives the whole
// request, and `(method, schemas, handler)` where it receives the parsed params. Wrapping
// only the last argument keeps both forms working.
export function installProtocolGuards(
  server: McpServer,
  // The default resolves the caller's own Durable Object from the verified request
  // context, exactly as tool limits do. createServer() always runs inside that context.
  consumer: ProtocolLimitConsumer = currentUserState(),
): void {
  const target = server.server as unknown as {
    setRequestHandler: (...args: unknown[]) => unknown;
  };
  const original = target.setRequestHandler.bind(target);

  target.setRequestHandler = ((method: string, ...rest: unknown[]) => {
    const mode = PROTOCOL_LIMITS[method];
    const handler = rest[rest.length - 1];

    if (mode && typeof handler === "function") {
      rest[rest.length - 1] = async (...callArgs: unknown[]) => {
        // A refused call throws, which the SDK answers as a JSON-RPC error. The message is
        // the same one a rate-limited tool returns, so clients and people see one wording.
        await enforceRequestLimit(method, mode, () =>
          mode === "write" ? consumer.consumeWrite() : consumer.consumeRead(),
        );
        return (handler as (...args: unknown[]) => unknown)(...callArgs);
      };
    }

    return original(method, ...rest);
  }) as (...args: unknown[]) => unknown;
}
