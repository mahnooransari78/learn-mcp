import { describe, expect, it } from "vitest";
import { env } from "cloudflare:workers";
import { createAuth } from "../src/auth/auth";
import { createGuard, requireScope } from "../src/auth/guard";
import { SCOPES } from "../src/auth/config";
import { ALICE, BOB, callTool, textOf, toolResult } from "./helpers";

const TIMEOUT = 30_000;

describe("each tool names the scope it needs", () => {
  it("builds no challenge when the token already holds the scope", () => {
    const challenge = requireScope(SCOPES.SALES_WRITE);
    expect(challenge({ authInfo: { scopes: ["openid", SCOPES.SALES_WRITE] } })).toBeUndefined();
  });

  it("builds a challenge naming the missing scope", () => {
    const challenge = requireScope(SCOPES.SALES_WRITE);
    expect(challenge({ authInfo: { scopes: [SCOPES.SALES_READ] } })).toEqual({
      scopes: [SCOPES.SALES_WRITE],
      errorDescription: expect.stringContaining(SCOPES.SALES_WRITE),
    });
  });

  it("leaves an unauthenticated request to the authentication gate", () => {
    expect(requireScope(SCOPES.SALES_WRITE)({})).toBeUndefined();
  });
});

describe("a token with too few scopes", () => {
  it("is refused on a write tool with a 403 that names the scope to ask for", async () => {
    const readOnly = { ...ALICE, scopes: [SCOPES.SALES_READ] };
    const { status, response, raw } = await callTool(
      30,
      "create_order",
      { customer_id: "00000000-0000-0000-0000-000000000000", lines: [] },
      readOnly,
    );
    expect(status, raw).toBe(403);
    const challenge = response.headers.get("www-authenticate") ?? "";
    expect(challenge).toContain('error="insufficient_scope"');
    expect(challenge).toContain(`scope="${SCOPES.SALES_WRITE}"`);
    // The 403 points at the discovery document, so a client can find the authorization server.
    expect(challenge).toContain("resource_metadata=");
  }, TIMEOUT);

  it("is refused on an admin tool, and the tool never runs", async () => {
    const noAdmin = { ...ALICE, scopes: [SCOPES.SALES_READ, SCOPES.SALES_WRITE] };
    const { status, response, raw, body } = await callTool(31, "list_company_members", {}, noAdmin);
    expect(status, raw).toBe(403);
    expect(body?.result).toBeUndefined();
    expect(response.headers.get("www-authenticate")).toContain(`scope="${SCOPES.ADMIN_MEMBERS}"`);
  }, TIMEOUT);

  it("is refused on a widget tool too", async () => {
    // The widget tools are registered through `registerAppTool`, so this proves the
    // wrapper forwards `scopeChallenge` to the underlying SDK registration.
    const noRead = { ...ALICE, scopes: [SCOPES.SALES_WRITE] };
    const { status, response, raw } = await callTool(33, "list_orders", {}, noRead);
    expect(status, raw).toBe(403);
    expect(response.headers.get("www-authenticate")).toContain(`scope="${SCOPES.SALES_READ}"`);
  }, TIMEOUT);

  it("still reaches a tool whose scope it holds", async () => {
    const adminOnly = { ...ALICE, scopes: [SCOPES.ADMIN_MEMBERS] };
    const { status, raw, body } = await callTool(32, "list_company_members", {}, adminOnly);
    expect(status, raw).toBe(200);
    expect(toolResult(body)?.isError, raw).not.toBe(true);
  }, TIMEOUT);

  it("refuses schema discovery to a token without admin:members", async () => {
    const readWrite = { ...ALICE, scopes: [SCOPES.SALES_READ, SCOPES.SALES_WRITE] };
    const { status, response, raw } = await callTool(34, "describe_schema", {}, readWrite);
    expect(status, raw).toBe(403);
    expect(response.headers.get("www-authenticate")).toContain(`scope="${SCOPES.ADMIN_MEMBERS}"`);
  }, TIMEOUT);
});

describe("a member who consented to every scope is still not an admin", () => {
  it("is refused schema discovery, because the scope is not the role", async () => {
    // BOB is a plain member of company A. The test caller carries every scope by default,
    // so the only thing that can stop him is the role check inside the tool.
    const { status, raw, body } = await callTool(35, "describe_schema", {}, BOB);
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
