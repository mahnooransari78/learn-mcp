// Plain settings for Better Auth, kept apart from the Worker's `env` so the tests (and the
// schema generator) can build an auth instance without real secrets.
export interface AuthConfig {
  // The Worker's origin: no path, no trailing slash.
  baseURL: string;
  secret: string;
  // True only when the Worker runs on localhost, so local tools such as the MCP Inspector can
  // register a loopback callback. A deployed Worker never accepts one.
  allowLoopbackRedirects: boolean;
}

// Per-tool scopes. Roles (member or admin) are NOT scopes: a user cannot fix a role problem
// by consenting to more scopes. The role is checked in the database on every request as the
// second guard. Scopes are what the token carries; roles are what the database says now.
export const SCOPES = {
  // Sales data read: summary, orders list, recent events, find products, search policy
  SALES_READ: "sales:read",
  // Sales data write: create order, bulk import, draft tools, sales reports
  SALES_WRITE: "sales:write",
  // Company administration: members, SSO, settings, playbook, policy documents, approvals
  ADMIN_MEMBERS: "admin:members",
} as const;

export type Scope = (typeof SCOPES)[keyof typeof SCOPES];

// The scopes a client is told to ask for. "openid" and "offline_access" give the access token
// its `sub` claim and let the client refresh without asking the user again.
export const CHALLENGE_SCOPES = ["openid", "offline_access", ...Object.values(SCOPES)];

export function authConfigFromEnv(env: { BETTER_AUTH_URL?: string; BETTER_AUTH_SECRET?: string }): AuthConfig {
  const baseURL = env.BETTER_AUTH_URL?.trim().replace(/\/+$/, "");
  const secret = env.BETTER_AUTH_SECRET?.trim();
  if (!baseURL || !secret) {
    throw new Error(
      "BETTER_AUTH_URL and BETTER_AUTH_SECRET must be set: BETTER_AUTH_URL in .dev.vars locally or wrangler.jsonc once deployed (it is not a secret), and BETTER_AUTH_SECRET in .dev.vars locally or with `wrangler secret put BETTER_AUTH_SECRET` once deployed.",
    );
  }
  const { hostname } = new URL(baseURL);
  return { baseURL, secret, allowLoopbackRedirects: hostname === "localhost" || hostname === "127.0.0.1" };
}

// The protected resource identifier. Access tokens carry it as their audience (`aud`), and
// the server refuses any token issued for a different resource.
export function resourceUrl(baseURL: string): string {
  return `${baseURL}/mcp`;
}
