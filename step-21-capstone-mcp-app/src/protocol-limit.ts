import type { McpServer } from "@modelcontextprotocol/server";
import { enforceRequestLimit, type LimitMode, type LimitResult } from "./tools/write-limit";

// The per-user limit for every protocol method that is not a tool call.
//
// Tool calls pass through installToolGuards (src/audit.ts), which applies the read limit
// and writes the audit row. Resources are registered on the low-level server instead, so
// without this guard they would be the one way to loop the server for free: a poll every
// millisecond, or a resources/read of a large widget.
//
// The method spends the read budget. The keys are the exact MCP method names.
export const PROTOCOL_LIMITS: Readonly<Record<string, LimitMode>> = {
  "resources/list": "read",
  "resources/templates/list": "read",
  "resources/read": "read",
  "resources/directory/read": "read",
};

// The two counters a deployment supplies. Narrowed to a plain shape so a test can pass a
// fake without starting the Workers runtime. When no consumer is passed the guard still
// wraps the method and fails closed instead of leaving it unlimited.
export interface ProtocolLimitConsumer {
  consumeRead(): Promise<LimitResult>;
  consumeWrite(): Promise<LimitResult>;
}

// Wraps the low-level setRequestHandler ONCE, before resources are registered, so every
// handler on a listed method passes through the limit.
//
// The wrapper forwards the call-time arguments unchanged. That matters because the SDK
// uses two registration forms: `(method, handler)` where the handler receives the whole
// request, and `(method, schemas, handler)` where it receives the parsed params. Wrapping
// only the last argument keeps both forms working.
export function installProtocolGuards(
  server: McpServer,
  consumer?: ProtocolLimitConsumer,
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
        await enforceRequestLimit(method, mode, () => {
          if (!consumer) throw new Error("No rate limit consumer is configured.");
          return mode === "write" ? consumer.consumeWrite() : consumer.consumeRead();
        });
        return (handler as (...args: unknown[]) => unknown)(...callArgs);
      };
    }

    return original(method, ...rest);
  }) as (...args: unknown[]) => unknown;
}
