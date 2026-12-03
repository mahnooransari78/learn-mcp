import type { StatelessMcpHandler } from "agents/mcp/server";
import { env } from "cloudflare:workers";
import { createApp } from "../src/app";
import { createHandler } from "../src/handler";
import type { Guard } from "../src/auth/guard";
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
export const CAROL: Caller = { user: "user_carol", org: COMPANY_B }; // admin of company B

export const directory = new FakeDirectory();
directory.add(COMPANY_A, ALICE.user, "admin", "Alice Admin", "alice@example.com");
directory.add(COMPANY_A, BOB.user, "member", "Bob Member", "bob@example.com");
directory.add(COMPANY_B, CAROL.user, "admin", "Carol Other", "carol@example.com");

const testGuard: Guard = async (request, run) => {
  const user = request.headers.get("x-test-user");
  if (!user) {
    return new Response(JSON.stringify({ error: "unauthorized" }), {
      status: 401,
      headers: { "content-type": "application/json", "www-authenticate": 'Bearer resource_metadata="http://localhost/.well-known/oauth-protected-resource"' },
    });
  }
  return run({ sub: user, org_id: request.headers.get("x-test-org") ?? undefined });
};

const ctx = { waitUntil() {}, passThroughOnException() {}, props: {} } as unknown as ExecutionContext;

// The app, wired like index.ts but with the test guard and the fake directory.
export function testApp(mcp: StatelessMcpHandler = createHandler()) {
  const app = createApp(
    () => ({ guard: testGuard, directory, authHandler: async () => new Response("Better Auth is not part of these tests", { status: 404 }) }),
    mcp,
  );
  return (request: Request) => app.fetch(request, env as never, ctx);
}

// The handler rejects requests without a Host header (DNS-rebinding protection).
// Every real request has one; an in-process test request only has it if we set it.
const HOST = "localhost";

export interface ToolResult {
  isError?: boolean;
  content: { type: string; text?: string }[];
  structuredContent?: Record<string, unknown>;
}

export interface JsonRpcResponse {
  id?: number;
  // `result` is a ToolResult for tools/call and { tools: [...] } for tools/list.
  result?: Record<string, unknown>;
  error?: { code: number; message: string; data?: unknown };
}

export interface NoteOut {
  id: string;
  account: string;
  category: string;
  createdAt: string;
  text: string;
}

export interface ToolListing {
  name: string;
  title?: string;
  description?: string;
  outputSchema?: unknown;
  annotations?: Record<string, unknown>;
}

// Builds one stateless request. Under the 2026-07-28 spec there is no initialize handshake
// and no session: the protocol version and client info travel with the request, and
// Mcp-Method / Mcp-Name mirror the body.
export function buildRequest(
  id: number,
  method: string,
  params: Record<string, unknown> = {},
  name?: string,
  who: Caller | null = ALICE,
): Request {
  const headers: Record<string, string> = {
    host: HOST,
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
    "mcp-protocol-version": PROTOCOL_VERSION,
    "mcp-method": method,
  };
  if (name) headers["mcp-name"] = name;
  // null = no token at all.
  if (who) {
    headers["x-test-user"] = who.user;
    headers["x-test-org"] = who.org;
  }

  return new Request("http://localhost/mcp", {
    method: "POST",
    headers,
    body: JSON.stringify({
      jsonrpc: "2.0",
      id,
      method,
      params: {
        ...params,
        _meta: {
          "io.modelcontextprotocol/protocolVersion": PROTOCOL_VERSION,
          "io.modelcontextprotocol/clientInfo": { name: "step-04-test", version: "0.0.0" },
          // Required by the 2026-07-28 envelope. Empty: this test client offers no capabilities.
          "io.modelcontextprotocol/clientCapabilities": {},
        },
      },
    }),
  });
}

// Reads a finished (non-streaming) response. The server may answer with plain JSON or with
// a single server-sent event. Keep the raw text so a failing assertion can show exactly
// what came back.
export async function parseResponse(response: Response) {
  const raw = await response.text();
  const contentType = response.headers.get("content-type") ?? "";

  let payload = raw;
  if (contentType.includes("text/event-stream")) {
    const dataLines = raw.split("\n").filter((line) => line.startsWith("data:"));
    payload = dataLines.at(-1)?.slice("data:".length).trim() ?? "";
  }

  let body: JsonRpcResponse | undefined;
  try {
    body = JSON.parse(payload) as JsonRpcResponse;
  } catch {
    body = undefined; // not JSON: the assertions fail and print `raw`
  }
  return { status: response.status, raw, body };
}

const defaultApp = testApp();

// One request to the app, as `who` (Alice by default).
export async function rpc(
  id: number,
  method: string,
  params: Record<string, unknown> = {},
  name?: string,
  who: Caller | null = ALICE,
) {
  return parseResponse(await defaultApp(buildRequest(id, method, params, name, who)));
}

export function callTool(id: number, name: string, args: Record<string, unknown>, who: Caller | null = ALICE) {
  return rpc(id, "tools/call", { name, arguments: args }, name, who);
}

