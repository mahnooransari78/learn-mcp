import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { createHandler } from "../src/handler";
import { testApp } from "./helpers";

const TIMEOUT = 30_000;

function expectSecurityHeaders(response: Response, { https }: { https: boolean }) {
  expect(response.headers.get("x-frame-options")).toBe("DENY");
  expect(response.headers.get("x-content-type-options")).toBe("nosniff");
  expect(response.headers.get("referrer-policy")).toBe("no-referrer");
  expect(response.headers.get("x-permitted-cross-domain-policies")).toBe("none");
  if (https) {
    expect(response.headers.get("strict-transport-security")).toContain("max-age=31536000");
  } else {
    expect(response.headers.get("strict-transport-security")).toBeNull();
  }
}

const ROUTES = [
  "/",
  "/sign-in",
  "/sign-out",
  "/select-company",
  "/consent",
  "/api/auth/get-session",
  "/.well-known/oauth-protected-resource",
  "/not-a-route",
  "/mcp",
];

describe("security headers", () => {
  it("adds the shared headers to every route over HTTP, without HSTS", async () => {
    const app = testApp();
    for (const path of ROUTES) {
      const response = await app(new Request(`http://localhost${path}`));
      expectSecurityHeaders(response, { https: false });
    }
  }, TIMEOUT);

  it("adds HSTS to every route over HTTPS", async () => {
    const app = testApp();
    for (const path of ROUTES) {
      const response = await app(new Request(`https://localhost${path}`));
      expectSecurityHeaders(response, { https: true });
    }
  }, TIMEOUT);

  it("keeps the page CSP, including a nonce and frame-ancestors, on HTML pages", async () => {
    const app = testApp();
    for (const path of ["/sign-in", "/sign-out", "/select-company", "/consent"]) {
      const response = await app(new Request(`https://localhost${path}`));
      const csp = response.headers.get("content-security-policy") ?? "";
      expect(csp, path).toContain("default-src 'none'");
      expect(csp, path).toContain("script-src 'nonce-");
      expect(csp, path).toContain("frame-ancestors 'none'");
      expectSecurityHeaders(response, { https: true });
    }
  }, TIMEOUT);

  it("explains an expired connection link on the sign-in and consent pages", async () => {
    const app = testApp();
    for (const path of ["/sign-in", "/consent"]) {
      const response = await app(new Request(`https://localhost${path}`));
      const html = await response.text();
      expect(html, path).toContain("result.data.error === 'invalid_signature'");
      expect(html, path).toContain("This connection link has expired");
    }
  }, TIMEOUT);

  it("adds the shared headers to the misconfiguration error too", async () => {
    const app = createApp(
      () => {
        throw new Error("missing environment");
      },
      createHandler(),
    );
    const ctx = { waitUntil() {}, passThroughOnException() {}, props: {} } as unknown as ExecutionContext;
    const originalError = console.error;
    console.error = () => {};
    try {
      const response = await app.fetch(new Request("https://localhost/mcp"), env as never, ctx);
      expect(response.status).toBe(500);
      expectSecurityHeaders(response, { https: true });
    } finally {
      console.error = originalError;
    }
  }, TIMEOUT);
});
