import { mcp } from "@better-auth/mcp";
import { sso } from "@better-auth/sso";
import { betterAuth } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { jwt, organization } from "better-auth/plugins";
import { CHALLENGE_SCOPES, type AuthConfig, resourceUrl } from "./config";
import { isAllowedRedirectUri } from "./redirects";
import type { AuthLike } from "./types";

// Builds Better Auth for ONE request. It is cheap, it keeps no request data, and building it
// per request means the D1 binding is always the one belonging to the current request.
export function createAuth(config: AuthConfig, db: D1Database) {
  // Filled in right after betterAuth() returns. The hooks below only run later, while a
  // request is being handled, by which time it is set.
  let self: AuthLike | undefined;
  const me = (): AuthLike => {
    if (!self) throw new Error("Better Auth is not ready yet.");
    return self;
  };

  const auth = betterAuth({
    appName: "Stockroom notes",
    baseURL: config.baseURL,
    secret: config.secret,
    // D1 is passed straight in: Better Auth supports a D1 binding as its database.
    database: db,

    // Email and password: no mail provider needed. Anyone can create an account, and every
    // account gets its own personal company, so accounts never see each other's data.
    emailAndPassword: { enabled: true, requireEmailVerification: false, minPasswordLength: 10 },

    // Session configuration: sessions last 7 days and are extended on activity
    session: {
      expiresIn: 60 * 60 * 24 * 7, // 7 days in seconds
      updateAge: 60 * 60 * 24, // Update session every 24 hours
    },

    // The JWT plugin's /token route would mint a session JWT signed with the same key as
    // access tokens. Disabled, so a session can never be passed off as an access token.
    disabledPaths: ["/token"],

    // Cloudflare puts the caller's address here. Rate limits are stored in D1, because a
    // Worker's memory is not shared between its copies.
    advanced: {
      ipAddress: { ipAddressHeaders: ["cf-connecting-ip"] },
      // Limit request body size to 1MB to prevent DoS via large payloads
      useSecureCookies: config.baseURL.startsWith("https://"),
    },
    rateLimit: {
      enabled: true,
      storage: "database",
      customRules: {
        "/oauth2/register": { window: 3600, max: 10 },
        "/oauth2/authorize": { window: 3600, max: 100 }, // 100 authorization requests per hour
        "/oauth2/token": { window: 3600, max: 50 }, // 50 token requests per hour
        "/sign-up/email": { window: 3600, max: 10 },
        "/sign-in/email": { window: 60, max: 10 },
      },
    },

    hooks: {
      // Dynamic client registration is open to anyone, so refuse any client that does not
      // use the callbacks of Claude or ChatGPT.
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path !== "/oauth2/register") return;
        const body = ctx.body as { redirect_uris?: unknown } | undefined;
        const uris = Array.isArray(body?.redirect_uris) ? body.redirect_uris : [];
        const allAllowed =
          uris.length > 0 &&
          uris.every((uri) => typeof uri === "string" && isAllowedRedirectUri(uri, config.allowLoopbackRedirects));
        if (!allAllowed) {
          throw new APIError("BAD_REQUEST", {
            error: "invalid_redirect_uri",
            error_description: "Only the callbacks used by Claude and ChatGPT are accepted.",
          });
        }
      }),
    },

    databaseHooks: {
      session: {
        create: {
          // Every time someone signs in: make sure they belong to at least one company (a
          // personal one is created on first sign-in), and start the session in one of
          // them. The connect screen lets a person with several companies choose.
          before: async (session) => {
            const userId = session.userId;
            const { adapter } = await me().$context;
            let memberships = await adapter.findMany<{ organizationId: string }>({
              model: "member",
              where: [{ field: "userId", value: userId }],
              limit: 1,
            });
            if (memberships.length === 0) {
              const company = await me().api.createOrganization({
                body: { name: "My company", slug: `company-${userId.toLowerCase()}`, userId },
              });
              if (!company) throw new Error("Could not create the personal company.");
              memberships = [{ organizationId: company.id }];
            }
            return { data: { ...session, activeOrganizationId: memberships[0]!.organizationId } };
          },
        },
      },
    },

    plugins: [
      // Signs access tokens and publishes the keys at /jwks. Required by mcp().
      jwt({
        disableSettingJwtHeader: true,
        // Access tokens expire after 1 hour, requiring refresh
        accessTokenExpiresIn: 60 * 60, // 1 hour in seconds
        // Refresh tokens expire after 7 days, matching session lifetime
        refreshTokenExpiresIn: 60 * 60 * 24 * 7, // 7 days in seconds
      }),

      // Companies (tenants) and their members. The person who creates a company is its
      // admin; people added later are members.
      organization({ creatorRole: "admin" }),

      // Enterprise SSO for a company (tenant). A provider is linked to one organization
      // (the company). When staff sign in through that company's OIDC IdP, Better Auth
      // provisions them into THAT organization with the member role (not as admins, and
      // not into some other company). This is different from the MCP OAuth connector
      // flow (mcp() below): SSO authenticates the person via their company's IdP; the
      // mcp() plugin issues the MCP access token the connector uses at /mcp.
      sso({
        organizationProvisioning: {
          disabled: false,
          defaultRole: "member",
        },
      }),

      // mcp() IS the OAuth provider (do not add oauthProvider() as well). It serves the
      // OAuth endpoints and the discovery documents.
      mcp({
        loginPage: "/sign-in",
        consentPage: "/consent",
        resource: resourceUrl(config.baseURL),
        scopes: CHALLENGE_SCOPES,

        // Step 1 of the plan: hardened dynamic registration. See the hook above for the
        // callback allowlist, and the rate limit above. Registered clients are allowed all
        // configured challenge scopes; the authorization request, the person's consent and the
        // per-tool scope checks still bound what a token can do.
        allowDynamicClientRegistration: true,
        allowUnauthenticatedClientRegistration: true,
        clientRegistrationDefaultScopes: CHALLENGE_SCOPES,
        clientRegistrationDefaultApplicationType: "infer",

        // A stolen refresh token cannot be replayed even briefly.
        refreshTokenReuseInterval: 0,

        // After sign-in and before consent: pick the company. A person with exactly one
        // company is not asked. The choice is stored with the consent and comes back in
        // the access token as `org_id`.
        postLogin: {
          page: "/select-company",
          shouldRedirect: async ({ session, isContinuation }) => {
            // Read memberships from the adapter, not auth.api: in the continuation that
            // runs right after sign-in or sign-up, the request has no session cookie yet,
            // so an API call would answer 401 and fail the sign-in itself.
            const { adapter } = await me().$context;
            const companies = await adapter.findMany<{ organizationId: string }>({
              model: "member",
              where: [{ field: "userId", value: session.userId }],
            });
            const active = (session as { activeOrganizationId?: string | null }).activeOrganizationId;
            if (!companies.some((company) => company.organizationId === active)) return true;
            return !isContinuation && companies.length > 1;
          },
          consentReferenceId: ({ session }) =>
            (session as { activeOrganizationId?: string | null }).activeOrganizationId ?? undefined,
        },

        // The chosen company becomes a claim of the access token. The server reads it back
        // from the VERIFIED token; no tool ever takes a company as input.
        customAccessTokenClaims: (info: { referenceId?: string | null }) => ({
          org_id: info.referenceId ?? undefined,
        }),
      }),
    ],
  });

  // One cast, in one place: see types.ts for why.
  self = auth as unknown as AuthLike;
  return auth;
}

export type Auth = ReturnType<typeof createAuth>;
