import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createRequestStateCodec,
  type ServerContext,
} from "@modelcontextprotocol/server";
import {
  clientSupportsFormElicitation,
  CONFIRMATION_TTL_SECONDS,
  createConfirmationService,
  type ConfirmationAction,
  type ConfirmationOutcome,
  type ConfirmationService,
} from "../src/confirmation.js";
import type { Identity } from "../src/tenant.js";

// The confirmation gate on its own, without the Workers runtime or a database: what the
// person is shown, and every way a retry can fail. The tools call this through
// src/server.ts; test/confirmation.worker.test.ts proves the same decisions over HTTP.
//
// Step 16, prompt 4: a destructive tool must refuse a confirmation that is missing,
// edited, expired, for another tool, for other arguments, or offered by another person or
// company, and it must fail closed when the signing secret is not configured.

const SECRET = "confirmation-test-secret-0123456789abcdefghij"; // 48 bytes

const ALICE: Identity = { userId: "user_alice", orgId: "org_stockroom", role: "manager" };
const CAROL: Identity = { userId: "user_carol", orgId: "org_other", role: "staff" };

// The action remove_member asks about: the member's email, and the word DELETE.
const REMOVE_MEMBER: ConfirmationAction = {
  tool: "remove_member",
  args: {},
  summary: "Remove Alice from the company. They lose access on their next call.",
  word: "DELETE",
  wordLabel: "Confirmation word",
};

function serviceFor(identity: Identity): ConfirmationService {
  return createConfirmationService(SECRET, identity);
}

// A context for a client that declared form-mode elicitation and is retrying with the given
// sealed state and form answers. `requestState` is a function because that is how the SDK
// exposes it; without a verify hook it returns the raw wire string, which the service has to
// verify itself.
function formContext(state?: string, responses?: Record<string, unknown>): ServerContext {
  return {
    mcpReq: {
      // The capability rides in the request's `_meta` envelope under these exact wire keys.
      envelope: { "io.modelcontextprotocol/clientCapabilities": { elicitation: {} } },
      requestState: () => state,
      inputResponses: responses,
    },
  } as unknown as ServerContext;
}

type WireResult = {
  resultType?: string;
  content?: { type: string; text: string }[];
  structuredContent?: Record<string, unknown>;
  requestState?: string;
  inputRequests?: Record<string, { params?: { message?: string } }>;
};

function resultOf(outcome: ConfirmationOutcome): WireResult {
  assert.equal(outcome.confirmed, false, "this call must not have been confirmed");
  if (outcome.confirmed) throw new Error("unreachable");
  return outcome.result as WireResult;
}

function textOf(result: WireResult): string {
  return (result.content ?? [])
    .filter((block) => block.type === "text")
    .map((block) => block.text)
    .join("\n");
}

function tokenOf(result: WireResult): string {
  const token = result.structuredContent?.confirmation_token;
  assert.equal(typeof token, "string", "the fallback must return a token");
  return token as string;
}

// ---------------------------------------------------------------------------------------
// The first call never acts
// ---------------------------------------------------------------------------------------

test("a client without elicitation gets the summary and a token, and nothing has changed", async () => {
  const outcome = await serviceFor(ALICE).check({ ctx: undefined, action: REMOVE_MEMBER });
  const result = resultOf(outcome);

  assert.equal(result.structuredContent?.confirmation_required, true);
  assert.equal(result.structuredContent?.summary, REMOVE_MEMBER.summary);
  assert.equal(result.structuredContent?.required_confirmation_word, "DELETE");
  assert.equal(result.structuredContent?.expires_in_seconds, CONFIRMATION_TTL_SECONDS);
  assert.ok(tokenOf(result).length >= 16);

  // The text tells the model how to retry, and never pretends the action ran.
  const text = textOf(result);
  assert.match(text, /nothing has been changed yet/i);
  assert.match(text, /confirmation_token: v1\./);
  assert.match(text, /must type DELETE exactly/);
  assert.match(text, /Never fill confirmation_word yourself/);
});

test("a form-capable client gets an elicitation that names the action and the word", async () => {
  const outcome = await serviceFor(ALICE).check({ ctx: formContext(), action: REMOVE_MEMBER });
  const result = resultOf(outcome);

  assert.equal(result.resultType, "input_required");
  assert.ok(result.requestState, "input_required must carry the sealed state");
  const message = result.inputRequests?.confirm?.params?.message ?? "";
  assert.match(message, /Remove Alice from the company/);
  assert.match(message, /type DELETE exactly/);
});

