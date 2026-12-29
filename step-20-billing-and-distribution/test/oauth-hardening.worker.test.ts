import { beforeAll, describe, expect, it } from "vitest";
import { env } from "cloudflare:workers";
import { createApp } from "../src/app";
import { createAuth } from "../src/auth/auth";
import { CHALLENGE_SCOPES } from "../src/auth/config";
import type { Guard } from "../src/auth/guard";
import type { AuthLike } from "../src/auth/types";
import { createHandler } from "../src/handler";
import type { Directory } from "../src/tenant";
import authSchema from "../migrations/0001_better_auth.sql?raw";
import tenantSchema from "../migrations/0002_tenants.sql?raw";
import ssoSchema from "../migrations/0003_sso_provider.sql?raw";

// The real OAuth routes, through the real app, with real D1. These tests exist because
// `test/helpers.ts` replaces Better Auth's handler with a 404 stub, so the app-level tests
// never reach `/api/auth/*` or the discovery documents.
//
// Every request gets its own `cf-connecting-ip` unless a test is deliberately exercising the
// rate limiter. That keeps the 10-per-hour registration limit from leaking between cases while
// still using the same rate-limit headers Cloudflare sends in production.

const TIMEOUT = 30_000;
const config = {
  baseURL: "http://localhost",
  secret: "test-secret-at-least-32-characters-long",
};

const mcpHandler = createHandler();

// Better Auth refuses to start unless its whole schema exists, so apply the real D1
// migrations (the same files `npm run db:migrate:local` applies). These files have no
// semicolons inside string literals, so splitting on `;` is safe.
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

// TEST-NET-2 addresses, unique per functional request, so each has its own rate-limit bucket
// without changing the production rules. The tests below make far fewer than 250 requests.
let nextIpSuffix = 0;
function freshIp(): string {
  nextIpSuffix += 1;
  return `198.51.100.${nextIpSuffix}`;
}

// The real app wiring for auth and discovery routes. The /mcp pieces are never reached here,
// so they are minimal stand-ins; `authHandler` is the real Better Auth handler.
function authApp(allowLoopbackRedirects = true) {
  return createApp((bindings) => {
    const auth = createAuth({ ...config, allowLoopbackRedirects }, bindings.DB);
    return {
      guard: (async () => new Response("not used", { status: 401 })) as Guard,
      directory: {} as Directory,
      auth: auth as unknown as AuthLike,
      authHandler: (request) => auth.handler(request),
      settingsCache: undefined,
      userState: bindings.USER_STATE,
    };
  }, mcpHandler);
}

async function authFetch(
  path: string,
  init: RequestInit = {},
  options: { ip?: string; allowLoopbackRedirects?: boolean } = {},
) {
  const headers = new Headers(init.headers);
  headers.set("cf-connecting-ip", options.ip ?? freshIp());
  const app = authApp(options.allowLoopbackRedirects ?? true);
  const request = new Request(new URL(path, config.baseURL), { ...init, headers });
  return app.fetch(request, env, {} as ExecutionContext);
}

async function register(
  body: unknown,
  options: { ip?: string; allowLoopbackRedirects?: boolean } = {},
) {
  return authFetch(
    "/api/auth/oauth2/register",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    },
    options,
  );
}

describe("OAuth discovery metadata", () => {
  it("advertises dynamic registration and does not advertise CIMD", async () => {
    for (const path of [
      "/.well-known/oauth-authorization-server/api/auth",
      "/api/auth/.well-known/oauth-authorization-server",
      "/api/auth/.well-known/openid-configuration",
    ]) {
      const response = await authFetch(path, { method: "GET" });
      expect(response.status, path).toBe(200);
      const metadata = (await response.json()) as Record<string, unknown>;
      expect(metadata.registration_endpoint, path).toBe("http://localhost/api/auth/oauth2/register");
      expect(metadata, path).not.toHaveProperty("client_id_metadata_document_supported");
    }
  }, TIMEOUT);
});

