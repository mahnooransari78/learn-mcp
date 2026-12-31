import type { McpServer, ScopeChallenge, ScopeChallengeHandler } from "@modelcontextprotocol/server";
import { SCOPES, type Scope } from "./auth/config";

// Per-method scopes for the protocol faces that are not tools.
//
// Tools carry their own `scopeChallenge` when they are registered (src/server.ts), so
// `tools/call` is checked by the SDK's default resolver. Low-level resources are registered
// directly on the server instead, and without this map a token with only one scope could
// use them. Reads need `inventory:read`.
export const PROTOCOL_SCOPES: Readonly<Record<string, Scope>> = {
  "resources/list": SCOPES.INVENTORY_READ,
  "resources/templates/list": SCOPES.INVENTORY_READ,
  "resources/read": SCOPES.INVENTORY_READ,
  "resources/directory/read": SCOPES.INVENTORY_READ,
};

// The scopes a single JSON-RPC request must carry.
export function requiredProtocolScopes(
  method: string,
  _params?: Record<string, unknown>,
): readonly Scope[] {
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
