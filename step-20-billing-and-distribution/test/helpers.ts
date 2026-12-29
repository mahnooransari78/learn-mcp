import type { StatelessMcpHandler } from "agents/mcp/server";
import { env } from "cloudflare:workers";
import { createApp } from "../src/app";
import { createHandler } from "../src/handler";
import type { Guard } from "../src/auth/guard";
import { resourceUrl, SCOPES } from "../src/auth/config";
import type { AuthLike } from "../src/auth/types";
import { FakeDirectory } from "./fakes";

export const PROTOCOL_VERSION = "2026-07-28";

// ---- Who is calling -------------------------------------------------------------------
//
// The tests go through the SAME app, router, identity lookup, request context, server
// factory and KV store as the deployed Worker. Only one step is replaced: checking the
// access token's signature. A real token needs the whole OAuth flow, so here the "token's
// claims" arrive in two test headers instead. Everything after that is the real code,
// including the membership and role lookup on every request.
export interface Caller {
  user: string;
  org: string;
  // The scopes the (fake) access token carries. Left out means every scope this server
  // knows, which is what the consent screen asks for. A test narrows it to prove that a
  // token without a scope is refused.
  scopes?: string[];
}

export const COMPANY_A = "org_stockroom";
export const COMPANY_B = "org_other";
export const ALICE: Caller = { user: "user_alice", org: COMPANY_A }; // admin of company A
export const BOB: Caller = { user: "user_bob", org: COMPANY_A }; // plain member of company A
export const CAROL: Caller = { user: "user_carol", org: COMPANY_B }; // member of a different company

export const directory = new FakeDirectory();
directory.add(COMPANY_A, ALICE.user, "admin", "Alice Admin", "alice@example.com");
directory.add(COMPANY_A, BOB.user, "member", "Bob Member", "bob@example.com");
directory.add(COMPANY_B, CAROL.user, "member", "Carol Other", "carol@example.com");

// Replaces the real token check. It only reads the two test headers; it never touches D1.
// A missing user header means "no token" (401). The org header may be missing on purpose,
// and the scopes header narrows what the token is allowed to do.
const testGuard: Guard = async (request, onValid) => {
  const user = request.headers.get("x-test-user");
  if (!user) {
    return new Response(JSON.stringify({ error: "missing_token" }), {
      status: 401,
      headers: {
        "content-type": "application/json",
        "www-authenticate": 'Bearer resource_metadata="http://localhost/.well-known/oauth-protected-resource/mcp"',
      },
    });
  }
  const org = request.headers.get("x-test-org") ?? undefined;
  const scopes = (request.headers.get("x-test-scopes") ?? "").split(" ").filter(Boolean);
  return onValid(
    { sub: user, org_id: org },
    {
      token: "test-access-token",
      clientId: "test-client",
      scopes: scopes.length > 0 ? scopes : Object.values(SCOPES),
      resource: new URL(resourceUrl("http://localhost")),
    },
  );
};

const fakeAuth = {
  $context: Promise.resolve({
    adapter: {
      findOne: async () => null,
      findMany: async () => [],
      create: async <T,>(_args: unknown) => ({}) as T,
      update: async () => null,
      deleteMany: async () => 0,
    },
  }),
  api: {
    createOrganization: async () => null,
    listOrganizations: async () => [],
  },
} as unknown as AuthLike;

const authHandler = () => Promise.resolve(new Response("not used in these tests", { status: 404 }));

// A real per-request MCP handler (same wiring as the Worker). Exported so a test can
// confirm it is not a shared McpServer instance.
export const mcpHandler: StatelessMcpHandler = createHandler();

let cachedApp: { fetch: (request: Request, env: Env, ctx: ExecutionContext) => Promise<Response> } | null = null;

export function testApp() {
  if (!cachedApp) {
    cachedApp = createApp(() => ({ guard: testGuard, directory, auth: fakeAuth, authHandler, settingsCache: undefined, userState: env.USER_STATE }), mcpHandler);
  }
  return (request: Request) => cachedApp!.fetch(request, env, {} as ExecutionContext);
}

// ---- HTTP / JSON-RPC helpers ----------------------------------------------------------

