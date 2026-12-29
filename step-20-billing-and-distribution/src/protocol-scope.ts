import type { McpServer, ScopeChallenge, ScopeChallengeHandler } from "@modelcontextprotocol/server";
import { SCOPES, type Scope } from "./auth/config";

// Per-method scopes for the protocol faces that are not tools.
//
// Tools carry their own `scopeChallenge` when they are registered (src/server.ts), so
// `tools/call` is checked by the SDK's default resolver. Events, Tasks, low-level
// resources and Skills are registered directly on the server instead, and without this
// map a token with only one of the three scopes could use all of them: read events and
// resources with `sales:write`, or mutate subscriptions and tasks with `sales:read`.
//
// The split follows PROTOCOL_LIMITS in src/protocol-limit.ts: reads need `sales:read`,
// state-changing methods need `sales:write`. Report approval is an admin action, so
// `tasks/update` needs `admin:members` when it answers `approve_report` (the handler also
// checks that the caller is still a company admin in the database).
export const PROTOCOL_SCOPES: Readonly<Record<string, Scope>> = {
  "events/list": SCOPES.SALES_READ,
  "events/poll": SCOPES.SALES_READ,
  "events/subscribe": SCOPES.SALES_WRITE,
  "events/unsubscribe": SCOPES.SALES_WRITE,
  "tasks/get": SCOPES.SALES_READ,
  "tasks/update": SCOPES.SALES_WRITE,
  "tasks/cancel": SCOPES.SALES_WRITE,
  "resources/list": SCOPES.SALES_READ,
  "resources/templates/list": SCOPES.SALES_READ,
  "resources/read": SCOPES.SALES_READ,
  "resources/directory/read": SCOPES.SALES_READ,
  "skills/list": SCOPES.SALES_READ,
  "skills/get": SCOPES.SALES_READ,
};

// The scopes a single JSON-RPC request must carry. Most methods have one scope; a
// `tasks/update` request that includes an `approve_report` answer is an admin action.
export function requiredProtocolScopes(
  method: string,
  params?: Record<string, unknown>,
): readonly Scope[] {
  if (method === "tasks/update") {
    const responses = params?.inputResponses;
    if (responses && typeof responses === "object" && "approve_report" in responses) {
      const scopes: Scope[] = [SCOPES.ADMIN_MEMBERS];
      // A mixed answer also confirms a large report, which is a normal write.
      if ("confirm_report" in responses) scopes.push(SCOPES.SALES_WRITE);
      return scopes;
    }
  }
  const scope = PROTOCOL_SCOPES[method];
  return scope ? [scope] : [];
}

// Builds the OAuth challenge for a protocol-face request, or undefined when the request
// is allowed (or unauthenticated, which the authentication gate answers before this runs).
export function protocolScopeChallenge(context: {
  request: { method: string; params?: Record<string, unknown> };
  authInfo?: { scopes: readonly string[] };
}): ScopeChallenge | undefined {
  if (!context.authInfo) return;
  const required = requiredProtocolScopes(context.request.method, context.request.params);
  if (required.length === 0) return;

  const active = new Set(context.authInfo.scopes);
  const missing = required.filter((scope) => !active.has(scope));
  const first = missing[0];
  if (!first) return;
  const rest = missing.slice(1);
  const names = missing.join(", ");
  return {
    scopes: [first, ...rest],
    errorDescription: `This request needs the ${names} scope${missing.length === 1 ? "" : "s"}.`,
  };
}

// Wraps the server's scope resolver once, so custom protocol methods get the same 403
// `insufficient_scope` challenge as tool calls. The original resolver still runs for
// tools, prompts and resources that registered their own scope challenge.
export function installProtocolScopeGuard(server: McpServer): void {
  const original: ScopeChallengeHandler = server.resolveScopeChallenge.bind(server);
  server.resolveScopeChallenge = async (context) => {
    const challenge = protocolScopeChallenge(context);
    if (challenge) return challenge;
    return original(context);
  };
}
