import { beforeAll, describe, expect, it } from "vitest";
import { env } from "cloudflare:workers";
import { createAuth } from "../src/auth/auth";
import { resourceUrl } from "../src/auth/config";
import { createGuard } from "../src/auth/guard";
import authSchema from "../migrations/0001_better_auth.sql?raw";
import tenantSchema from "../migrations/0002_tenants.sql?raw";
import ssoSchema from "../migrations/0003_sso_provider.sql?raw";

// The real front door, with real tokens.
//
// The rest of the Worker tests replace the token check with two test headers (test/helpers.ts)
// so they can test tools without the whole OAuth flow. That replacement is exactly why the
// audience, issuer and expiry checks had no failing test. Here the guard is the real
// `createGuard`, the keys are the real JWKS rows, and every token is signed by the same key
// the server publishes. Only the *claims* are wrong, so a 401 proves the claim check and not
// a broken signature.
//
// `auth.api.signJWT` is Better Auth's server-only signer: it mints with the current key and
// the plugin's real secret, so the positive control proves the setup can be accepted before
// the negative cases mean anything.

const TIMEOUT = 30_000;
const config = {
  baseURL: "http://localhost",
  secret: "test-secret-at-least-32-characters-long",
  allowLoopbackRedirects: true,
};

// Better Auth refuses to start unless its whole schema exists, so apply the real D1
// migrations (they are also what `npm run db:migrate:local` applies). The statements are
// split on `;`, which is safe for these three files: none contains a semicolon in a string.
beforeAll(async () => {
  for (const sql of [authSchema, tenantSchema, ssoSchema]) {
    const statements = sql
      .replace(/^\s*--.*$/gm, "")
      .split(";")
      .map((statement) => statement.trim())
      .filter(Boolean);
    for (const statement of statements) await env.DB.prepare(statement).run();
  }
});

function auth() {
  return createAuth(config, env.DB);
}

async function mint(overrides: Record<string, unknown> = {}): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const result = await auth().api.signJWT({
    body: {
      payload: {
        sub: "user_alice",
        azp: "test-client",
        scope: "openid sales:read",
        org_id: "org_stockroom",
        iat: now,
        exp: now + 60,
        // The guard's issuer is the Better Auth base URL (the /api/auth mount), and its
        // audience is the protected resource. These are the values the OAuth provider puts
        // in a real access token.
        iss: `${config.baseURL}/api/auth`,
        aud: resourceUrl(config.baseURL),
        ...overrides,
      } as Record<string, unknown>,
    },
  });
  return (result as { token: string }).token;
}

// Drive the real guard over a bodyless POST to /mcp. `reached` is the only thing that
// matters on a refusal: the handler must never run.
async function attempt(token: string) {
  const guard = createGuard(auth(), config);
  let reached = false;
  const response = await guard(
    new Request("http://localhost/mcp", {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
    }),
    async () => {
      reached = true;
      return new Response("ok", { status: 200 });
    },
  );
  return { status: response.status, reached };
}

describe("the real guard checks the token's claims", () => {
  it("accepts a token signed by this server for this resource", async () => {
    // The positive control. Without it, a guard that refuses every token would pass the
    // three negative tests below.
    const { status, reached } = await attempt(await mint());
    expect(status).toBe(200);
    expect(reached).toBe(true);
  }, TIMEOUT);

  it("refuses a token issued for another resource, even when the signature is valid", async () => {
    const token = await mint({ aud: "https://another-service.example/mcp" });
    const { status, reached } = await attempt(token);
    expect(status).toBe(401);
    expect(reached).toBe(false);
  }, TIMEOUT);

  it("refuses a token from another issuer, even when the signature is valid", async () => {
    // A different authorization server would sign with its own key; this one is signed with
    // ours, so only the `iss` check can stop it. That is the point.
    const token = await mint({ iss: "https://another-issuer.example/api/auth" });
    const { status, reached } = await attempt(token);
    expect(status).toBe(401);
    expect(reached).toBe(false);
  }, TIMEOUT);

  it("refuses an expired token", async () => {
    const now = Math.floor(Date.now() / 1000);
    const token = await mint({ iat: now - 7200, exp: now - 3600 });
    const { status, reached } = await attempt(token);
    expect(status).toBe(401);
    expect(reached).toBe(false);
  }, TIMEOUT);

  it("refuses a token that is missing the client binding", async () => {
    // `requireMcpAuth` requires `azp`, so a token without it is not an MCP access token.
    const token = await mint({ azp: undefined });
    const { status, reached } = await attempt(token);
    expect(status).toBe(401);
    expect(reached).toBe(false);
  }, TIMEOUT);
});
