import type { StatelessMcpHandler } from "agents/mcp/server";
import { localhostAllowedOrigins, originValidationResponse } from "@modelcontextprotocol/server";
import { CheckoutPermissionError, startPlanCheckout } from "./billing/checkout";
import { isPlanId, planById } from "./billing/plans";
import { recordCheckoutSession } from "./billing/store";
import {
  BillingNotConfiguredError,
  PlanPriceMissingError,
  createStripeCheckoutGateway,
} from "./billing/stripe-gateway";
import { handleStripeWebhook } from "./billing/stripe-webhook";
import { runWithRequestContext } from "./context";
import { routeTenant } from "./db/router";
import { isPagePath, renderPage } from "./pages";
import { isChatGptListing } from "./listing-surface";
import { isSafeId, type Directory, type Identity, resolveIdentity } from "./tenant";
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

// Billing upgrade CSRF: the GET page issues a random token in both an HttpOnly cookie and
// a hidden form field. A cross-site page cannot read the token, and the check does not
// depend on the browser's Origin header, which may be absent or an opaque `null` when the
// upgrade link is opened from an external app such as Claude.
const BILLING_CSRF_COOKIE = "stockroom_billing_csrf";
const BILLING_CSRF_MAX_AGE_SECONDS = 600;

function newBillingCsrfToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function cookieValue(header: string | null, name: string): string {
  if (!header) return "";
  for (const part of header.split(";")) {
    const separator = part.indexOf("=");
    if (separator < 0) continue;
    if (part.slice(0, separator).trim() !== name) continue;
    return part.slice(separator + 1).trim();
  }
  return "";
}

