import type { StatelessMcpHandler } from "agents/mcp/server";
import { localhostAllowedOrigins, originValidationResponse } from "@modelcontextprotocol/server";
import { runWithRequestContext } from "./context";
import { isPagePath, renderPage } from "./pages";
import { type Directory, resolveIdentity } from "./tenant";
import type { Guard } from "./auth/guard";
import type { AuthLike } from "./auth/types";
import { withSecurityHeaders } from "./security-headers";
import { safeErrorDetails } from "./tools/errors";
import type { UserState } from "./user-state/durable-object";

// What the app needs, built fresh for each request (see index.ts for the deployed version
// and test/helpers.ts for the one the tests use).
export interface RequestDeps {
  guard: Guard; // verifies the access token on /mcp
  directory: Directory; // membership and roles
  auth: AuthLike; // Better Auth (for admin membership operations)
  authHandler: (request: Request) => Promise<Response>; // Better Auth's own routes
  settingsCache: KVNamespace | undefined; // per-company settings cache (tenant-scoped keys)
  userState: DurableObjectNamespace<UserState>; // this user's per-company Durable Object
}

function jsonError(status: number, error: string, message: string): Response {
  return new Response(JSON.stringify({ error, message }), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}

function requestId(): string {
  return crypto.randomUUID();
}

// The Origin values /mcp accepts. A browser sends `Origin`; an MCP client (Claude, ChatGPT,
// the CLI) does not, and the check passes those through because there is no browser origin
// to trust or refuse. When the header is present, it must name this server's own origin.
// The allowlist is hostnames only and port-agnostic, matching the SDK validator; on a
// loopback base URL the localhost hosts are allowed so a local Inspector can connect.
function allowedOriginHostnames(baseURL: string | undefined): string[] {
  if (!baseURL) return [];
  let hostname: string;
  try {
    hostname = new URL(baseURL).hostname;
  } catch {
    return [];
  }
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]"
    ? localhostAllowedOrigins()
    : [hostname];
}

// Routes the Worker's paths:
//   /mcp                      the MCP server, behind the access-token check
//   /api/auth/*, /.well-known/*  Better Auth (sign-in, OAuth endpoints, discovery documents)
//   /sign-in, /select-company, /consent   the pages Better Auth redirects people to
export function createApp(makeDeps: (env: Env) => RequestDeps, mcp: StatelessMcpHandler) {
  return {
    async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
      const url = new URL(request.url);
      const { pathname } = url;

      // Apply HSTS only when served over HTTPS (not on localhost)
      const includeHSTS = url.protocol === "https:";

      let deps: RequestDeps;
      try {
        deps = makeDeps(env);
      } catch (error) {
        // Most likely BETTER_AUTH_URL or BETTER_AUTH_SECRET is missing. Say so in the logs,
        // not to the caller. Only the error class and code: a config error can quote a URL.
        console.error("The Worker is misconfigured", safeErrorDetails(error));
        return withSecurityHeaders(
          jsonError(500, "server_misconfigured", "The server is not configured. Check the Worker's logs."),
          { includeHSTS },
        );
      }

      if (pathname === "/mcp") {
        // A browser request carries Origin; a non-browser MCP client does not. Reject a
        // present Origin from anywhere but this server (403, before the token is checked),
        // and let a request with no Origin through. The handler itself does no Origin check.
        const rejectedOrigin = originValidationResponse(
          request,
          allowedOriginHostnames(env.BETTER_AUTH_URL),
        );
        if (rejectedOrigin) return withSecurityHeaders(rejectedOrigin, { includeHSTS });

        const response = await deps.guard(request, async (claims, authInfo) => {
          // The token is valid. Now work out who this is and which company, and check the
          // database for a CURRENT membership. Then run the MCP handler inside that identity.
          const result = await resolveIdentity(claims, deps.directory);
          if (!result.ok) {
            return jsonError(result.status, result.status === 401 ? "invalid_token" : "access_denied", result.message);
          }
          return runWithRequestContext(
            {
              identity: result.identity,
              directory: deps.directory,
              requestId: requestId(),
              auth: deps.auth,
              settingsCache: deps.settingsCache,
              userState: deps.userState,
              // A test double may pass an empty object; only bind a real function.
              waitUntil:
                typeof ctx.waitUntil === "function" ? ctx.waitUntil.bind(ctx) : undefined,
            },
            // `fetch` (not the callable) so the verified token's scopes reach the tool
            // layer: each tool's scopeChallenge reads them from authInfo. Passing authInfo
            // is how a tool can answer 403 insufficient_scope instead of running.
            () => mcp.fetch(request, { authInfo }),
          );
        });
        return withSecurityHeaders(response, { includeHSTS });
      }

      if (pathname.startsWith("/api/auth/") || pathname.startsWith("/.well-known/")) {
        const response = await deps.authHandler(request);
        return withSecurityHeaders(response, { includeHSTS });
      }

      if (isPagePath(pathname) && request.method === "GET") {
        // renderPage sets the page's own CSP; withSecurityHeaders fills in the shared headers.
        return withSecurityHeaders(renderPage(pathname), { includeHSTS });
      }

      if (pathname === "/") {
        const response = new Response("Stockroom sales assistant MCP server (step 18). Add it to your MCP client as a connector at /mcp.\n", {
          headers: { "content-type": "text/plain; charset=utf-8" },
        });
        return withSecurityHeaders(response, { includeHSTS });
      }

      const notFound = new Response("Not found", { status: 404 });
      return withSecurityHeaders(notFound, { includeHSTS });
    },
  } satisfies ExportedHandler<Env>;
}
