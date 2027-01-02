import type { ClientMetadataResourceFetch } from "@better-auth/oauth-provider";
import { isAllowedRedirectUri } from "./redirects";

// Client ID Metadata Documents (CIMD) let Claude and ChatGPT identify themselves with an
// HTTPS URL instead of registering through DCR. The CIMD plugin fetches the client_id
// metadata document through the transport supplied here, and also fetches a client's
// jwks_uri through the same transport once the client uses private_key_jwt.
//
// We restrict that boundary to the exact hosts and endpoints Anthropic and OpenAI publish:
//   Claude (web, Desktop): https://claude.ai/oauth/mcp-oauth-client-metadata
//                          https://claude.ai/oauth/mcp-oauth-client-metadata/confidential_client
//   Claude Code:           https://claude.ai/oauth/claude-code-client-metadata
//   ChatGPT:               https://chatgpt.com/oauth/client.json
//                          https://chatgpt.com/oauth/public-client.json
//                          https://chatgpt.com/oauth/<callback-id>/client.json
// The matching JWKS endpoints are allowed only for the clients that publish them:
//   https://claude.ai/v1/mcp/jwks
//   https://chatgpt.com/oauth/jwks.json
//
// Cloudflare Workers' fetch() cannot resolve DNS once and pin the address for the connection,
// so this transport intentionally does NOT do DNS pinning. Restricting requests to two
// Cloudflare-fronted hosts, refusing redirects, and bounding time and response size keeps the
// remaining risk small. Documented in NOTES.md.

const ALLOWED_HOSTS = new Set(["claude.ai", "chatgpt.com"]);

const CLAUDE_METADATA_PATHS = new Set([
  "/oauth/mcp-oauth-client-metadata",
  "/oauth/mcp-oauth-client-metadata/confidential_client",
  "/oauth/claude-code-client-metadata",
]);
const CLAUDE_JWKS_PATH = "/v1/mcp/jwks";

const CHATGPT_METADATA_PATHS = new Set([
  "/oauth/client.json",
  "/oauth/public-client.json",
]);
const CHATGPT_CALLBACK_METADATA_PATH = /^\/oauth\/([A-Za-z0-9_-]{1,128})\/client\.json$/;
const CHATGPT_JWKS_PATH = "/oauth/jwks.json";

const METADATA_MAX_BYTES = 5 * 1024; // matches @better-auth/cimd's metadata document limit
const JWKS_MAX_BYTES = 64 * 1024; // matches the OAuth provider's JWKS limit
const DEFAULT_TIMEOUT_MS = 5_000; // matches @better-auth/cimd's metadata fetch timeout

type CimdResourceKind = "metadata" | "jwks";

// Mark timeouts and aborts with error codes the OAuth provider's transport handling recognizes,
// so a temporary network failure can use its stale-if-error path instead of looking terminal.
function cimdNetworkError(message: string, code: "ETIMEDOUT" | "ERR_CIMD_REQUEST_ABORTED"): Error {
  const error = new Error(message) as Error & { code: string };
  error.code = code;
  return error;
}

function classifyCimdResourceUrl(value: string): CimdResourceKind | null {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  if (url.username || url.password || url.port) return null;
  if (url.search || url.hash) return null;
  if (!ALLOWED_HOSTS.has(url.hostname)) return null;

  if (url.hostname === "claude.ai") {
    if (CLAUDE_METADATA_PATHS.has(url.pathname)) return "metadata";
    if (url.pathname === CLAUDE_JWKS_PATH) return "jwks";
    return null;
  }

  if (CHATGPT_METADATA_PATHS.has(url.pathname) || CHATGPT_CALLBACK_METADATA_PATH.test(url.pathname)) {
    return "metadata";
  }
  if (url.pathname === CHATGPT_JWKS_PATH) return "jwks";
  return null;
}

// Pre-fetch gate for the CIMD plugin: only the two vendors' published metadata documents may be
// fetched as a client_id. The transport applies the same URL classifier as defense in depth.
export function isAllowedCimdMetadataUrl(clientIdUrl: string): boolean {
  return classifyCimdResourceUrl(clientIdUrl) === "metadata";
}

export interface CimdTransportDependencies {
  fetch?: typeof fetch;
  timeoutMs?: number;
}

function assertAllowedMetadataRedirects(body: Uint8Array, allowLoopbackRedirects: boolean): void {
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(body));
  } catch {
    // Let the CIMD plugin report invalid JSON with its own error message.
    return;
  }
  if (!parsed || typeof parsed !== "object") return;
  const document = parsed as Record<string, unknown>;

  for (const field of ["redirect_uris", "post_logout_redirect_uris"]) {
    const value = document[field];
    if (value === undefined) continue;
    const valid =
      Array.isArray(value) &&
      value.length > 0 &&
      value.every(
        (uri) => typeof uri === "string" && isAllowedRedirectUri(uri, allowLoopbackRedirects),
      );
    if (!valid) {
      throw new Error(`CIMD metadata ${field} is not allowed by the server's redirect policy`);
    }
  }
}