export function listTools(id: number, who: Caller | null = ALICE) {
  return rpc(id, "tools/list", {}, undefined, who);
}

export function toolResult(body: JsonRpcResponse | undefined): ToolResult | undefined {
  return body?.result as ToolResult | undefined;
}

export function textOf(result: ToolResult | undefined): string {
  return result?.content.find((part) => part.type === "text")?.text ?? "";
}

export function noteOf(result: ToolResult | undefined): NoteOut {
  return (result?.structuredContent as { note: NoteOut }).note;
}

// A unique label per test run, so tests never see each other's notes in KV.
export function uniqueAccount(label: string): string {
  return `${label}-${crypto.randomUUID().slice(0, 8)}`;
}

// Resources. resources/read names the resource by its uri, so the uri is also the Mcp-Name.
export function listResources(id: number, who: Caller | null = ALICE) {
  return rpc(id, "resources/list", {}, undefined, who);
}

export function listResourceTemplates(id: number, who: Caller | null = ALICE) {
  return rpc(id, "resources/templates/list", {}, undefined, who);
}

export function readResource(id: number, uri: string, who: Caller | null = ALICE) {
  return rpc(id, "resources/read", { uri }, uri, who);
}

export function noteUriFor(noteId: string): string {
  return `note://${noteId}`;
}

export interface ResourceListing {
  uri: string;
  name: string;
  title?: string;
  description?: string;
  mimeType?: string;
  annotations?: { lastModified?: string };
}

export interface ResourceContents {
  uri: string;
  mimeType?: string;
  text?: string;
}

// Creates a note through the real tool and returns it.
export async function createNote(
  id: number,
  account: string,
  text: string,
  category: "call" | "meeting" | "follow_up" | "other" = "call",
  who: Caller | null = ALICE,
): Promise<NoteOut> {
  const { raw, body } = await callTool(id, "create_note", { account, text, category }, who);
  const result = toolResult(body);
  if (result?.isError) throw new Error(`create_note failed: ${raw}`);
  return noteOf(result);
}

// One JSON-RPC message as it arrives on a subscriptions/listen stream.
export interface StreamMessage {
  method?: string;
  params?: { _meta?: Record<string, unknown>; notifications?: Record<string, unknown> };
  id?: number;
  result?: unknown;
}

// How a request reaches a handler. The default is the test app (the deployed routing with the
// token check replaced). Tests of notifications pass their own sender instead (see
// test/notifications.test.ts for why).
export type Send = (request: Request) => Promise<Response>;

const sendToWorker: Send = (request) => defaultApp(request);

// Opens a subscriptions/listen stream and reads it as it arrives. Unlike rpc(), this does
// not wait for the response to end: the stream stays open until close() is called.
export async function openListen(id: number, notifications: Record<string, unknown>, send: Send = sendToWorker) {
  const response = await send(buildRequest(id, "subscriptions/listen", { notifications }));
  if (!response.body) throw new Error(`No response body from subscriptions/listen (status ${response.status})`);

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const messages: StreamMessage[] = [];
  let buffer = "";

  function take(): void {
    // Server-sent events are separated by a blank line; each carries "data: <json>".
    let boundary = buffer.indexOf("\n\n");
    while (boundary !== -1) {
      const event = buffer.slice(0, boundary);
      buffer = buffer.slice(boundary + 2);
      for (const line of event.split("\n")) {
        if (!line.startsWith("data:")) continue;
        try {
          messages.push(JSON.parse(line.slice("data:".length).trim()) as StreamMessage);
        } catch {
          // keep-alive or non-JSON data: ignore
        }
      }
      boundary = buffer.indexOf("\n\n");
    }
  }

  // Reads until the predicate is true for the messages seen so far, or fails after timeoutMs.
  async function until(predicate: (seen: StreamMessage[]) => boolean, timeoutMs = 10_000): Promise<StreamMessage[]> {
    const deadline = Date.now() + timeoutMs;
    take();
    while (!predicate(messages)) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        throw new Error(`Timed out waiting for stream messages. Saw: ${JSON.stringify(messages)}`);
      }
      const chunk = await Promise.race([
        reader.read(),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error("Timed out reading the stream")), remaining)),
      ]);
      if (chunk.done) throw new Error(`Stream ended early. Saw: ${JSON.stringify(messages)}`);
      buffer += decoder.decode(chunk.value, { stream: true });
      take();
    }
    return messages;
  }

  return { response, messages, until, close: () => reader.cancel() };
}

// Prompts. prompts/get names the prompt, so the name is also the Mcp-Name.
export function listPrompts(id: number, who: Caller | null = ALICE) {
  return rpc(id, "prompts/list", {}, undefined, who);
}

export function getPrompt(id: number, name: string, args?: Record<string, unknown>, who: Caller | null = ALICE) {
  return rpc(id, "prompts/get", args === undefined ? { name } : { name, arguments: args }, name, who);
}

export interface PromptArgument {
  name: string;
  description?: string;
  required?: boolean;
}

export interface PromptListing {
  name: string;
  title?: string;
  description?: string;
  arguments?: PromptArgument[];
}

export interface PromptMessage {
  role: string;
  content: { type: string; text?: string };
}
