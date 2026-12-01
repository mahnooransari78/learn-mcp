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
  error?: { code: number; message: string };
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

// One stateless request. Under the 2026-07-28 spec there is no initialize handshake and
// no session: the protocol version and client info travel with the request, and
// Mcp-Method / Mcp-Name mirror the body.
export async function rpc(id: number, method: string, params: Record<string, unknown> = {}, name?: string) {
  const headers: Record<string, string> = {
    host: HOST,
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
    "mcp-protocol-version": PROTOCOL_VERSION,
    "mcp-method": method,
  };
  if (name) headers["mcp-name"] = name;

  const request = new Request("http://localhost/mcp", {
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
          "io.modelcontextprotocol/clientInfo": { name: "step-02-test", version: "0.0.0" },
          // Required by the 2026-07-28 envelope. Empty: this test client offers no capabilities.
          "io.modelcontextprotocol/clientCapabilities": {},
        },
      },
    }),
  });

  const response = await exports.default.fetch(request);
  const raw = await response.text();
  const contentType = response.headers.get("content-type") ?? "";

  // The server may answer with plain JSON or with a single server-sent event.
  // Keep the raw text so a failing assertion can show exactly what came back.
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
