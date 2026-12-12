import type { StatelessMcpHandler } from "agents/mcp/server";
import { env } from "cloudflare:workers";
import { createApp } from "../src/app";
import { createHandler } from "../src/handler";
import type { Guard } from "../src/auth/guard";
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
// A missing user header means "no token" (401). The org header may be missing on purpose.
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
  return onValid({ sub: user, org_id: org });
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

export function buildRequest(
  id: number,
  method: string,
  params: unknown,
  sessionId?: string,
  caller: Caller | null = ALICE,
): Request {
  const headers = new Headers({
    accept: "application/json, text/event-stream",
    "content-type": "application/json",
    "MCP-Protocol-Version": PROTOCOL_VERSION,
    // The MCP handler validates the Host header. A manually built Request has none, so
    // state it explicitly, the same way an incoming request from the client would.
    host: "localhost",
  });
  if (sessionId) headers.set("mcp-session-id", sessionId);
  // Protocol 2026-07-28 repeats the method in a header so a proxy cannot change one
  // without the other; the server rejects a request where they disagree.
  headers.set("mcp-method", method);
  const name = (params as { name?: unknown } | null)?.name;
  if (typeof name === "string") headers.set("mcp-name", name);
  if (caller) {
    headers.set("x-test-user", caller.user);
    headers.set("x-test-org", caller.org);
  }
  return new Request("http://localhost/mcp", {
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
        _meta: {
          "io.modelcontextprotocol/protocolVersion": PROTOCOL_VERSION,
          // The modern envelope also carries the client's capabilities per request.
          // These tests use no optional capability, so an empty object is correct.
          "io.modelcontextprotocol/clientCapabilities": {},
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
) {
  const send = testApp();
  const response = await send(buildRequest(id, method, params, sessionId, caller));
  const { raw, body } = await readBody(response);
  return { status: response.status, response, raw, body, sessionId: response.headers.get("mcp-session-id") ?? sessionId };
}

export async function listTools(id = 1, caller: Caller | null = ALICE) {
  return rpc(id, "tools/list", {}, undefined, caller);
}

export async function callTool(id: number, name: string, args: Record<string, unknown>, caller: Caller | null = ALICE) {
  return rpc(id, "tools/call", { name, arguments: args }, undefined, caller);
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