async function readBodyWithLimit(
  response: Response,
  maxBytes: number,
  signal: AbortSignal,
  abortPromise: Promise<never>,
): Promise<Uint8Array> {
  const contentLength = response.headers.get("content-length");
  if (contentLength) {
    const declaredBytes = Number.parseInt(contentLength, 10);
    if (Number.isFinite(declaredBytes) && declaredBytes > maxBytes) {
      await response.body?.cancel();
      throw new Error(`CIMD resource exceeds ${maxBytes} bytes`);
    }
  }
  if (!response.body) return new Uint8Array();

  const reader = response.body.getReader();
  const onAbort = () => {
    void reader.cancel().catch(() => {});
  };
  if (signal.aborted) onAbort();
  else signal.addEventListener("abort", onAbort, { once: true });

  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await Promise.race([reader.read(), abortPromise]);
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel();
        throw new Error(`CIMD resource exceeds ${maxBytes} bytes`);
      }
      chunks.push(value);
    }
  } finally {
    signal.removeEventListener("abort", onAbort);
  }

  const body = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
}

export function createCimdTransport(
  options: { allowLoopbackRedirects: boolean },
  dependencies: CimdTransportDependencies = {},
): ClientMetadataResourceFetch {
  const timeoutMs = dependencies.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  return async (input, init) => {
    const rawUrl =
      typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const kind = classifyCimdResourceUrl(rawUrl);
    if (!kind) {
      throw new Error("CIMD resource URL is not allowed by this server");
    }

    const fetchImpl = dependencies.fetch ?? fetch;
    const controller = new AbortController();
    const externalSignal = init?.signal;

    let didTimeout = false;
    let rejectAbort!: (error: Error) => void;
    const abortPromise = new Promise<never>((_, reject) => {
      rejectAbort = reject;
    });
    // The race attaches handlers only while a fetch or body read is in progress; absorb any
    // rejection that lands in the gap so it is never reported as unhandled.
    void abortPromise.catch(() => {});

    const abortWith = (error: Error) => {
      if (controller.signal.aborted) return;
      controller.abort(error);
      rejectAbort(error);
    };

    const timer = setTimeout(() => {
      didTimeout = true;
      abortWith(cimdNetworkError(`CIMD resource fetch timed out after ${timeoutMs}ms`, "ETIMEDOUT"));
    }, timeoutMs);

    const abortFromExternal = () =>
      abortWith(cimdNetworkError("CIMD resource fetch was aborted", "ERR_CIMD_REQUEST_ABORTED"));
    if (externalSignal) {
      if (externalSignal.aborted) abortFromExternal();
      else externalSignal.addEventListener("abort", abortFromExternal, { once: true });
    }

    try {
      let response: Response;
      try {
        response = await Promise.race([
          fetchImpl(new URL(rawUrl).href, {
            ...init,
            method: "GET",
            // Never follow a redirect, even if a caller passes a different mode.
            redirect: "manual",
            signal: controller.signal,
          }),
          abortPromise,
        ]);
      } catch (error) {
        if (didTimeout) {
          throw cimdNetworkError(
            `CIMD resource fetch timed out after ${timeoutMs}ms`,
            "ETIMEDOUT",
          );
        }
        throw error;
      }

      // 304 is the plugin's conditional-revalidation response, not a redirect. Every other
      // 3xx is refused rather than followed.
      const isRedirect =
        response.status >= 300 && response.status < 400 && response.status !== 304;
      if (response.redirected || isRedirect) {
        await response.body?.cancel();
        throw new Error("CIMD resource fetch refused a redirect");
      }

      // The CIMD plugin handles non-200 statuses (for example 304 revalidation or an error).
      // Do not read or pass on a body for those responses.
      if (response.status !== 200) {
        await response.body?.cancel();
        return new Response(null, {
          status: response.status,
          statusText: response.statusText,
          headers: response.headers,
        });
      }

      const maxBytes = kind === "metadata" ? METADATA_MAX_BYTES : JWKS_MAX_BYTES;
      let body: Uint8Array;
      try {
        body = await readBodyWithLimit(response, maxBytes, controller.signal, abortPromise);
      } catch (error) {
        if (didTimeout) {
          throw cimdNetworkError(
            `CIMD resource fetch timed out after ${timeoutMs}ms`,
            "ETIMEDOUT",
          );
        }
        throw error;
      }

      if (kind === "metadata") {
        assertAllowedMetadataRedirects(body, options.allowLoopbackRedirects);
      }

      // Return a fresh response carrying the checked body. Drop encoding/length headers because
      // the Workers runtime has already decoded the body.
      const headers = new Headers(response.headers);
      headers.delete("content-encoding");
      headers.delete("content-length");
      return new Response(body, {
        status: response.status,
        statusText: response.statusText,
        headers,
      });
    } finally {
      clearTimeout(timer);
      externalSignal?.removeEventListener("abort", abortFromExternal);
    }
  };
}