// ---------------------------------------------------------------------------------------
// The retry that is allowed
// ---------------------------------------------------------------------------------------

test("the fallback token confirms the same call once with the exact word", async () => {
  const service = serviceFor(ALICE);
  const first = resultOf(await service.check({ ctx: undefined, action: REMOVE_MEMBER }));
  const token = tokenOf(first);

  const retry = await service.check({
    ctx: undefined,
    token,
    confirmationWord: "DELETE",
    action: REMOVE_MEMBER,
  });
  assert.deepEqual(retry, { confirmed: true });
});

test("a form retry with the right word confirms the call", async () => {
  const service = serviceFor(ALICE);
  const first = resultOf(await service.check({ ctx: formContext(), action: REMOVE_MEMBER }));
  const state = first.requestState as string;

  const retry = await service.check({
    ctx: formContext(state, { confirm: { action: "accept", content: { confirmation: "DELETE" } } }),
    action: REMOVE_MEMBER,
  });
  assert.deepEqual(retry, { confirmed: true });
});

test("the token and typed word are not part of what was confirmed", async () => {
  // The destructive tools pass their whole input, including confirmation_token and
  // confirmation_word, as the bound arguments. Neither may change the digest, or a retry
  // could never match; nor may changing the typed word change which action was confirmed.
  const service = serviceFor(ALICE);
  const token = tokenOf(resultOf(await service.check({ ctx: undefined, action: REMOVE_MEMBER })));

  const retry = await service.check({
    ctx: undefined,
    token,
    confirmationWord: "DELETE",
    action: {
      ...REMOVE_MEMBER,
      args: { confirmation_token: token, confirmation_word: "DELETE" },
    },
  });
  assert.deepEqual(retry, { confirmed: true });
});

test("a fallback retry must carry the exact confirmation word", async () => {
  const service = serviceFor(ALICE);
  const token = tokenOf(resultOf(await service.check({ ctx: undefined, action: REMOVE_MEMBER })));

  // Omitting the word, saying "yes" or typing the wrong case must not perform the action.
  for (const confirmationWord of [undefined, "", "yes", "delete", "DELETE please"]) {
    const refused = resultOf(
      await service.check({ ctx: undefined, token, confirmationWord, action: REMOVE_MEMBER }),
    );
    const text = textOf(refused);
    assert.match(text, /nothing was changed/i);
    assert.match(text, /DELETE/);
    assert.match(text, /Never fill confirmation_word yourself/);
  }
});

// ---------------------------------------------------------------------------------------
// The refusals
// ---------------------------------------------------------------------------------------

test("a retry with no state and no token is asked to start over, not accepted", async () => {
  const outcome = await serviceFor(ALICE).check({ ctx: undefined, action: REMOVE_MEMBER });
  assert.match(textOf(resultOf(outcome)), /nothing has been changed yet/i);
});

test("a form answer that arrives without its sealed state is refused", async () => {
  const ctx = formContext(undefined, {
    confirm: { action: "accept", content: { confirmation: "DELETE" } },
  });
  const result = resultOf(await serviceFor(ALICE).check({ ctx, action: REMOVE_MEMBER }));
  assert.match(textOf(result), /without its sealed state/i);
});

test("a token with one character changed is refused", async () => {
  const token = tokenOf(
    resultOf(await serviceFor(ALICE).check({ ctx: undefined, action: REMOVE_MEMBER })),
  );
  // Flip one character in the payload, keeping the shape and length: a forged state.
  const index = 20;
  const replacement = token[index] === "A" ? "B" : "A";
  const tampered = token.slice(0, index) + replacement + token.slice(index + 1);

  const result = resultOf(await serviceFor(ALICE).check({ ctx: undefined, token: tampered, action: REMOVE_MEMBER }));
  assert.match(textOf(result), /invalid or has expired/i);
});

test("a token from another company is refused, even for the same tool and arguments", async () => {
  // The sealed state is bound to the person who was asked. Carol replaying Alice's token
  // must not remove anyone from Alice's company.
  const alicesToken = tokenOf(
    resultOf(await serviceFor(ALICE).check({ ctx: undefined, action: REMOVE_MEMBER })),
  );

  const result = resultOf(
    await serviceFor(CAROL).check({ ctx: undefined, token: alicesToken, action: REMOVE_MEMBER }),
  );
  assert.match(textOf(result), /invalid or has expired/i);
});

