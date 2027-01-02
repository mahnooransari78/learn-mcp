import { describe, expect, it } from "vitest";
import {
  createCimdTransport,
  isAllowedCimdMetadataUrl,
  type CimdTransportDependencies,
} from "../src/auth/cimd";

const CLAUDE_METADATA_URL = "https://claude.ai/oauth/mcp-oauth-client-metadata";
const CLAUDE_CONFIDENTIAL_URL = "https://claude.ai/oauth/mcp-oauth-client-metadata/confidential_client";
const CLAUDE_CODE_URL = "https://claude.ai/oauth/claude-code-client-metadata";
const CLAUDE_JWKS_URL = "https://claude.ai/v1/mcp/jwks";
const CHATGPT_METADATA_URL = "https://chatgpt.com/oauth/client.json";
const CHATGPT_PUBLIC_URL = "https://chatgpt.com/oauth/public-client.json";
const CHATGPT_CALLBACK_URL = "https://chatgpt.com/oauth/abc123/client.json";
const CHATGPT_JWKS_URL = "https://chatgpt.com/oauth/jwks.json";

const CLAUDE_DOCUMENT = {
  client_id: CLAUDE_METADATA_URL,
  client_name: "Claude",
  client_uri: "https://claude.ai",
  redirect_uris: ["https://claude.ai/api/mcp/auth_callback"],
  grant_types: ["authorization_code", "refresh_token"],
  response_types: ["code"],
  token_endpoint_auth_method: "none",
};

const CLAUDE_CODE_DOCUMENT = {
  client_id: CLAUDE_CODE_URL,
  client_name: "Claude Code",
  client_uri: "https://claude.ai",
  redirect_uris: ["http://localhost/callback", "http://127.0.0.1/callback"],
  grant_types: ["authorization_code", "refresh_token"],
  response_types: ["code"],
  application_type: "native",
  token_endpoint_auth_method: "none",
};

const CHATGPT_DOCUMENT = {
  client_id: CHATGPT_METADATA_URL,
  client_name: "ChatGPT",
  client_uri: "https://chatgpt.com/",
  redirect_uris: ["https://chatgpt.com/connector_platform_oauth_redirect"],
  grant_types: ["authorization_code", "refresh_token"],
  response_types: ["code"],
  token_endpoint_auth_method: "private_key_jwt",
  jwks_uri: CHATGPT_JWKS_URL,
};

function urlOf(input: RequestInfo | URL): string {
  return typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
}

function jsonResponse(body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json", ...headers },
  });
}

function transportReturning(
  response: Response | (() => Response | Promise<Response>),
  options: { allowLoopbackRedirects?: boolean } = {},
  dependencies: CimdTransportDependencies = {},
) {
  let calls = 0;
  const seenUrls: string[] = [];
  let seenInit: RequestInit | undefined;
  const fetchImpl: typeof fetch = async (input, init) => {
    calls += 1;
    seenUrls.push(urlOf(input));
    seenInit = init;
    return typeof response === "function" ? response() : response;
  };
  const transport = createCimdTransport(
    { allowLoopbackRedirects: options.allowLoopbackRedirects ?? true },
    { fetch: fetchImpl, ...dependencies },
  );
  return { transport, get calls() { return calls; }, seenUrls, get seenInit() { return seenInit; } };
}

describe("CIMD URL allowlist", () => {
  it("allows the exact Claude and ChatGPT metadata document URLs", () => {
    for (const url of [
      CLAUDE_METADATA_URL,
      CLAUDE_CONFIDENTIAL_URL,
      CLAUDE_CODE_URL,
      CHATGPT_METADATA_URL,
      CHATGPT_PUBLIC_URL,
      CHATGPT_CALLBACK_URL,
    ]) {
      expect(isAllowedCimdMetadataUrl(url), url).toBe(true);
    }
  });

  it("rejects JWKS URLs as metadata documents, other hosts, wrong schemes and modified URLs", () => {
    for (const url of [
      CLAUDE_JWKS_URL,
      CHATGPT_JWKS_URL,
      "http://claude.ai/oauth/mcp-oauth-client-metadata",
      "https://claude.ai.evil.example/oauth/mcp-oauth-client-metadata",
      "https://evil.example/oauth/client.json",
      "https://claude.ai@evil.example/oauth/mcp-oauth-client-metadata",
      "https://claude.ai:8443/oauth/mcp-oauth-client-metadata",
      "https://chatgpt.com/oauth/abc/client.json/extra",
      "https://chatgpt.com/oauth/abc/client.json?x=1",
      "https://chatgpt.com/oauth/abc/client.json#fragment",
      "https://chatgpt.com/oauth/abc/def/client.json",
      "https://claude.ai/oauth/mcp-oauth-client-metadata/",
      "https://claude.ai/oauth/mcp-oauth-client-metadata-other",
    ]) {
      expect(isAllowedCimdMetadataUrl(url), url).toBe(false);
    }
  });
});

