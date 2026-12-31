import { describe, expect, it } from "vitest";
import { env } from "cloudflare:workers";
import { createAuth } from "../src/auth/auth";
import { createGuard, requireScope } from "../src/auth/guard";
import { SCOPES } from "../src/auth/config";
import { ALICE, BOB, callTool, textOf, toolResult } from "./helpers";

const TIMEOUT = 30_000;

describe("each tool names the scope it needs", () => {
  it("builds no challenge when the token already holds the scope", () => {
    const challenge = requireScope(SCOPES.INVENTORY_WRITE);
    expect(challenge({ authInfo: { scopes: ["openid", SCOPES.INVENTORY_WRITE] } })).toBeUndefined();
  });

  it("builds a challenge naming the missing scope", () => {
    const challenge = requireScope(SCOPES.INVENTORY_WRITE);
    expect(challenge({ authInfo: { scopes: [SCOPES.INVENTORY_READ] } })).toEqual({
      scopes: [SCOPES.INVENTORY_WRITE],
      errorDescription: expect.stringContaining(SCOPES.INVENTORY_WRITE),
    });
  });

  it("leaves an unauthenticated request to the authentication gate", () => {
    expect(requireScope(SCOPES.INVENTORY_WRITE)({})).toBeUndefined();
  });
});

describe("a token with too few scopes", () => {
  it("is refused on the settings tool without admin:members, and the tool never runs", async () => {
    const noAdmin = { ...ALICE, scopes: [SCOPES.INVENTORY_READ, SCOPES.INVENTORY_WRITE] };
    const { status, response, raw, body } = await callTool(
      30,
      "update_company_settings",
      { currency: "USD", default_lead_time_days: 5, low_stock_email: null },
      noAdmin,
    );
    expect(status, raw).toBe(403);
    expect(body?.result).toBeUndefined();
    const challenge = response.headers.get("www-authenticate") ?? "";
    expect(challenge).toContain('error="insufficient_scope"');
    expect(challenge).toContain(`scope="${SCOPES.ADMIN_MEMBERS}"`);
    // The 403 points at the discovery document, so a client can find the authorization server.
    expect(challenge).toContain("resource_metadata=");
  }, TIMEOUT);

  it("is refused on an admin tool, and the tool never runs", async () => {
    const noAdmin = { ...ALICE, scopes: [SCOPES.INVENTORY_READ, SCOPES.INVENTORY_WRITE] };
    const { status, response, raw, body } = await callTool(31, "list_company_members", {}, noAdmin);
    expect(status, raw).toBe(403);
    expect(body?.result).toBeUndefined();
    expect(response.headers.get("www-authenticate")).toContain(`scope="${SCOPES.ADMIN_MEMBERS}"`);
  }, TIMEOUT);

  it("refuses a write-scope call when the token only has admin:members", async () => {
    // No inventory:write tool exists yet (inventory tools arrive in the next build step), so
    // the missing-scope challenge is exercised on a tool whose required scope is known.
    const adminOnly = { ...ALICE, scopes: [SCOPES.ADMIN_MEMBERS] };
    const { status, response, raw } = await callTool(34, "get_company_settings", {}, adminOnly);
    expect(status, raw).toBe(403);
    expect(response.headers.get("www-authenticate")).toContain(`scope="${SCOPES.INVENTORY_READ}"`);
  }, TIMEOUT);

  it("is refused a read tool with a write-only token", async () => {
    const noRead = { ...ALICE, scopes: [SCOPES.INVENTORY_WRITE] };
    const { status, response, raw } = await callTool(33, "get_company_settings", {}, noRead);
    expect(status, raw).toBe(403);
    expect(response.headers.get("www-authenticate")).toContain(`scope="${SCOPES.INVENTORY_READ}"`);
  }, TIMEOUT);

  it("still reaches a tool whose scope it holds", async () => {
    const adminOnly = { ...ALICE, scopes: [SCOPES.ADMIN_MEMBERS] };
    const { status, raw, body } = await callTool(32, "list_company_members", {}, adminOnly);
    expect(status, raw).toBe(200);
    expect(toolResult(body)?.isError, raw).not.toBe(true);
  }, TIMEOUT);
});

describe("a staff member who consented to every scope is still not a manager", () => {
  it("is refused the manager-only member list, because the scope is not the role", async () => {
    // BOB is staff in company A. The test caller carries every scope by default, so the
    // only thing that can stop him is the role check inside the tool.
    const { status, raw, body } = await callTool(35, "list_company_members", {}, BOB);
    expect(status, raw).toBe(200);
    expect(toolResult(body)?.isError, raw).toBe(true);
    expect(textOf(toolResult(body))).toMatch(/403/);
  }, TIMEOUT);
});

describe("the real front door (Better Auth, not the test double)", () => {
  const config = { baseURL: "http://localhost", secret: "test-secret-at-least-32-characters-long", allowLoopbackRedirects: true };

  function guard() {
    return createGuard(createAuth(config, env.DB), config);
  }

  it("answers 401 and advertises the discovery document when there is no token", async () => {
    const response = await guard()(new Request("http://localhost/mcp", { method: "POST" }), async () => {
      throw new Error("a request without a token must never reach the server");
    });
    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toContain(
      'resource_metadata="http://localhost/.well-known/oauth-protected-resource/mcp"',
    );
  }, TIMEOUT);

  it("answers 401 for a token that was not signed by this server", async () => {
    const request = new Request("http://localhost/mcp", {
      method: "POST",
      headers: { authorization: "Bearer this.is.not-a-real-token" },
    });
    const response = await guard()(request, async () => {
      throw new Error("an unverifiable token must never reach the server");
    });
    expect(response.status).toBe(401);
  }, TIMEOUT);
});
