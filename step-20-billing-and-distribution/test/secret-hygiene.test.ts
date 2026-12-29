import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { McpServer, ServerContext } from "@modelcontextprotocol/server";
import type { AuthLike } from "../src/auth/types.js";
import type { ConfirmationService } from "../src/confirmation.js";
import type { RequestContext } from "../src/context.js";
import { runWithRequestContext } from "../src/context.js";
import type { Identity } from "../src/tenant.js";
import type { UserState } from "../src/user-state/durable-object.js";
import { FakeDirectory } from "./fakes.js";
import {
  logDatabaseFailure,
  logDurableObjectFailure,
  redactSecrets,
  safeErrorDetails,
  safeErrorMessage,
} from "../src/tools/errors.js";
import { registerInviteMember, registerRemoveMember } from "../src/tools/company-membership.js";
import { registerLinkCompanySsoProvider } from "../src/tools/link-company-sso.js";

// Step 16, prompt 6: a secret must never reach a log line or a tool result.
//
// The log helpers are tested directly, and the three admin tools whose catch blocks used to
// log the raw error object are driven with an auth layer that fails with credentials and an
// email in the message. If the fix regresses, the captured console output or the answer the
// model sees will contain one of the sentinels below.

const ORG = "org_secret_hygiene";
const ADMIN: Identity = { userId: "user_secret_admin", orgId: ORG, role: "admin", tier: "shared" };

// Credential-shaped dummy values. None is a real credential: they exist so the tests below
// can prove each shape is redacted. The Stripe key and webhook secret are generated at
// runtime, so no scanner-shaped literal lives in the source.
const DB_URL = "postgresql://neondb_owner:sup3rs3cret@ep-test-123.neon.tech/neondb";
const BEARER = "Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1c2VyIn0.c2lnbmF0dXJl";
const STRIPE_KEY = `sk_live_${randomUUID().replaceAll("-", "")}`;
const WEBHOOK_SECRET = `whsec_${Buffer.alloc(32, 7).toString("base64")}`;
const EMAIL = "secret.person@example.com";

const LEAKY_MESSAGE = `lookup failed for ${EMAIL} using ${DB_URL} and ${BEARER}`;

const SENTINELS = [
  "sup3rs3cret",
  "ep-test-123.neon.tech",
  "eyJhbGciOiJIUzI1NiJ9",
  "secret.person@example.com",
  DB_URL,
  BEARER,
];

// An auth layer whose every call fails the way a provider can: with the connection string,
// a token and the person's email in the error message.
function leakyAuth(): AuthLike {
  return {
    get $context() {
      return Promise.reject(new Error(LEAKY_MESSAGE));
    },
    api: {
      registerSSOProvider() {
        throw new Error(LEAKY_MESSAGE);
      },
    },
  } as unknown as AuthLike;
}