describe("CIMD metadata transport", () => {
  it("fetches allowed metadata documents with a manual redirect and GET", async () => {
    const target = transportReturning(jsonResponse(CLAUDE_DOCUMENT));
    const response = await target.transport(`${CLAUDE_METADATA_URL}`, {
      headers: { Accept: "application/json" },
    });

    expect(response.status).toBe(200);
    expect(target.calls).toBe(1);
    expect(target.seenUrls).toEqual([CLAUDE_METADATA_URL]);
    expect(target.seenInit?.redirect).toBe("manual");
    expect(target.seenInit?.method).toBe("GET");
    expect(target.seenInit?.signal).toBeDefined();
    await expect(response.json()).resolves.toEqual(CLAUDE_DOCUMENT);
  });

  it("fetches allowed JWKS endpoints and raises the size limit for them", async () => {
    const jwks = { keys: [{ kty: "EC", crv: "P-256", x: "x", y: "y" }] };
    for (const url of [CLAUDE_JWKS_URL, CHATGPT_JWKS_URL]) {
      const target = transportReturning(jsonResponse(jwks));
      const response = await target.transport(url);
      expect(response.status, url).toBe(200);
      expect(target.seenUrls).toEqual([url]);
      await expect(response.json()).resolves.toEqual(jwks);
    }
  });

  it("refuses URLs outside the allowlist before calling fetch", async () => {
    const target = transportReturning(jsonResponse({}));
    for (const url of [
      "https://evil.example/client.json",
      "https://evil.example/jwks.json",
      "https://claude.ai/other/jwks",
      "https://claude.ai/oauth/mcp-oauth-client-metadata?x=1",
      "http://claude.ai/oauth/mcp-oauth-client-metadata",
      "https://chatgpt.com/oauth/jwks.json/extra",
    ]) {
      await expect(target.transport(url), url).rejects.toThrow(/not allowed/);
    }
    expect(target.calls).toBe(0);
  });

  it("refuses redirects without following them", async () => {
    const target = transportReturning(
      new Response(null, { status: 302, headers: { location: "https://evil.example/" } }),
    );
    await expect(target.transport(CLAUDE_METADATA_URL)).rejects.toThrow(/refused a redirect/);
    expect(target.calls).toBe(1);
  });

  it("passes non-200 statuses through for the plugin to handle", async () => {
    const target = transportReturning(
      new Response(null, { status: 304, headers: { etag: '"abc"' } }),
    );
    const response = await target.transport(CLAUDE_METADATA_URL);
    expect(response.status).toBe(304);
    expect(response.headers.get("etag")).toBe('"abc"');
  });

  it("rejects metadata documents larger than 5 KiB, by header or by streaming body", async () => {
    const declaredTooLarge = transportReturning(
      jsonResponse({}, { "content-length": String(5 * 1024 + 1) }),
    );
    await expect(declaredTooLarge.transport(CLAUDE_METADATA_URL)).rejects.toThrow(/exceeds 5120/);

    const streamedTooLarge = transportReturning(
      new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode("x".repeat(5 * 1024 + 1)));
            controller.close();
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );
    await expect(streamedTooLarge.transport(CLAUDE_METADATA_URL)).rejects.toThrow(/exceeds 5120/);
  });

  it("rejects JWKS responses larger than 64 KiB", async () => {
    const tooLarge = transportReturning(
      new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode("x".repeat(64 * 1024 + 1)));
            controller.close();
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );
    await expect(tooLarge.transport(CLAUDE_JWKS_URL)).rejects.toThrow(/exceeds 65536/);
  });

  it("times out a fetch that does not answer in time", async () => {
    const hangingFetch: typeof fetch = (_input, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
      });
    const transport = createCimdTransport(
      { allowLoopbackRedirects: true },
      { fetch: hangingFetch, timeoutMs: 25 },
    );
    await expect(transport(CLAUDE_METADATA_URL)).rejects.toThrow(/timed out after 25ms/);
  });

  it("rejects an external signal that is already aborted", async () => {
    const target = transportReturning(jsonResponse(CLAUDE_DOCUMENT));
    const controller = new AbortController();
    controller.abort();
    await expect(
      target.transport(CLAUDE_METADATA_URL, { signal: controller.signal }),
    ).rejects.toThrow(/aborted/);
  });
});

describe("CIMD redirect URI policy", () => {
  it("accepts Claude's and ChatGPT's published redirect URIs", async () => {
    for (const [url, document] of [
      [CLAUDE_METADATA_URL, CLAUDE_DOCUMENT],
      [CHATGPT_METADATA_URL, CHATGPT_DOCUMENT],
    ] as const) {
      const target = transportReturning(jsonResponse(document));
      const response = await target.transport(url);
      expect(response.status, url).toBe(200);
    }
  });

  it("allows loopback callbacks only when the server allows loopback redirects", async () => {
    const allowed = transportReturning(jsonResponse(CLAUDE_CODE_DOCUMENT), {
      allowLoopbackRedirects: true,
    });
    await expect(allowed.transport(CLAUDE_CODE_URL)).resolves.toMatchObject({ status: 200 });

    const rejected = transportReturning(jsonResponse(CLAUDE_CODE_DOCUMENT), {
      allowLoopbackRedirects: false,
    });
    await expect(rejected.transport(CLAUDE_CODE_URL)).rejects.toThrow(/redirect policy/);
  });

  it("rejects metadata documents with redirect URIs outside the allowlist", async () => {
    const badRedirect = transportReturning(
      jsonResponse({ ...CLAUDE_DOCUMENT, redirect_uris: ["https://evil.example/callback"] }),
    );
    await expect(badRedirect.transport(CLAUDE_METADATA_URL)).rejects.toThrow(/redirect policy/);

    const badPostLogout = transportReturning(
      jsonResponse({
        ...CLAUDE_DOCUMENT,
        post_logout_redirect_uris: ["https://evil.example/logged-out"],
      }),
    );
    await expect(badPostLogout.transport(CLAUDE_METADATA_URL)).rejects.toThrow(/redirect policy/);

    const emptyRedirects = transportReturning(
      jsonResponse({ ...CLAUDE_DOCUMENT, redirect_uris: [] }),
    );
    await expect(emptyRedirects.transport(CLAUDE_METADATA_URL)).rejects.toThrow(/redirect policy/);
  });
});
