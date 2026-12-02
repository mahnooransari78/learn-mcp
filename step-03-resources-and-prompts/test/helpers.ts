import { exports } from "cloudflare:workers";

export const PROTOCOL_VERSION = "2026-07-28";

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
export function buildRequest(id: number, method: string, params: Record<string, unknown> = {}, name?: string): Request {
  const headers: Record<string, string> = {
    host: HOST,
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
    "mcp-protocol-version": PROTOCOL_VERSION,
    "mcp-method": method,
  };
  if (name) headers["mcp-name"] = name;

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
          "io.modelcontextprotocol/clientInfo": { name: "step-03-test", version: "0.0.0" },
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

// One request to the real Worker.
export async function rpc(id: number, method: string, params: Record<string, unknown> = {}, name?: string) {
  return parseResponse(await exports.default.fetch(buildRequest(id, method, params, name)));
}

export function callTool(id: number, name: string, args: Record<string, unknown>) {
  return rpc(id, "tools/call", { name, arguments: args }, name);
}

export function listTools(id: number) {
  return rpc(id, "tools/list");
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
export function listResources(id: number) {
  return rpc(id, "resources/list");
}

export function listResourceTemplates(id: number) {
  return rpc(id, "resources/templates/list");
}

export function readResource(id: number, uri: string) {
  return rpc(id, "resources/read", { uri }, uri);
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
): Promise<NoteOut> {
  const { raw, body } = await callTool(id, "create_note", { account, text, category });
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

// How a request reaches a handler. The default is the real Worker entry point. Tests of
// notifications pass their own sender instead (see test/notifications.test.ts for why).
export type Send = (request: Request) => Promise<Response>;

const sendToWorker: Send = (request) => exports.default.fetch(request);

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
export function listPrompts(id: number) {
  return rpc(id, "prompts/list");
}

export function getPrompt(id: number, name: string, args?: Record<string, unknown>) {
  return rpc(id, "prompts/get", args === undefined ? { name } : { name, arguments: args }, name);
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
