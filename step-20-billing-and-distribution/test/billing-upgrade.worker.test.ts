import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import type { Guard } from "../src/auth/guard";
import type { AuthLike } from "../src/auth/types";
import { FakeDirectory } from "./fakes";
import { COMPANY_A, COMPANY_B, mcpHandler } from "./helpers";

const ADMIN_ID = "user_upgrade_admin";
const MEMBER_ID = "user_upgrade_member";

const directory = new FakeDirectory();
directory.add(COMPANY_A, ADMIN_ID, "admin");
directory.add(COMPANY_A, MEMBER_ID, "member");

type TestSession = {
  user: { id: string };
  session: { activeOrganizationId: string };
} | null;

const auth = {
  api: {
    getSession: async ({ headers }: { headers: Headers }): Promise<TestSession> => {
      const cookie = headers.get("cookie") ?? "";
      if (cookie.includes("test_session=admin")) {
        return { user: { id: ADMIN_ID }, session: { activeOrganizationId: COMPANY_A } };
      }
      if (cookie.includes("test_session=member")) {
        return { user: { id: MEMBER_ID }, session: { activeOrganizationId: COMPANY_A } };
      }
      // An admin of company A whose active company is company B: not a member there.
      if (cookie.includes("test_session=other_company")) {
        return { user: { id: ADMIN_ID }, session: { activeOrganizationId: COMPANY_B } };
      }
      return null;
    },
  },
} as unknown as AuthLike;

const guard: Guard = async () => new Response("not used", { status: 500 });

const app = createApp(
  () => ({
    guard,
    directory,
    auth,
    authHandler: async () => new Response("not used", { status: 404 }),
    settingsCache: undefined,
    userState: env.USER_STATE,
  }),
  mcpHandler,
);

const send = (request: Request) => app.fetch(request, env, {} as ExecutionContext);

async function getUpgradePage() {
  const response = await send(new Request("http://localhost/billing/upgrade?plan=growth"));
  const html = await response.text();
  const token = /name="csrf_token" value="([^"]+)"/.exec(html)?.[1] ?? "";
  const setCookie = response.headers.get("set-cookie") ?? "";
  const cookieToken = /stockroom_billing_csrf=([^;]+)/.exec(setCookie)?.[1] ?? "";
  return { response, token, setCookie, cookieToken };
}

function postUpgrade(options: {
  token?: string;
  csrfCookie?: string;
  session?: string;
  origin?: string;
}) {
  const body = new URLSearchParams();
  if (options.token !== undefined) body.set("csrf_token", options.token);
  const cookies: string[] = [];
  if (options.csrfCookie) cookies.push(`stockroom_billing_csrf=${options.csrfCookie}`);
  if (options.session) cookies.push(`test_session=${options.session}`);
  const headers = new Headers({ "content-type": "application/x-www-form-urlencoded" });
  if (options.origin) headers.set("origin", options.origin);
  if (cookies.length > 0) headers.set("cookie", cookies.join("; "));
  return send(
    new Request("http://localhost/billing/upgrade?plan=growth", {
      method: "POST",
      headers,
      body: body.toString(),
    }),
  );
}

describe("billing upgrade CSRF", () => {
  it("issues a random CSRF token in an HttpOnly cookie and the form", async () => {
    const { response, token, setCookie, cookieToken } = await getUpgradePage();
    expect(response.status).toBe(200);
    expect(token).toMatch(/^[0-9a-f]{64}$/);
    expect(cookieToken).toBe(token);
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("SameSite=Lax");
  });

  it("allows the form to follow its 303 redirect to Stripe Checkout", async () => {
    const { response } = await getUpgradePage();
    const csp = response.headers.get("content-security-policy") ?? "";
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("form-action 'self' https://checkout.stripe.com;");
    expect(csp).not.toContain("form-action *");
  });

  it("accepts a valid token from an external origin while keeping CSRF and authorization checks", async () => {
    const { token, cookieToken } = await getUpgradePage();
    const externalOrigin = "https://claude.ai";

    // A missing or mismatched CSRF token is refused before auth, even for an admin.
    const missing = await postUpgrade({ session: "admin", origin: externalOrigin });
    expect(missing.status).toBe(403);
    expect(await missing.text()).toContain("Request refused");

    const mismatched = await postUpgrade({
      token,
      csrfCookie: token.replace(/.$/, (char) => (char === "0" ? "1" : "0")),
      session: "admin",
      origin: externalOrigin,
    });
    expect(mismatched.status).toBe(403);
    expect(await mismatched.text()).toContain("Request refused");

    // A valid token passes the CSRF check, then the normal gates still apply.
    const signedOut = await postUpgrade({
      token,
      csrfCookie: cookieToken,
      origin: externalOrigin,
    });
    expect(signedOut.status).toBe(401);
    expect(await signedOut.text()).toContain("Sign in required");

    const member = await postUpgrade({
      token,
      csrfCookie: cookieToken,
      session: "member",
      origin: externalOrigin,
    });
    expect(member.status).toBe(403);
    expect(await member.text()).toContain("Only an owner or admin can upgrade");

    const otherCompany = await postUpgrade({
      token,
      csrfCookie: cookieToken,
      session: "other_company",
      origin: externalOrigin,
    });
    const otherText = await otherCompany.text();
    expect(otherCompany.status).toBe(403);
    expect(otherText).toContain("Not a member of this company");
    expect(otherText).not.toContain("Request refused");
  });
});