// Every destructive admin tool checks the confirmation service first. This one agrees, so
// the handler reaches its catch block; the confirmation is not what is under test here.
const agreed: ConfirmationService = {
  async check() {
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

// Writes are allowed: the limiter is covered by its own tests, and it must not stop the
// handler before it reaches the error path.
const userState = {
  getByName: () => ({
    consumeWrite: async () => ({ allowed: true, remaining: 19 }),
  }),
} as unknown as DurableObjectNamespace<UserState>;

type ToolHandler = (input: any, ctx?: ServerContext) => Promise<any>;

function handlersFor(register: (server: McpServer, identity: Identity) => void): Map<string, ToolHandler> {
  const handlers = new Map<string, ToolHandler>();
  const server = {
    registerTool(name: string, _config: unknown, handler: ToolHandler) {
      handlers.set(name, handler);
    },
  } as unknown as McpServer;
  register(server, ADMIN);
  return handlers;
}

async function callInsideRequest(handler: ToolHandler, input: unknown) {
  const context: RequestContext = {
    identity: ADMIN,
    directory: new FakeDirectory(),
    requestId: randomUUID(),
    auth: leakyAuth(),
    settingsCache: undefined,
    userState,
  };
  return runWithRequestContext(context, () => handler(input));
}

function captureConsoleError(): { lines: string[]; restore: () => void } {
  const original = console.error;
  const lines: string[] = [];
  console.error = (...args: unknown[]) => {
    lines.push(args.map((arg) => (typeof arg === "string" ? arg : JSON.stringify(arg))).join(" "));
  };
  return { lines, restore: () => (console.error = original) };
}

function assertNoSentinel(text: string, label: string) {
  for (const sentinel of SENTINELS) {
    assert.equal(text.includes(sentinel), false, `${label} leaked ${sentinel}`);
  }
  for (const extra of ["sup3rs3cret", "sk_live_", "whsec_", EMAIL]) {
    assert.equal(text.includes(extra), false, `${label} leaked ${extra}`);
  }
}

test("redactSecrets removes every credential shape from a log line", () => {
  const text = [
    DB_URL,
    BEARER,
    STRIPE_KEY,
    WEBHOOK_SECRET,
    "npg_abcdefghijklmnop",
    "https://example.com/cb?token=abc123&x=1",
    "password=hunter2",
  ].join(" | ");

  const redacted = redactSecrets(text);
  for (const secret of ["sup3rs3cret", "eyJhbGciOiJIUzI1NiJ9", STRIPE_KEY, WEBHOOK_SECRET, "npg_abcdefghijklmnop", "token=abc123", "hunter2"]) {
    assert.equal(redacted.includes(secret), false, `redactSecrets left ${secret}`);
  }
  assert.match(redacted, /postgresql:\/\/\[redacted\]@/);
});

test("safeErrorMessage is redacted and bounded", () => {
  const message = safeErrorMessage(new Error(LEAKY_MESSAGE));
  // Credentials go; an email is personal data, not a credential, so this helper does not
  // claim to remove it. The log sites fixed in this step never log the message at all.
  assert.equal(message.includes("sup3rs3cret"), false);
  assert.equal(message.includes("eyJhbGciOiJIUzI1NiJ9"), false);

  const bounded = safeErrorMessage(new Error("x".repeat(1_000)));
  assert.ok(bounded.length <= 303, `expected a bounded message, got ${bounded.length} characters`);
});

test("safeErrorDetails keeps identifiers and drops the message, detail and parameters", () => {
  const error = Object.assign(new Error(LEAKY_MESSAGE), {
    code: "08006",
    constraint: "users_email_key",
    detail: `Key (email)=(${EMAIL}) already exists`,
    parameters: [DB_URL],
  });

  const details = safeErrorDetails(error);
  assert.deepEqual(details, {
    name: "Error",
    code: "08006",
    constraint: "users_email_key",
  });
  assert.equal(JSON.stringify(details).includes(EMAIL), false);
});

test("logDatabaseFailure and logDurableObjectFailure never print the error message or row values", () => {
  const captured = captureConsoleError();
  try {
    const error = Object.assign(new Error(LEAKY_MESSAGE), {
      code: "23505",
      constraint: "orders_source_ref_key",
      detail: `Key (source_ref)=(${EMAIL}) already exists`,
    });
    logDatabaseFailure("secret_hygiene.test", error);
    logDurableObjectFailure("secret_hygiene.test", error);
  } finally {
    captured.restore();
  }

  assert.equal(captured.lines.length, 2);
  assertNoSentinel(captured.lines.join("\n"), "safe log helpers");
  assert.match(captured.lines[0] ?? "", /23505/);
});

test("invite_member logs no secret and returns a generic error when auth fails", async () => {
  const handlers = handlersFor((server, identity) =>
    registerInviteMember(server, identity, leakyAuth()),
  );
  const handler = handlers.get("invite_member");
  assert.ok(handler);

  const captured = captureConsoleError();
  let result: any;
  try {
    result = await callInsideRequest(handler, { email: EMAIL, role: "member" });
  } finally {
    captured.restore();
  }

  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /Failed to create the invitation/);
  assertNoSentinel(JSON.stringify(result), "invite_member tool result");
  assertNoSentinel(captured.lines.join("\n"), "invite_member log");
  assert.match(captured.lines.join("\n"), /invite_member/);
});

test("remove_member logs no secret and returns a generic error when auth fails", async () => {
  const handlers = handlersFor((server, identity) =>
    registerRemoveMember(server, agreed, identity, leakyAuth()),
  );
  const handler = handlers.get("remove_member");
  assert.ok(handler);

  const captured = captureConsoleError();
  let result: any;
  try {
    result = await callInsideRequest(handler, { email: EMAIL });
  } finally {
    captured.restore();
  }

  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /Failed to remove the member/);
  assertNoSentinel(JSON.stringify(result), "remove_member tool result");
  assertNoSentinel(captured.lines.join("\n"), "remove_member log");
});

test("link_company_oidc_provider logs no secret and returns a generic error when the provider fails", async () => {
  const handlers = handlersFor((server, identity) =>
    registerLinkCompanySsoProvider(server, agreed, identity, leakyAuth()),
  );
  const handler = handlers.get("link_company_oidc_provider");
  assert.ok(handler);

  const captured = captureConsoleError();
  let result: any;
  try {
    result = await callInsideRequest(handler, {
      provider_id: "acme-oidc",
      issuer: "https://idp.example.com",
      domain: "example.com",
      client_id: "client-123",
      client_secret: "client-sup3rs3cret",
    });
  } finally {
    captured.restore();
  }

  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /Failed to link the OIDC provider/);
  assertNoSentinel(JSON.stringify(result), "link_company_oidc_provider tool result");
  assert.equal(JSON.stringify(result).includes("client-sup3rs3cret"), false);
  assertNoSentinel(captured.lines.join("\n"), "link_company_oidc_provider log");
  assert.equal(captured.lines.join("\n").includes("client-sup3rs3cret"), false);
});