// Extra material a request can carry beyond its method and params. A multi-round-trip
// retry sends its sealed state and the person's answers as `params`, never as tool
// arguments, and a client that wants a confirmation form must declare the capability.
export interface RequestOptions {
  clientCapabilities?: Record<string, unknown>;
  requestState?: string;
  inputResponses?: Record<string, unknown>;
  // The origin the request is sent to. A browser-origin test must use the deployed base
  // URL, because the MCP handler validates Host and Origin against the request URL's own
  // host: sending a production Origin to http://localhost is not a request a real browser
  // could make. Defaults to the local URL every other test uses.
  baseUrl?: string;
}

export function buildRequest(
  id: number,
  method: string,
  params: unknown,
  sessionId?: string,
  caller: Caller | null = ALICE,
  options: RequestOptions = {},
): Request {
  const url = new URL("/mcp", options.baseUrl ?? "http://localhost");
  const headers = new Headers({
    accept: "application/json, text/event-stream",
    "content-type": "application/json",
    "MCP-Protocol-Version": PROTOCOL_VERSION,
    // The MCP handler validates the Host header. A manually built Request has none, so
    // state it explicitly, the same way an incoming request from the client would. It must
    // match the URL above: the handler rejects a Host that names a different site.
    host: url.host,
  });
  if (sessionId) headers.set("mcp-session-id", sessionId);
  // Protocol 2026-07-28 repeats the method in a header so a proxy cannot change one
  // without the other; the server rejects a request where they disagree. A few methods also
  // mirror an identifying body field in `Mcp-Name`: `name` for tools and prompts, `uri`
  // for resources/read, and `taskId` for tasks/*.
  headers.set("mcp-method", method);
  const paramsObject = params as { name?: unknown; uri?: unknown; taskId?: unknown } | null;
  const name = paramsObject?.name ?? paramsObject?.uri ?? paramsObject?.taskId;
  if (typeof name === "string") headers.set("mcp-name", name);
  if (caller) {
    headers.set("x-test-user", caller.user);
    headers.set("x-test-org", caller.org);
    if (caller.scopes) headers.set("x-test-scopes", caller.scopes.join(" "));
  }
  return new Request(url, {
    method: "POST",
    headers,
    body: JSON.stringify({
      jsonrpc: "2.0",
      id,
      method,
      // Protocol 2026-07-28 carries the version per request instead of in an initialize
      // handshake. Without this claim the server rejects the request before any tool runs.
      params: {
        ...(params as Record<string, unknown>),
        // A retry of a multi-round-trip call echoes the sealed state and the answers here.
        ...(options.requestState === undefined ? {} : { requestState: options.requestState }),
        ...(options.inputResponses === undefined ? {} : { inputResponses: options.inputResponses }),
        _meta: {
          "io.modelcontextprotocol/protocolVersion": PROTOCOL_VERSION,
          // The modern envelope also carries the client's capabilities per request.
          // These tests use no optional capability unless a test asks for one.
          "io.modelcontextprotocol/clientCapabilities": options.clientCapabilities ?? {},
        },
      },
    }),
  });
}

async function readBody(response: Response): Promise<{ raw: string; body: any }> {
  const raw = await response.text();
  const line = raw.split("\n").find((l) => l.startsWith("data: ")) ?? raw;
  const json = line.startsWith("data: ") ? line.slice(6) : line;
  try {
    return { raw, body: JSON.parse(json) };
  } catch {
    return { raw, body: null };
  }
}

export async function rpc(
  id: number,
  method: string,
  params: unknown,
  sessionId?: string,
  caller: Caller | null = ALICE,
  options: RequestOptions = {},
) {
  const send = testApp();
  const response = await send(buildRequest(id, method, params, sessionId, caller, options));
  const { raw, body } = await readBody(response);
  return { status: response.status, response, raw, body, sessionId: response.headers.get("mcp-session-id") ?? sessionId };
}

export async function listTools(id = 1, caller: Caller | null = ALICE) {
  return rpc(id, "tools/list", {}, undefined, caller);
}

export async function callTool(
  id: number,
  name: string,
  args: Record<string, unknown>,
  caller: Caller | null = ALICE,
  options: RequestOptions = {},
) {
  return rpc(id, "tools/call", { name, arguments: args }, undefined, caller, options);
}

export function textOf(result: any): string {
  return (result?.content ?? [])
    .filter((c: any) => c?.type === "text")
    .map((c: any) => c.text)
    .join("\n");
}

export function toolResult(body: any) {
  return body?.result ?? null;
}

export async function rawCall(id: number, name: string, args: Record<string, unknown>, caller: Caller | null = ALICE) {
  const send = testApp();
  return send(buildRequest(id, "tools/call", { name, arguments: args }, undefined, caller));
}