describe("dynamic client registration at POST /api/auth/oauth2/register", () => {
  it("accepts each pinned Claude and ChatGPT callback", async () => {
    const allowed = [
      "https://claude.ai/api/mcp/auth_callback",
      "https://claude.com/api/mcp/auth_callback",
      "https://chatgpt.com/connector_platform_oauth_redirect",
      "https://chatgpt.com/connector/oauth/abc_123-XYZ",
    ];
    for (const callback of allowed) {
      const response = await register({ redirect_uris: [callback], client_name: "Connector test" });
      expect(response.status, callback).toBe(201);
      const body = (await response.json()) as {
        client_id?: string;
        redirect_uris?: string[];
        scope?: string;
      };
      expect(body.client_id, callback).toEqual(expect.any(String));
      expect(body.redirect_uris, callback).toContain(callback);
      // The registration policy allows all configured challenge scopes. Consent and the
      // per-tool scope checks still bound what any issued token can do.
      expect(body.scope, callback).toBe(CHALLENGE_SCOPES.join(" "));
    }
  }, TIMEOUT);

  it("accepts a loopback callback only when the Worker runs on localhost", async () => {
    const loopback = "http://localhost:6274/oauth/callback";
    const local = await register({ redirect_uris: [loopback] }, { allowLoopbackRedirects: true });
    expect(local.status).toBe(201);

    const deployed = await register({ redirect_uris: [loopback] }, { allowLoopbackRedirects: false });
    expect(deployed.status).toBe(400);
    const body = (await deployed.json()) as { error?: string };
    expect(body.error).toBe("invalid_redirect_uri");
  }, TIMEOUT);

  it("refuses a callback that is not Claude's or ChatGPT's", async () => {
    const response = await register({ redirect_uris: ["https://evil.example/callback"] });
    expect(response.status).toBe(400);
    const body = (await response.json()) as { error?: string; client_id?: string };
    expect(body.error).toBe("invalid_redirect_uri");
    expect(body.client_id).toBeUndefined();
  }, TIMEOUT);

  it("refuses empty and missing redirect URI lists", async () => {
    for (const body of [{ redirect_uris: [] }, { client_name: "No callbacks" }]) {
      const response = await register(body);
      expect(response.status, JSON.stringify(body)).toBe(400);
      const parsed = (await response.json()) as { error?: string };
      expect(parsed.error, JSON.stringify(body)).toBe("invalid_redirect_uri");
    }
  }, TIMEOUT);

  it("refuses malformed redirect URIs and non-string entries", async () => {
    const cases: unknown[] = [
      { redirect_uris: ["not a url"] },
      { redirect_uris: [42] },
      { redirect_uris: ["https://claude.ai/api/mcp/auth_callback", 42] },
    ];
    for (const body of cases) {
      const response = await register(body);
      expect(response.status, JSON.stringify(body)).toBe(400);
      const parsed = (await response.json()) as { error?: string };
      expect(parsed.error, JSON.stringify(body)).toBe("invalid_redirect_uri");
    }
  }, TIMEOUT);

  it("refuses a mixed list with one disallowed callback, and a mixed loopback list on a deployed Worker", async () => {
    const mixed = await register({
      redirect_uris: [
        "https://claude.ai/api/mcp/auth_callback",
        "https://evil.example/callback",
      ],
    });
    expect(mixed.status).toBe(400);
    expect(((await mixed.json()) as { error?: string }).error).toBe("invalid_redirect_uri");

    const mixedLoopback = await register(
      {
        redirect_uris: [
          "https://claude.ai/api/mcp/auth_callback",
          "http://localhost:6274/oauth/callback",
        ],
      },
      { allowLoopbackRedirects: false },
    );
    expect(mixedLoopback.status).toBe(400);
    expect(((await mixedLoopback.json()) as { error?: string }).error).toBe("invalid_redirect_uri");
  }, TIMEOUT);
});

describe("OAuth endpoint rate limits", () => {
  const rejectedBody = JSON.stringify({ redirect_uris: ["https://evil.example/callback"] });

  async function attempt(path: string, ip: string, init: RequestInit = {}) {
    return authFetch(path, init, { ip });
  }

  it("limits registration to 10 attempts per hour per IP, refused attempts included", async () => {
    const ip = "203.0.113.10";
    for (let attemptNumber = 1; attemptNumber <= 10; attemptNumber += 1) {
      const response = await attempt("/api/auth/oauth2/register", ip, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: rejectedBody,
      });
      expect(response.status, `attempt ${attemptNumber}`).toBe(400);
    }

    const limited = await attempt("/api/auth/oauth2/register", ip, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: rejectedBody,
    });
    expect(limited.status).toBe(429);
    expect(await limited.text()).toContain("Too many requests");
    expect(Number(limited.headers.get("x-retry-after"))).toBeGreaterThan(0);

    // The bucket is per IP: a different caller still reaches the registration validation.
    const other = await attempt("/api/auth/oauth2/register", "203.0.113.11", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: rejectedBody,
    });
    expect(other.status).toBe(400);
  }, TIMEOUT);

  it("limits authorization requests to 100 per hour per IP", async () => {
    const ip = "203.0.113.20";
    for (let attemptNumber = 1; attemptNumber <= 100; attemptNumber += 1) {
      const response = await attempt("/api/auth/oauth2/authorize", ip);
      expect(response.status, `attempt ${attemptNumber}`).not.toBe(429);
    }
    const limited = await attempt("/api/auth/oauth2/authorize", ip);
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get("x-retry-after"))).toBeGreaterThan(0);

    const other = await attempt("/api/auth/oauth2/authorize", "203.0.113.21");
    expect(other.status).not.toBe(429);
  }, TIMEOUT);

  it("limits token requests to 50 per hour per IP", async () => {
    const ip = "203.0.113.30";
    const init: RequestInit = {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: "grant_type=authorization_code",
    };
    for (let attemptNumber = 1; attemptNumber <= 50; attemptNumber += 1) {
      const response = await attempt("/api/auth/oauth2/token", ip, init);
      expect(response.status, `attempt ${attemptNumber}`).not.toBe(429);
    }
    const limited = await attempt("/api/auth/oauth2/token", ip, init);
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get("x-retry-after"))).toBeGreaterThan(0);

    const other = await attempt("/api/auth/oauth2/token", "203.0.113.31", init);
    expect(other.status).not.toBe(429);
  }, TIMEOUT);

  it("limits email sign-in to 10 attempts per minute per IP", async () => {
    const ip = "203.0.113.40";
    const init: RequestInit = {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    };
    for (let attemptNumber = 1; attemptNumber <= 10; attemptNumber += 1) {
      const response = await attempt("/api/auth/sign-in/email", ip, init);
      expect(response.status, `attempt ${attemptNumber}`).not.toBe(429);
    }
    const limited = await attempt("/api/auth/sign-in/email", ip, init);
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get("x-retry-after"))).toBeGreaterThan(0);

    const other = await attempt("/api/auth/sign-in/email", "203.0.113.41", init);
    expect(other.status).not.toBe(429);
  }, TIMEOUT);
});
