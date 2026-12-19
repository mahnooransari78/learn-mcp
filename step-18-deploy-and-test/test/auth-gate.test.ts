import { beforeAll, describe, expect, it } from "vitest";
import { env } from "cloudflare:workers";
import { isAllowedRedirectUri } from "../src/auth/redirects";
import { isSafeId, parseRole, tenantEnvelope, tenantKey, tenantObjectName, userPrefix } from "../src/tenant";
import { ALICE, BOB, COMPANY_A, buildRequest, callTool, directory, listTools, rpc, testApp, textOf, toolResult } from "./helpers";

const TIMEOUT = 30_000;

// The first use of env.USER_STATE starts the Durable Object's isolate and loads the
// Worker's entry module. On a loaded machine that one-time startup can take longer than a
// single test's timeout, and it is not what any test here is measuring. Warm the object once
// in setup so each test below starts against an already-started runtime.
beforeAll(async () => {
  const warmup = env.USER_STATE.getByName(
    tenantObjectName({ orgId: COMPANY_A, userId: "user_warmup" }),
  );
  await warmup.consumeRead();
}, 120_000);

describe("the front door of /mcp", () => {
  it("describes this step's server at /", async () => {
    const app = testApp();
    const response = await app(new Request("http://localhost/", { headers: { host: "localhost" } }));
    const text = await response.text();
    expect(response.status).toBe(200);
    expect(text).toContain("step 18");
    expect(text).not.toContain("step 16");
  }, TIMEOUT);

  it("answers 401 with a discovery challenge when there is no token", async () => {
    const { status, raw } = await rpc(1, "tools/list", {}, undefined, null);
    expect(status, raw).toBe(401);
  }, TIMEOUT);

  it("refuses a token that is not tied to a company", async () => {
    // A valid user, but the token carries no org_id claim.
    const send = testApp();
    const request = buildRequest(1, "tools/list", {}, undefined, { user: ALICE.user, org: "" });
    request.headers.delete("x-test-org");
    const response = await send(request);
    expect(response.status).toBe(403);
    expect(await response.text()).toContain("company");
  }, TIMEOUT);

  it("refuses a user who is not a member of the company in the token", async () => {
    const outsider = { user: "user_outsider", org: COMPANY_A };
    const { status, raw } = await listTools(2, outsider);
    expect(status, raw).toBe(403);
  }, TIMEOUT);

  it("refuses an id that could reach into another user's keys", async () => {
    const sneaky = { user: "user_bob:note", org: COMPANY_A };
    const { status, raw } = await listTools(3, sneaky);
    expect(status, raw).toBe(401);
  }, TIMEOUT);
});

describe("the Origin header on /mcp", () => {
  it("lets a request with no Origin through: MCP clients do not send one", async () => {
    // Every other test in this suite is also a request with no Origin, and the helper never
    // sets one. This states the rule explicitly so a future check cannot quietly break it.
    const { status, raw } = await listTools(90);
    expect(status, raw).toBe(200);
  }, TIMEOUT);

  it("lets the server's own browser origin through", async () => {
    const send = testApp();
    // A real browser opens the deployed URL, so the request URL and the Origin share a
    // host. The MCP handler checks the Host header against the same URL.
    const baseUrl = env.BETTER_AUTH_URL;
    const request = buildRequest(91, "tools/list", {}, undefined, ALICE, { baseUrl });
    request.headers.set("origin", new URL(baseUrl).origin);
    const response = await send(request);
    expect(response.status, await response.clone().text()).toBe(200);
  }, TIMEOUT);

  it("refuses another site's Origin before it even looks at the token", async () => {
    // No token on purpose: a 403 proves the Origin check ran before the 401 the guard would
    // otherwise return. `null` is the opaque origin a sandboxed iframe sends.
    for (const origin of ["https://evil.example", "null"]) {
      const send = testApp();
      const request = buildRequest(92, "tools/list", {}, undefined, null);
      request.headers.set("origin", origin);
      const response = await send(request);
      expect(response.status, origin).toBe(403);
      const body = (await response.json()) as { error?: { code?: number } };
      expect(body.error?.code).toBe(-32000);
    }
  }, TIMEOUT);
});

describe("membership and role are re-checked on every request", () => {
  it("cuts off a removed member on their very next call", async () => {
    const dana = { user: "user_dana", org: COMPANY_A };
    directory.add(COMPANY_A, dana.user, "admin");

    const before = await callTool(10, "list_company_members", {}, dana);
    expect(toolResult(before.body)?.isError, before.raw).not.toBe(true);

    directory.remove(COMPANY_A, dana.user);

    const after = await callTool(11, "list_company_members", {}, dana);
    expect(after.status, after.raw).toBe(403);
  }, TIMEOUT);

  it("takes a demotion into account on the next call", async () => {
    const erin = { user: "user_erin", org: COMPANY_A };
    directory.add(COMPANY_A, erin.user, "admin");
    const asAdmin = await callTool(12, "list_company_members", {}, erin);
    expect(toolResult(asAdmin.body)?.isError, asAdmin.raw).not.toBe(true);

    directory.add(COMPANY_A, erin.user, "member"); // demoted
    const asMember = await callTool(13, "list_company_members", {}, erin);
    expect(toolResult(asMember.body)?.isError, asMember.raw).toBe(true);
    expect(textOf(toolResult(asMember.body))).toContain("403");
  }, TIMEOUT);
});

