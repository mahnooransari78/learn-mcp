// Confirmation for destructive and irreversible tools (step 16, prompt 4).
//
// The 2026-07-28 revision asks for more input with a multi-round-trip request: the tool
// returns `input_required` carrying an `elicitation/create` form and a `requestState`; the
// client shows the form to the person, then retries the call with the answers and the same
// `requestState`. `requestState` travels through the client, so on re-entry it is
// attacker-controlled input, and the spec says a server MUST integrity-protect it and MUST
// reject state that fails verification. The SDK's `createRequestStateCodec` does the
// signing (HMAC-SHA256), the expiry and the caller binding; this module adds what the person
// is shown and decides when the action may run:
//
//   - what will happen, written out, plus the word they must type back (an email, an id, or
//     the word the tool names);
//   - a sealed `requestState` bound to the company, user, tool, arguments and a five-minute
//     expiry, so state that is missing, edited, expired or replayed by another person is
//     refused before anything is written;
//   - a two-call fallback for clients that do not declare the elicitation capability: the
//     first call returns the summary and the sealed token, and the second must send that
//     token back in `confirmation_token`.
//
// A form-mode elicitation is a confirmation, never a place to collect a password, API key,
// access token or payment detail: the spec forbids those in form mode and they belong in URL
// mode. Nothing here asks for one.
//
// The sealed state is signed, not encrypted. The payload carries ids and a digest, never a
// secret, so the client can read it without being able to change it.

import {
  acceptedContent,
  CLIENT_CAPABILITIES_META_KEY,
  createRequestStateCodec,
  inputRequired,
  type CallToolResult,
  type InputRequiredResult,
  type ServerContext,
} from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import type { Identity } from "./tenant";
import { toolError } from "./tools/errors";

// Five minutes is long enough for a person to read the summary and type the word, and short
// enough that a leaked token is not a lasting key to a destructive action.
export const CONFIRMATION_TTL_SECONDS = 300;

// The key the form answer travels under, on both sides.
export const CONFIRMATION_REQUEST_KEY = "confirm";
// The key a URL-mode upgrade elicitation travels under.
export const UPGRADE_REQUEST_KEY = "upgrade";

// The form holds one flat string, so it fits every client's form UI.
const MAX_CONFIRMATION_WORD_LENGTH = 320;

// The payload sealed inside `requestState`. The codec adds its own expiry and bind tag; the
// fields here are what the handler re-checks against the live request, so a refusal can name
// a specific reason and never depends on a single check being right.
const SealedState = z.object({
  v: z.literal(1),
  org: z.string().min(1).max(64),
  user: z.string().min(1).max(64),
  tool: z.string().min(1).max(64),
  // SHA-256 of the canonical JSON arguments, so the retry must carry the same ones.
  args: z.string().regex(/^[0-9a-f]{64}$/),
  // Unix seconds. The codec also expires the whole envelope; this copy is compared here.
  exp: z.number().int().positive(),
});
type SealedState = z.infer<typeof SealedState>;

// The answer the client sends for the form, validated again on arrival: a value from a
// client is untrusted input even when the form asked for it.
const FormAnswer = z.object({
  confirmation: z.string().min(1).max(MAX_CONFIRMATION_WORD_LENGTH),
});

// What a client without elicitation support gets back from the first call. It is part of the
// destructive tools' output schemas, so both the pending and the finished answer validate.
export const confirmationPendingSchema = z.object({
  confirmation_required: z
    .literal(true)
    .describe("Nothing has changed yet: this call is waiting for confirmation."),
  confirmation_token: z
    .string()
    .describe(
      "Send this back unchanged in confirmation_token on the retry, after the person agrees.",
    ),
  summary: z.string().describe("Exactly what the action will do, written for the person."),
  expires_in_seconds: z
    .number()
    .int()
    .positive()
    .describe("How long the token stays valid."),
});
export type ConfirmationPending = z.infer<typeof confirmationPendingSchema>;

