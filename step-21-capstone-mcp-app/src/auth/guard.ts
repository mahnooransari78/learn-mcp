import { requireMcpAuth } from "@better-auth/mcp";
import type { AuthInfo, ScopeChallenge } from "@modelcontextprotocol/server";
import type { Auth } from "./auth";
import { CHALLENGE_SCOPES, SCOPES, type AuthConfig, resourceUrl, type Scope } from "./config";
import type { VerifiedClaims } from "../tenant";

// The front door of /mcp. It either answers the request itself (401 with the discovery
// challenge when there is no valid token, 403 when a scope is missing) or calls `run` with
// the claims of a token that passed every check, plus the SDK's `AuthInfo` for that token
// (which is what lets each tool check its own scope).
export type Guard = (
  request: Request,
  run: (claims: VerifiedClaims, authInfo: AuthInfo) => Promise<Response>,
) => Promise<Response>;

export function createGuard(auth: Auth, config: AuthConfig): Guard {
  return (request, run) =>
    requireMcpAuth(
      auth,
      (request, claims) => run(claims as VerifiedClaims, authInfoFrom(request, claims, config)),
      {
        // The token must have been issued for THIS server (its audience). This is what stops
        // a token meant for another service being replayed here. `requireMcpAuth` also
        // checks the issuer (this Better Auth instance), the signature and the expiry.
        resource: resourceUrl(config.baseURL),
        // A token must carry at least one of this server's scopes to reach the server at all.
        // `requiredScopes` alone means "all of", which would lock out a read-only token, so
        // the any-of rule goes through the custom matcher. Each tool then names the exact
        // scope it needs (see requireScope), which is where least privilege really lives.
        requiredScopes: [SCOPES.INVENTORY_READ],
        isScopeSatisfied: (_requiredScope, grantedScopes) =>
          Object.values(SCOPES).some((scope) => grantedScopes.has(scope)),
        // What a 401 tells the client to ask for. It is a hint only; the token check above
        // still decides what is accepted.
        challengeScopes: CHALLENGE_SCOPES,
      },
    )(request);
}

// The verified claims as a token, in the shape the MCP SDK expects. Only fields that came
// out of the signature-checked token are used. The token itself is handed to the SDK so a
// tool can see the caller's scopes; the server never sends it on to another service.
function authInfoFrom(
  request: Request,
  claims: { scope?: unknown; client_id?: unknown; azp?: unknown; exp?: unknown },
  config: AuthConfig,
): AuthInfo {
  const authorization = request.headers.get("authorization") ?? "";
  const clientId =
    typeof claims.client_id === "string"
      ? claims.client_id
      : typeof claims.azp === "string"
        ? claims.azp
        : "";
  return {
    token: authorization.replace(/^Bearer\s+/i, ""),
    clientId,
    // Better Auth writes the granted scopes as one space-delimited string.
    scopes: typeof claims.scope === "string" ? claims.scope.split(" ").filter(Boolean) : [],
    ...(typeof claims.exp === "number" ? { expiresAt: claims.exp } : {}),
    resource: new URL(resourceUrl(config.baseURL)),
  };
}

/** Build a `scopeChallenge` handler that requires the exact scope for a tool. */
export function requireScope(scope: Scope) {
  return ({ authInfo }: { authInfo?: { scopes: string[] } }): ScopeChallenge | undefined => {
    // Requests without authentication are left to the server's authentication gate.
    if (!authInfo) return;
    const activeScopes = new Set(authInfo.scopes);
    if (activeScopes.has(scope)) return;
    // Return a challenge naming the missing scope; the transport turns this into a 403
    // with an RFC 6750 `insufficient_scope` and `WWW-Authenticate` header, so the client
    // can ask the person to grant it (step-up) rather than just failing.
    return { scopes: [scope] as const, errorDescription: `This tool needs the ${scope} scope.` };
  };
}
