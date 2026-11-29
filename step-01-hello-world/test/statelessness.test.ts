import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

const CONCURRENT_REQUESTS = 20;
const PROTOCOL_VERSION = "2026-07-28";

// The handler rejects requests without a Host header (DNS-rebinding protection).
// Every real request has one; an in-process test request only has it if we set it.
const HOST = "localhost";

interface GreetResult {
  isError?: boolean;
  content: { type: string; text?: string }[];
  structuredContent?: { greeting?: string };
}

interface JsonRpcResponse {
  id?: number;
  result?: GreetResult;
  error?: { code: number; message: string };
}

// One stateless tools/call request. Under the 2026-07-28 spec there is no
// initialize handshake and no session: the protocol version and client info
// travel with the request, and Mcp-Method / Mcp-Name mirror the body.
function greetRequest(id: number, name: string): Request {
  return new Request("http://localhost/mcp", {
    method: "POST",
    headers: {
      host: HOST,
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": PROTOCOL_VERSION,
      "mcp-method": "tools/call",
      "mcp-name": "greet",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id,
      method: "tools/call",
      params: {
        name: "greet",
        arguments: { name },
        _meta: {
          "io.modelcontextprotocol/protocolVersion": PROTOCOL_VERSION,
          "io.modelcontextprotocol/clientInfo": { name: "step-01-test", version: "0.0.0" },
          // Required by the 2026-07-28 envelope. Empty: this test client offers no capabilities.
          "io.modelcontextprotocol/clientCapabilities": {},
        },
      },
    }),
  });
}

// The server may answer with plain JSON or with a single server-sent event.
// Keep the raw text so a failing assertion can show exactly what came back.
async function send(id: number, name: string) {
  const response = await exports.default.fetch(greetRequest(id, name));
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
    body = undefined; // not JSON: the assertions below fail and print `raw`
  }
  return { name, status: response.status, raw, body };
}

describe("statelessness", () => {
  it("answers 20 concurrent greet calls, each with its own name", async () => {
    // Zero-padded so no name is a substring of another.
    const names = Array.from(
      { length: CONCURRENT_REQUESTS },
      (_, index) => `Visitor-${String(index + 1).padStart(2, "0")}`,
    );

    // All 20 requests are in flight at the same time against one Worker instance.
    const results = await Promise.all(names.map((name, index) => send(index + 1, name)));

    for (const [index, { name, status, raw, body }] of results.entries()) {
      expect(status, raw).toBe(200);
      expect(body?.error, raw).toBeUndefined();
      expect(body?.id, raw).toBe(index + 1); // the answer belongs to this request
      expect(body?.result?.isError, raw).not.toBe(true);

      const text = body?.result?.content.find((part) => part.type === "text")?.text ?? "";
      const greeting = body?.result?.structuredContent?.greeting ?? "";

      // Each response contains its own name...
      expect(text, raw).toContain(name);
      expect(greeting, raw).toContain(name);

      // ...and none of the other 19 names.
      for (const other of names) {
        if (other !== name) {
          expect(text, raw).not.toContain(other);
          expect(greeting, raw).not.toContain(other);
        }
      }
    }
  },
  // The first request loads the whole Worker, which took about 9s on a cold start;
  // the default 5s limit would fail before any assertion runs.
  30_000);
});