test("a token for other arguments is refused", async () => {
  const token = tokenOf(
    resultOf(await serviceFor(ALICE).check({ ctx: undefined, action: REMOVE_MEMBER })),
  );

  // Same tool and person, different arguments: the confirmation covered neither.
  const result = resultOf(
    await serviceFor(ALICE).check({
      ctx: undefined,
      token,
      action: { ...REMOVE_MEMBER, args: { email: "other@example.com" } },
    }),
  );
  assert.match(textOf(result), /not the ones that were confirmed/i);
});

test("a token for another tool is refused", async () => {
  const token = tokenOf(
    resultOf(await serviceFor(ALICE).check({ ctx: undefined, action: REMOVE_MEMBER })),
  );

  const result = resultOf(
    await serviceFor(ALICE).check({
      ctx: undefined,
      token,
      action: { ...REMOVE_MEMBER, tool: "update_company_settings" },
    }),
  );
  assert.match(textOf(result), /different tool/i);
});

test("an expired token is refused", async () => {
  // A codec with a negative lifetime mints a correctly signed state that is already
  // expired: the same shape an attacker gets by waiting five minutes.
  const expired = await createRequestStateCodec<Record<string, unknown>>({
    key: SECRET,
    ttlSeconds: -1,
    bind: () => `${ALICE.orgId}\u0000${ALICE.userId}`,
  }).mint(
    {
      v: 1,
      org: ALICE.orgId,
      user: ALICE.userId,
      tool: "remove_member",
      args: await digestOf({}),
      exp: Math.floor(Date.now() / 1000) - 1,
    },
    formContext(),
  );

  const result = resultOf(await serviceFor(ALICE).check({ ctx: undefined, token: expired, action: REMOVE_MEMBER }));
  assert.match(textOf(result), /invalid or has expired/i);
});

test("a declined form changes nothing", async () => {
  const first = resultOf(await serviceFor(ALICE).check({ ctx: formContext(), action: REMOVE_MEMBER }));
  const state = first.requestState as string;

  const result = resultOf(
    await serviceFor(ALICE).check({ ctx: formContext(state, { confirm: { action: "decline" } }), action: REMOVE_MEMBER }),
  );
  assert.match(textOf(result), /declined or cancelled/i);
});

test("the wrong word changes nothing", async () => {
  const first = resultOf(await serviceFor(ALICE).check({ ctx: formContext(), action: REMOVE_MEMBER }));
  const state = first.requestState as string;

  const result = resultOf(
    await serviceFor(ALICE).check({
      ctx: formContext(state, { confirm: { action: "accept", content: { confirmation: "YES" } } }),
      action: REMOVE_MEMBER,
    }),
  );
  assert.match(textOf(result), /did not match/i);
  assert.match(textOf(result), /DELETE/);
});

// ---------------------------------------------------------------------------------------
// Fail closed when the secret is missing
// ---------------------------------------------------------------------------------------

test("a missing or short secret refuses every destructive action", async () => {
  for (const service of [
    createConfirmationService(undefined, ALICE),
    createConfirmationService("too-short", ALICE),
  ]) {
    assert.ok(service.unavailableReason, "the service must say it cannot confirm");

    const result = resultOf(await service.check({ ctx: formContext(), action: REMOVE_MEMBER }));
    assert.match(textOf(result), /confirmation secret is not configured/i);
    await assert.rejects(service.verify("v1.anything.anything", formContext()));
  }
});

// ---------------------------------------------------------------------------------------
// Which clients are sent a form
// ---------------------------------------------------------------------------------------

test("only a client that declared elicitation is sent a form", () => {
  const withCapabilities = (capabilities: unknown) =>
    ({ mcpReq: { envelope: { "io.modelcontextprotocol/clientCapabilities": capabilities } } }) as unknown as ServerContext;

  assert.equal(clientSupportsFormElicitation(undefined), false);
  assert.equal(clientSupportsFormElicitation(withCapabilities({})), false);
  // An empty elicitation object is the backwards-compatible way to declare form mode.
  assert.equal(clientSupportsFormElicitation(withCapabilities({ elicitation: {} })), true);
  assert.equal(clientSupportsFormElicitation(withCapabilities({ elicitation: { form: {} } })), true);
  // URL mode alone is not a promise to render a form.
  assert.equal(clientSupportsFormElicitation(withCapabilities({ elicitation: { url: {} } })), false);
});

// The same canonical digest the service uses, so the expired-state test can reproduce a
// state whose arguments match the call it is offered for.
async function digestOf(args: Record<string, unknown>): Promise<string> {
  const canonical = `{${Object.keys(args)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${JSON.stringify(args[key])}`)
    .join(",")}}`;
  const bytes = new TextEncoder().encode(canonical);
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}
