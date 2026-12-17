import { requireMcpAuth } from "@better-auth/mcp";
import type { Auth } from "./auth";
import { CHALLENGE_SCOPES, MCP_SCOPE, type AuthConfig, resourceUrl } from "./config";
import type { VerifiedClaims } from "../tenant";

// The front door of /mcp. It either answers the request itself (401 with the discovery
// challenge when there is no valid token, 403 when a scope is missing) or calls `run` with
// the claims of a token that passed every check.
export type Guard = (request: Request, run: (claims: VerifiedClaims) => Promise<Response>) => Promise<Response>;

export function createGuard(auth: Auth, config: AuthConfig): Guard {
  return (request, run) =>
    requireMcpAuth(auth, (_request, claims) => run(claims as VerifiedClaims), {
      // The token must have been issued for THIS server (its audience). This is what stops
      // a token meant for another service being replayed here.
      resource: resourceUrl(config.baseURL),
      requiredScopes: [MCP_SCOPE],
      challengeScopes: CHALLENGE_SCOPES,
    })(request);
}
