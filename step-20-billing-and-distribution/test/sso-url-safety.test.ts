import assert from "node:assert/strict";
import { test } from "node:test";
import type { McpServer, ServerContext } from "@modelcontextprotocol/server";
import type { AuthLike } from "../src/auth/types.js";
import type { ConfirmationService } from "../src/confirmation.js";
import type { RequestContext } from "../src/context.js";
import { runWithRequestContext } from "../src/context.js";
import type { Identity } from "../src/tenant.js";
import type { UserState } from "../src/user-state/durable-object.js";
import { FakeDirectory } from "./fakes.js";
import { registerLinkCompanySsoProvider } from "../src/tools/link-company-sso.js";

// Step 16, prompt 7: R2 and R9. Linking an identity provider makes Better Auth fetch the
// issuer and the discovery document, so the admin-supplied address is a second SSRF path
// (the first is the webhook callback). The address is checked before the person is asked to
// confirm, so a refused address costs no confirmation and no write.

const ADMIN: Identity = {
  userId: "user_sso_url",
  orgId: "org_sso_url",
  role: "admin",
  tier: "shared",
};

const VALID = {
  provider_id: "acme-oidc",
  issuer: "https://idp.example.com",
  domain: "example.com",
  client_id: "client-123",
  client_secret: "client-secret-not-real",
};

function harness() {
  const handlers = new Map<string, (input: unknown, ctx?: ServerContext) => Promise<unknown>>();
  let confirmations = 0;
  let providerCalls = 0;

  // Every call the handler makes to the auth layer is counted, so a test can prove the
  // refused address never reached Better Auth.
  const auth = {
    get $context() {
      providerCalls += 1;
      return Promise.reject(new Error("the auth layer must not be reached"));
    },
    api: {
      registerSSOProvider() {
        providerCalls += 1;
        throw new Error("the auth layer must not be reached");
      },
    },
  } as unknown as AuthLike;

  const confirmation: ConfirmationService = {
    async check() {
      confirmations += 1;
      return { confirmed: true };
    },
    async verify() {
      return undefined;
    },
    async promptUrl() {
      return null;
    },
    async verifyRequest(): Promise<never> {
      throw new Error("not used in this test");
    },
  };

  const server = {
    registerTool(name: string, _config: unknown, handler: (input: unknown) => Promise<unknown>) {
      handlers.set(name, handler);
    },
  } as unknown as McpServer;

  registerLinkCompanySsoProvider(server, confirmation, ADMIN, auth);

  return {
    handler: handlers.get("link_company_oidc_provider"),
    confirmations: () => confirmations,
    providerCalls: () => providerCalls,
  };
}

function resultOf(value: unknown) {
  return value as { isError?: boolean; content: Array<{ text: string }> };
}

// The handler ran inside createServer() in production, so the request context supplies the
// caller's own Durable Object. Its write counter allows the call; the limit itself is
// covered by test/user-state-rate-limit.test.ts and must not be what stops this one.
const userState = {
  getByName: () => ({
    consumeWrite: async () => ({ allowed: true, remaining: 19 }),
  }),
} as unknown as DurableObjectNamespace<UserState>;

function callWithContext(handler: (input: unknown, ctx?: ServerContext) => Promise<unknown>, input: unknown) {
  const context: RequestContext = {
    identity: ADMIN,
    directory: new FakeDirectory(),
    requestId: "request-sso-url",
    auth: {} as AuthLike,
    settingsCache: undefined,
    userState,
  };
  return runWithRequestContext(context, () => handler(input, {} as ServerContext));
}

test("a private or insecure issuer is refused before the confirmation", async () => {
  for (const issuer of [
    "http://idp.example.com",
    "https://127.0.0.1",
    "https://169.254.169.254/latest/meta-data/",
    "https://idp.internal",
    "https://idp.example.com:8443",
    "https://user:pass@idp.example.com",
  ]) {
    const { handler, confirmations, providerCalls } = harness();
    assert.ok(handler);

    const result = resultOf(await callWithContext(handler, { ...VALID, issuer }));
    assert.strictEqual(result.isError, true, issuer);
    assert.match(result.content[0]?.text ?? "", /OIDC issuer/, issuer);
    assert.strictEqual(confirmations(), 0, `no confirmation for ${issuer}`);
    assert.strictEqual(providerCalls(), 0, `no provider call for ${issuer}`);
  }
});

test("a private discovery endpoint is refused even when the issuer is public", async () => {
  const { handler, confirmations } = harness();
  assert.ok(handler);

  const result = resultOf(
    await callWithContext(handler, {
      ...VALID,
      discovery_endpoint: "https://10.0.0.7/.well-known/openid-configuration",
    }),
  );
  assert.strictEqual(result.isError, true);
  assert.match(result.content[0]?.text ?? "", /discovery endpoint/);
  assert.strictEqual(confirmations(), 0);
});

test("a public https issuer and discovery endpoint pass the check", async () => {
  // The address policy must not block a real provider. The call then stops at the auth
  // layer, which this harness makes fail, proving the handler reached it.
  const { handler, confirmations, providerCalls } = harness();
  assert.ok(handler);

  const result = resultOf(
    await callWithContext(handler, {
      ...VALID,
      discovery_endpoint: "https://idp.example.com/.well-known/openid-configuration",
    }),
  );
  assert.strictEqual(result.isError, true);
  assert.match(result.content[0]?.text ?? "", /Failed to link the OIDC provider/);
  assert.strictEqual(confirmations(), 1, "a valid address must reach the confirmation");
  assert.ok(providerCalls() >= 1, "a valid address must reach the auth layer");
});