// Every destructive tool accepts the fallback token as an optional argument. The description
// is written for the model: it must never invent or edit the value.
export const confirmationTokenSchema = z
  .string()
  .min(16)
  .max(4096)
  .optional()
  .describe(
    "Leave this out on the first call. If this client cannot show a confirmation form, the " +
      "tool answers that confirmation is required and returns a confirmation_token; call " +
      "again with the same arguments and that token, after the person agrees. Never make up " +
      "or edit a token.",
  );

// A destructive tool's answer is either its normal result or the fallback's pending summary.
// Declaring both keeps the runtime's output validation honest on either path.
export function confirmableOutput<T extends z.ZodType>(schema: T) {
  return z.union([schema, confirmationPendingSchema]);
}

// Everything the person is shown, and the proof they must give. `args` is what the state is
// bound to; `summary` must say exactly what will happen, including anything that cannot be
// undone; `word` is typed back to confirm.
export interface ConfirmationAction {
  tool: string;
  args: Record<string, unknown>;
  summary: string;
  // Resolved only when the person is actually asked (for example, to state how much of
  // the monthly plan a high-usage action uses).
  usageNote?: () => Promise<string | null>;
  word: string;
  wordLabel: string;
}

export type ConfirmationOutcome =
  | { confirmed: true }
  | { confirmed: false; result: CallToolResult | InputRequiredResult };

export interface CheckConfirmationInput {
  // The tool handler's context. Absent only when a test calls the handler directly.
  ctx: ServerContext | undefined;
  // The `confirmation_token` argument from the fallback path, if the client sent one.
  token?: string;
  action: ConfirmationAction;
}

export interface UrlPromptInput {
  ctx: ServerContext | undefined;
  tool: string;
  args: Record<string, unknown>;
  message: string;
  url: string;
  requestKey?: string;
}

export interface VerifyRequestInput {
  ctx: ServerContext | undefined;
  tool: string;
  args: Record<string, unknown>;
}

export type VerifyRequestOutcome =
  | { valid: true }
  | { valid: false; result: CallToolResult };

export interface ConfirmationService {
  // `{ confirmed: true }` only when this call carries a valid, unexpired, correctly bound
  // confirmation for exactly this person, company, tool and arguments. Otherwise a
  // ready-to-send answer: an elicitation request, the fallback summary and token, or a
  // refusal that says why nothing ran.
  check(input: CheckConfirmationInput): Promise<ConfirmationOutcome>;
  // Starts a URL-mode elicitation when the client declares URL support. Returns null for
  // clients without it so the caller can fall back to a plain link. Never uses form mode:
  // payment details belong on Stripe's page, not in a chat form.
  promptUrl(input: UrlPromptInput): Promise<InputRequiredResult | null>;
  // Verifies a retried URL-mode request's sealed state against this person, company,
  // tool and arguments. Never changes the plan: Stripe's webhook is the only path.
  verifyRequest(input: VerifyRequestInput): Promise<VerifyRequestOutcome>;
  // Passed to the MCP server as `ServerOptions.requestState.verify`. The SDK calls it before
  // the handler runs, so state that fails the HMAC, the expiry or the bind never reaches tool
  // code; its rejection is answered as `-32602 Invalid or expired requestState`.
  verify(state: string, ctx: ServerContext): Promise<unknown>;
  // Set when the secret is missing or too short. Destructive tools then fail closed.
  unavailableReason?: string;
}

function refuse(message: string): ConfirmationOutcome {
  return { confirmed: false, result: toolError(message) };
}

// The codec refuses to mint without a context object when a bind callback is configured. A
// handler called directly by a Node test has none; the bind callback reads the verified
// identity from this service's closure, never from the context, so an empty stand-in is safe.
const STAND_IN_CONTEXT = { mcpReq: { method: "tools/call" } } as unknown as ServerContext;

// The arguments a confirmation is bound to. The fallback token itself rides in the arguments,
// so it is dropped before the digest: otherwise a retry could never match the first call.
function boundArguments(args: Record<string, unknown>): Record<string, unknown> {
  const { confirmation_token: _token, ...rest } = args;
  return rest;
}