function tokensMatch(left: string, right: string): boolean {
  if (left.length === 0 || left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) {
    difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return difference === 0;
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
//   /stripe/webhook           Stripe webhooks, authenticated by signature instead of a token
//   /api/auth/*, /.well-known/*  Better Auth (sign-in, OAuth endpoints, discovery documents)
//   /sign-in, /select-company, /consent   the pages Better Auth redirects people to
//   /billing/success, /billing/cancel     where Stripe Checkout returns the person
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

      if (pathname === "/stripe/webhook") {
        // Stripe has no signed-in user. The handler verifies Stripe's signature over the
        // raw body before reading anything, and returns 400 for a bad or missing signature.
        if (request.method !== "POST") {
          const notAllowed = new Response("Method not allowed", {
            status: 405,
            headers: { allow: "POST" },
          });
          return withSecurityHeaders(notAllowed, { includeHSTS });
        }
        const response = await handleStripeWebhook(request, env);
        return withSecurityHeaders(response, { includeHSTS });
      }

      if (pathname === "/billing/upgrade") {
        // The ChatGPT listing must not serve a transactional upgrade page (OpenAI 5.1).
        if (isChatGptListing(env.LISTING_SURFACE)) {
          return withSecurityHeaders(
            new Response("Not found", {
              status: 404,
              headers: { "content-type": "text/plain; charset=utf-8" },
            }),
            { includeHSTS },
          );
        }
        if (request.method !== "GET" && request.method !== "POST") {
          const notAllowed = new Response("Method not allowed", {
            status: 405,
            headers: { allow: "GET, POST" },
          });
          return withSecurityHeaders(notAllowed, { includeHSTS });
        }

        const planParam = url.searchParams.get("plan");
        if (!isPlanId(planParam)) {
          return withSecurityHeaders(
            new Response(
              "<!doctype html><title>Choose a plan</title><h1>Choose a plan</h1>" +
                "<p>Open the upgrade link from your MCP client again so it names the plan to buy.</p>",
              { status: 400, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } },
            ),
            { includeHSTS },
          );
        }
        const plan = planById(planParam);

        const escapes: Record<string, string> = {
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        };
        const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (char) => escapes[char] ?? char);
        const htmlPage = (
          title: string,
          body: string,
          status: number,
          extraHeaders: Record<string, string> = {},
        ) => {
          const nonce = crypto.randomUUID().replace(/-/g, "");
          const html =
            '<!doctype html><html lang="en"><head><meta charset="utf-8">' +
            '<meta name="viewport" content="width=device-width, initial-scale=1">' +
            "<title>" + escapeHtml(title) + "</title>" +
            '<style nonce="' + nonce + '">body{max-width:32rem;margin:3rem auto;padding:0 1rem;' +
            "line-height:1.5;font-family:system-ui,sans-serif}button{font:inherit;margin-top:1rem;" +
            "padding:.6rem 1rem;cursor:pointer}</style></head><body>" +
            body + "</body></html>";
          return withSecurityHeaders(
            new Response(html, {
              status,
              headers: {
                "content-type": "text/html; charset=utf-8",
                "cache-control": "no-store",
                ...extraHeaders,
                "content-security-policy":
                  "default-src 'none'; style-src 'nonce-" + nonce + "'; " +
                  "form-action 'self' https://checkout.stripe.com; " +
                  "base-uri 'none'; frame-ancestors 'none'",
              },
            }),
            { includeHSTS },
          );
        };

        if (request.method === "GET") {
          const csrfToken = newBillingCsrfToken();
          const cookieAttributes =
            "Path=/billing/upgrade; HttpOnly; SameSite=Lax; Max-Age=" +
            BILLING_CSRF_MAX_AGE_SECONDS +
            (url.protocol === "https:" ? "; Secure" : "");
          const body =
            "<h1>Upgrade to " + escapeHtml(plan.name) + "</h1>" +
            "<p>" + escapeHtml(plan.summary) + "</p>" +
            "<ul><li>$" + plan.priceUsd + " per month</li><li>" +
            plan.monthlyToolCalls.toLocaleString("en-US") + " tool calls per month</li></ul>" +
            "<p>You need to be signed in to this server in this browser as a company owner or admin. " +
            'If you are not, <a href="/sign-in">sign in</a> and reopen the upgrade link.</p>' +
            '<form method="post" action="/billing/upgrade?plan=' + encodeURIComponent(plan.id) + '">' +
            '<input type="hidden" name="csrf_token" value="' + escapeHtml(csrfToken) + '">' +
            '<button type="submit">Continue to Stripe Checkout</button></form>' +
            "<p>Stripe handles payment on its own page outside the chat; card details never enter " +
            "Stockroom. The plan changes only after Stripe's signed webhook confirms payment.</p>";
          return htmlPage("Upgrade to " + plan.name, body, 200, {
            "set-cookie": BILLING_CSRF_COOKIE + "=" + csrfToken + "; " + cookieAttributes,
          });
        }

        // CSRF: require the token issued with the GET page in both the HttpOnly cookie and
        // the form body. The Origin header may differ or be `null` when Claude opens the
        // page, so the unguessable double-submit token is the proof this POST came from
        // the upgrade page itself.
        const form = new URLSearchParams(new TextDecoder().decode(await request.arrayBuffer()));
        const submittedToken = form.get("csrf_token") ?? "";
        const cookieToken = cookieValue(request.headers.get("cookie"), BILLING_CSRF_COOKIE);
        if (!tokensMatch(submittedToken, cookieToken)) {
          return htmlPage(
            "Request refused",
            "<h1>Request refused</h1><p>Open the upgrade link from Stockroom again.</p>",
            403,
          );
        }

        if (typeof deps.auth.api.getSession !== "function") {
          return htmlPage(
            "Sign in required",
            '<h1>Sign in required</h1><p>Sign in in this browser, then reopen the upgrade link: ' +
              '<a href="/sign-in">sign in</a>.</p>',
            503,
          );
        }

        let session: Awaited<ReturnType<NonNullable<AuthLike["api"]["getSession"]>>> = null;
        try {
          session = await deps.auth.api.getSession({ headers: request.headers });
        } catch (error) {
          console.error("Could not read the browser session for billing", safeErrorDetails(error));
          return htmlPage(
            "Could not verify your session",
            "<h1>Could not verify your session</h1><p>Nothing was charged. Try again in a moment.</p>",
            503,
          );
        }

        const userId = session?.user?.id;
        const orgId = session?.session?.activeOrganizationId;
        if (!isSafeId(userId) || !isSafeId(orgId)) {
          return htmlPage(
            "Sign in required",
            '<h1>Sign in required</h1><p>Sign in to Stockroom in this browser as a company owner ' +
              'or admin, then reopen the upgrade link: <a href="/sign-in">sign in</a>.</p>',
            401,
          );
        }

        let role: Awaited<ReturnType<Directory["roleOf"]>>;
        let tier: Awaited<ReturnType<NonNullable<Directory["tierOf"]>>> | undefined;
        try {
          role = await deps.directory.roleOf(orgId, userId);
          tier = await deps.directory.tierOf?.(orgId);
        } catch (error) {
          console.error("Could not verify company membership for billing", safeErrorDetails(error));
          return htmlPage(
            "Could not verify your company",
            "<h1>Could not verify your company</h1><p>Nothing was charged. Try again in a moment.</p>",
            503,
          );
        }

        if (!role) {
          return htmlPage(
            "Not a member of this company",
            "<h1>Not a member of this company</h1><p>Ask a company owner or admin to upgrade.</p>",
            403,
          );
        }
        if (role !== "admin") {
          return htmlPage(
            "Only an owner or admin can upgrade",
            "<h1>Only an owner or admin can upgrade</h1><p>Ask a company owner or admin to open this upgrade link.</p>",
            403,
          );
        }

        const identity: Identity = { userId, orgId, role, tier: tier ?? "shared" };
        try {
          const route = await routeTenant(identity.orgId, env);
          const tenantCtx = { connectionString: route.connectionString, orgId: identity.orgId };
          const result = await startPlanCheckout({
            identity,
            planId: plan.id,
            gateway: createStripeCheckoutGateway(env.STRIPE_SECRET_KEY),
            recordSession: (record) => recordCheckoutSession(tenantCtx, record),
            baseUrl: env.BETTER_AUTH_URL,
          });
          return withSecurityHeaders(
            new Response(null, {
              status: 303,
              headers: { location: result.checkoutUrl, "cache-control": "no-store" },
            }),
            { includeHSTS },
          );
        } catch (error) {
          if (error instanceof CheckoutPermissionError) {
            return htmlPage(
              "Only an owner or admin can upgrade",
              "<h1>Only an owner or admin can upgrade</h1><p>Ask a company owner or admin to open this upgrade link.</p>",
              403,
            );
          }
          if (error instanceof BillingNotConfiguredError || error instanceof PlanPriceMissingError) {
            console.error("Plan checkout is not ready", {
              operation: "billing.upgrade_page",
              ...safeErrorDetails(error),
            });
            return htmlPage(
              "Checkout is not ready",
              "<h1>Checkout is not ready</h1><p>" + escapeHtml(error.message) +
                "</p><p>Nothing was charged and no plan changed.</p>",
              503,
            );
          }
          const code = safeErrorDetails(error).code;
          if (code === "42P01" || code === "42703" || code === "3F000") {
            console.error("Plan checkout failed: missing schema", {
              operation: "billing.upgrade_page",
              ...safeErrorDetails(error),
            });
            return htmlPage(
              "Checkout is not ready",
              "<h1>Checkout is not ready</h1><p>The billing database is missing part of the " +
                "step 20 schema. Run <code>npm run migrate</code> and try again. Nothing was charged.</p>",
              500,
            );
          }
          console.error("Plan checkout failed", {
            operation: "billing.upgrade_page",
            ...safeErrorDetails(error),
          });
          return htmlPage(
            "Could not start Checkout",
            "<h1>Could not start Checkout</h1><p>Nothing was charged and no plan changed. Try again in a moment.</p>",
            500,
          );
        }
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
        const response = new Response("Stockroom sales assistant MCP server (step 20). Add it to your MCP client as a connector at /mcp.\n", {
          headers: { "content-type": "text/plain; charset=utf-8" },
        });
        return withSecurityHeaders(response, { includeHSTS });
      }

      const notFound = new Response("Not found", { status: 404 });
      return withSecurityHeaders(notFound, { includeHSTS });
    },
  } satisfies ExportedHandler<Env>;
}