describe("roles", () => {
  it("lets an admin list the company's members, and only that company's", async () => {
    const { raw, body } = await callTool(20, "list_company_members", {}, ALICE);
    const result = toolResult(body);
    expect(result?.isError, raw).not.toBe(true);
    const members = (result?.structuredContent as { members: { email: string }[] }).members;
    const emails = members.map((m) => m.email);
    expect(emails).toContain("alice@example.com");
    expect(emails).toContain("bob@example.com");
    expect(emails).not.toContain("carol@example.com"); // she belongs to the other company
  }, TIMEOUT);

  it("gives a plain member a 403-style error, not the list", async () => {
    const { raw, body } = await callTool(21, "list_company_members", {}, BOB);
    const result = toolResult(body);
    expect(result?.isError, raw).toBe(true);
    expect(textOf(result)).toContain("403");
    expect(textOf(result)).not.toContain("alice@example.com");
  }, TIMEOUT);

  it("takes no input, so there is no way to ask about another company", async () => {
    const { body } = await listTools(22);
    const tools = (body?.result as { tools: { name: string; inputSchema?: { properties?: object } }[] }).tools;
    const tool = tools.find((t) => t.name === "list_company_members");
    expect(Object.keys(tool?.inputSchema?.properties ?? {})).toEqual([]);
  }, TIMEOUT);

  it("no tool accepts an org_id, user_id, tenant or company argument", async () => {
    const { body } = await listTools(23);
    const tools = (body?.result as { tools: { name: string; inputSchema?: { properties?: Record<string, unknown> } }[] }).tools;
    const forbidden = new Set(["org_id", "orgId", "user_id", "userId", "tenant", "tenant_id", "tenantId", "company", "company_id", "companyId"]);
    for (const tool of tools) {
      const keys = Object.keys(tool.inputSchema?.properties ?? {});
      for (const key of keys) {
        expect(forbidden.has(key), `${tool.name} exposes forbidden tenant argument "${key}"`).toBe(false);
      }
    }
  }, TIMEOUT);
});

describe("small pure helpers", () => {
  it("accepts only ids that are safe to put in a key", () => {
    expect(isSafeId("user_abc-123")).toBe(true);
    expect(isSafeId("a:b")).toBe(false);
    expect(isSafeId("")).toBe(false);
    expect(isSafeId("x".repeat(65))).toBe(false);
    expect(isSafeId(42)).toBe(false);
  });

  it("starts every key with the company, then the user", () => {
    expect(userPrefix({ orgId: "o1", userId: "u1" })).toBe("org:o1:user:u1:");
  });

  it("builds tenant-scoped keys and rejects unsafe parts", () => {
    expect(tenantKey({ orgId: "orgA" }, "settings")).toBe("org:orgA:settings");
    expect(tenantKey({ orgId: "orgA" }, "cache", "orders", "2026")).toBe("org:orgA:cache:orders:2026");
    expect(() => tenantKey({ orgId: "orgA" }, "bad:key")).toThrow();
  });

  it("builds tenant-scoped Durable Object names", () => {
    expect(tenantObjectName({ orgId: "orgA", userId: "user1" })).toBe("org:orgA:user:user1");
    expect(tenantObjectName({ orgId: "orgA", userId: "user1" }, "org")).toBe("org:orgA");
  });

  it("builds a tenant envelope with safe ids and request id", () => {
    expect(tenantEnvelope({ orgId: "orgA", userId: "user1" }, "req_12345678")).toEqual({
      orgId: "orgA",
      userId: "user1",
      requestId: "req_12345678",
    });
    expect(() => tenantEnvelope({ orgId: "bad:org", userId: "user1" }, "req_12345678")).toThrow();
    expect(() => tenantEnvelope({ orgId: "orgA", userId: "user1" }, "short")).toThrow();
  });

  it("maps Better Auth roles to member or admin, and gives unknown roles no access", () => {
    expect(parseRole("admin")).toBe("admin");
    expect(parseRole("owner")).toBe("admin");
    expect(parseRole("member")).toBe("member");
    expect(parseRole("member,admin")).toBe("admin");
    expect(parseRole("superuser")).toBeNull();
  });

  it("allows only Claude's and ChatGPT's callbacks for a registered client", () => {
    for (const ok of [
      "https://claude.ai/api/mcp/auth_callback",
      "https://claude.com/api/mcp/auth_callback",
      "https://chatgpt.com/connector_platform_oauth_redirect",
      "https://chatgpt.com/connector/oauth/abc_123-XYZ",
    ]) {
      expect(isAllowedRedirectUri(ok, false), ok).toBe(true);
    }
    for (const bad of [
      "https://evil.example/callback",
      "https://claude.ai.evil.example/api/mcp/auth_callback",
      "https://claude.ai/api/mcp/auth_callback/extra",
      "https://chatgpt.com/connector/oauth/",
      "https://chatgpt.com/connector/oauth/a/b",
      "http://claude.ai/api/mcp/auth_callback",
    ]) {
      expect(isAllowedRedirectUri(bad, false), bad).toBe(false);
    }
  });

  it("allows a loopback callback only when the Worker itself runs on localhost", () => {
    expect(isAllowedRedirectUri("http://localhost:6274/oauth/callback", true)).toBe(true);
    expect(isAllowedRedirectUri("http://localhost:6274/oauth/callback", false)).toBe(false);
    expect(isAllowedRedirectUri("http://evil.example:6274/oauth/callback", true)).toBe(false);
  });
});