// Canonical JSON: sorted keys, `undefined` fields dropped. Two calls with the same arguments
// always digest to the same value, and two different calls practically never do.
function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record)
    .filter((key) => record[key] !== undefined)
    .sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(",")}}`;
}

async function argumentsDigest(args: Record<string, unknown>): Promise<string> {
  const bytes = new TextEncoder().encode(canonicalJson(boundArguments(args)));
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

// Whether this request's client declared form-mode elicitation. The SDK lifts the request's
// reserved `io.modelcontextprotocol/*` `_meta` keys into `ctx.mcpReq.envelope` exactly as the
// client sent them, so the capability is read under its wire name. An empty `elicitation`
// object is the backwards-compatible way to declare form mode; a client that declares only
// URL mode must not be sent a form.
export function clientSupportsFormElicitation(ctx: ServerContext | undefined): boolean {
  const envelope = ctx?.mcpReq?.envelope as Record<string, unknown> | undefined;
  const capabilities = envelope?.[CLIENT_CAPABILITIES_META_KEY] as
    | { elicitation?: unknown }
    | undefined;
  const elicitation = capabilities?.elicitation;
  if (!elicitation || typeof elicitation !== "object") return false;
  const modes = elicitation as { form?: unknown; url?: unknown };
  return modes.form !== undefined || modes.url === undefined;
}

// Builds the confirmation service for one request. The identity comes from the verified
// token (src/tenant.ts), so the binding cannot be chosen by the client.
// Whether this request's client declared URL-mode elicitation.
export function clientSupportsUrlElicitation(ctx: ServerContext | undefined): boolean {
  const envelope = ctx?.mcpReq?.envelope as Record<string, unknown> | undefined;
  const capabilities = envelope?.[CLIENT_CAPABILITIES_META_KEY] as
    | { elicitation?: unknown }
    | undefined;
  const elicitation = capabilities?.elicitation;
  if (!elicitation || typeof elicitation !== "object") return false;
  return (elicitation as { url?: unknown }).url !== undefined;
}

export function createConfirmationService(
  secret: string | undefined,
  identity: Identity,
): ConfirmationService {
  // A missing or short secret must never mean "no confirmation needed": the service then
  // refuses every destructive action instead.
  if (typeof secret !== "string" || new TextEncoder().encode(secret).length < 32) {
    return {
      unavailableReason: "MCP_CONFIRMATION_SECRET is missing or shorter than 32 bytes",
      async verify() {
        throw new Error("confirmation secret is not configured");
      },
      async promptUrl() {
        return null;
      },
      async verifyRequest() {
        return {
          valid: false,
          result: toolError(
            "This server cannot verify an upgrade request because its confirmation secret is " +
              "not configured. Ask the operator to set the MCP_CONFIRMATION_SECRET secret.",
          ),
        };
      },
      async check() {
        return refuse(
          "This server cannot confirm destructive actions because its confirmation secret is " +
            "not configured, so nothing was changed. Ask the operator to set the " +
            "MCP_CONFIRMATION_SECRET secret and deploy again.",
        );
      },
    };
  }

  const codec = createRequestStateCodec<SealedState>({
    key: secret,
    ttlSeconds: CONFIRMATION_TTL_SECONDS,
    // The bind tag comes from this request's verified identity, so state minted for one
    // person or company is refused on another's request even before its fields are read.
    bind: () => `${identity.orgId}\u0000${identity.userId}`,
  });

  async function verifyQuietly(
    state: string,
    ctx: ServerContext | undefined,
  ): Promise<unknown> {
    try {
      return await codec.verify(state, ctx ?? STAND_IN_CONTEXT);
    } catch {
      return undefined;
    }
  }

  async function seal(
    ctx: ServerContext | undefined,
    action: Pick<ConfirmationAction, "tool" | "args">,
    digest: string,
  ): Promise<string> {
    return codec.mint(
      {
        v: 1,
        org: identity.orgId,
        user: identity.userId,
        tool: action.tool,
        args: digest,
        exp: Math.floor(Date.now() / 1000) + CONFIRMATION_TTL_SECONDS,
      },
      ctx ?? STAND_IN_CONTEXT,
    );
  }

  async function ask(
    ctx: ServerContext | undefined,
    action: ConfirmationAction,
    digest: string,
  ): Promise<ConfirmationOutcome> {
    const token = await seal(ctx, action, digest);
    const minutes = Math.round(CONFIRMATION_TTL_SECONDS / 60);
    const usageNote = action.usageNote ? await action.usageNote() : null;
    const summary = usageNote ? action.summary + "\n\n" + usageNote : action.summary;

    if (clientSupportsFormElicitation(ctx)) {
      // The form names the exact action and asks for the confirming word. This is a
      // confirmation only: no password, token or payment detail is ever requested here.
      return {
        confirmed: false,
        result: inputRequired({
          inputRequests: {
            [CONFIRMATION_REQUEST_KEY]: inputRequired.elicit({
              mode: "form",
              message:
                `${summary}\n\n` +
                "Nothing has been changed yet. To go ahead, type " +
                `${action.word} exactly and submit the form.`,
              requestedSchema: z.object({
                confirmation: z
                  .string()
                  .min(1)
                  .max(MAX_CONFIRMATION_WORD_LENGTH)
                  .describe(`${action.wordLabel}: ${action.word}`),
              }),
            }),
          },
          requestState: token,
        }),
      };
    }

    // Two-call fallback for clients without elicitation. The token is the sealed state, so
    // the second call is bound to the same person, company, tool, arguments and expiry.
    return {
      confirmed: false,
      result: {
        content: [
          {
            type: "text" as const,
            text:
              `${summary}\n\n` +
              "This action needs the person's confirmation, and this client cannot show a " +
              "confirmation form, so nothing has been changed yet.\n\n" +
              "If the person agrees, repeat the same call with the same arguments and add " +
              `this argument:\n\nconfirmation_token: ${token}\n\n` +
              `The token expires in ${minutes} minutes, works only for this person, company, ` +
              "tool and these exact arguments, and must be sent back unchanged. Never make " +
              "one up or edit it.",
          },
        ],
        structuredContent: {
          confirmation_required: true as const,
          confirmation_token: token,
          summary: summary,
          expires_in_seconds: CONFIRMATION_TTL_SECONDS,
        },
      },
    };
  }

  async function verifyRequest({
    ctx,
    tool,
    args,
  }: VerifyRequestInput): Promise<VerifyRequestOutcome> {
    const echoed = ctx?.mcpReq?.requestState?.<unknown>();
    if (echoed === undefined) {
      return {
        valid: false,
        result: toolError("No upgrade request state was sent, so nothing was changed. Ask to upgrade again."),
      };
    }
    const payload = typeof echoed === "string" ? await verifyQuietly(echoed, ctx) : echoed;
    const parsed = SealedState.safeParse(payload);
    if (!parsed.success) {
      return {
        valid: false,
        result: toolError("The upgrade request is not one this server issued, so nothing was changed. Ask to upgrade again."),
      };
    }
    const state = parsed.data;
    if (state.org !== identity.orgId || state.user !== identity.userId) {
      return { valid: false, result: toolError("This upgrade request was issued to a different person or company, so it was refused and nothing was changed.") };
    }
    if (state.tool !== tool) {
      return { valid: false, result: toolError("This request state was issued for a different tool, so it was refused and nothing was changed.") };
    }
    if (state.args !== (await argumentsDigest(args))) {
      return { valid: false, result: toolError("The upgrade arguments are not the ones this request was issued for, so nothing was changed. Ask to upgrade again with the plan you want.") };
    }
    if (state.exp <= Math.floor(Date.now() / 1000)) {
      return { valid: false, result: toolError("This upgrade request has expired, so nothing was changed. Ask to upgrade again.") };
    }
    return { valid: true };
  }

  async function promptUrl(input: UrlPromptInput): Promise<InputRequiredResult | null> {
    if (!clientSupportsUrlElicitation(input.ctx)) return null;
    const token = await seal(
      input.ctx,
      { tool: input.tool, args: input.args },
      await argumentsDigest(input.args),
    );
    return inputRequired({
      inputRequests: {
        [input.requestKey ?? UPGRADE_REQUEST_KEY]: inputRequired.elicitUrl({
          message: input.message,
          url: input.url,
        }),
      },
      requestState: token,
    });
  }

  async function check({
    ctx,
    token,
    action,
  }: CheckConfirmationInput): Promise<ConfirmationOutcome> {
    const echoed = ctx?.mcpReq?.requestState?.<unknown>();
    const fallbackToken =
      typeof token === "string" && token.trim() !== "" ? token.trim() : undefined;
    const answered =
      ctx?.mcpReq?.inputResponses !== undefined &&
      Object.keys(ctx.mcpReq.inputResponses).length > 0;

    // A first call carries neither a state nor a token, so it is asked to confirm. If an
    // answer arrives without the state it cannot be tied to this person or these arguments.
    if (echoed === undefined && fallbackToken === undefined) {
      if (answered) {
        return refuse(
          "The confirmation answer arrived without its sealed state, so it could not be " +
            "trusted and nothing was changed. Call the tool again to start the confirmation " +
            "over.",
        );
      }
      return ask(ctx, action, await argumentsDigest(action.args));
    }

    // Verify before reading anything out of the state. When the SDK's verify hook is wired
    // (src/server.ts), `echoed` is already the decoded payload; a raw string can only reach
    // here when the hook is not wired, and it is verified here rather than trusted.
    let payload: unknown;
    if (echoed !== undefined) {
      payload = typeof echoed === "string" ? await verifyQuietly(echoed, ctx) : echoed;
    } else {
      payload = await verifyQuietly(fallbackToken!, ctx);
    }
    if (payload === undefined) {
      return refuse(
        "The confirmation is invalid or has expired, so nothing was changed. Call the tool " +
          "again if the person still wants to go ahead.",
      );
    }

    const parsed = SealedState.safeParse(payload);
    if (!parsed.success) {
      return refuse(
        "The confirmation is not one this server issued, so nothing was changed. Call the " +
          "tool again if the person still wants to go ahead.",
      );
    }
    const state = parsed.data;

    // Each field is compared with the live request. The codec has already proved the state
    // was not edited, has not expired and was issued to this person; these checks name the
    // reason, and keep the decision readable without knowing the codec.
    if (state.org !== identity.orgId || state.user !== identity.userId) {
      return refuse(
        "This confirmation was issued to a different person or company, so it was refused " +
          "and nothing was changed. Confirm the action yourself if you want it to run.",
      );
    }
    if (state.tool !== action.tool) {
      return refuse(
        "This confirmation was issued for a different tool, so it was refused and nothing " +
          "was changed. Confirm this tool's action separately.",
      );
    }
    if (state.args !== (await argumentsDigest(action.args))) {
      return refuse(
        "The arguments are not the ones that were confirmed, so nothing was changed. Start " +
          "the confirmation again with the values the person actually approved.",
      );
    }
    if (state.exp <= Math.floor(Date.now() / 1000)) {
      return refuse(
        "This confirmation has expired, so nothing was changed. Call the tool again if the " +
          "person still wants to go ahead.",
      );
    }

    // A retry that came back through the form must carry the answer. On the fallback path
    // the proof is the token itself: it was only ever shown to the person who asked.
    if (echoed !== undefined) {
      const answer = acceptedContent(
        ctx?.mcpReq?.inputResponses,
        CONFIRMATION_REQUEST_KEY,
        FormAnswer,
      );
      if (!answer) {
        return refuse(
          "The confirmation was declined or cancelled, so nothing was changed. Call the tool " +
            "again if the person changes their mind.",
        );
      }
      if (answer.confirmation.trim() !== action.word) {
        return refuse(
          `The confirmation text did not match. The person must type ${action.word} exactly. ` +
            "Nothing was changed; call the tool again to ask them once more.",
        );
      }
    }

    return { confirmed: true };
  }

  return {
    check,
    promptUrl,
    verifyRequest,
    verify: (state, ctx) => codec.verify(state, ctx),
  };
}
