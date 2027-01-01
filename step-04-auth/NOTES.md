# Step 04 notes

**Live `/mcp` URL:** https://learn-mcp-step-04.learn-mcp-step01.workers.dev/mcp

## What this step adds

Better Auth (OAuth) in front of the notes server, with Cloudflare D1 as Better Auth's database, so Claude and ChatGPT can sign a person in when they add the connector. Notes are now per user, inside a company.

| Piece | Where |
| --- | --- |
| Better Auth with `mcp()` (the OAuth provider), `cimd()`, `jwt`, `organization` | `src/auth/auth.ts` |
| CIMD transport, URL allowlist and redirect policy | `src/auth/cimd.ts`, `src/auth/redirects.ts` |
| Token check on `/mcp` (signature, issuer, audience, expiry, scope) | `src/auth/guard.ts` |
| Who is calling: user and company from the token, role from D1 on every request | `src/tenant.ts`, `src/app.ts` |
| Identity reaches `createServer()` through an AsyncLocalStorage | `src/context.ts` |
| Per-user notes: `org:<orgId>:user:<userId>:note:<id>` | `src/notes/store.ts` |
| Admin-only `list_company_members` | `src/tools/list-company-members.ts` |
| Sign-in, choose-company and consent pages | `src/pages.ts` |

## Decisions

1. **Client registration: Client ID Metadata Documents (CIMD) first, with hardened Dynamic Client Registration (DCR) kept only as the fallback older clients use.** `@better-auth/cimd` 1.7.29 is wired into `src/auth/auth.ts` with `metadataProfile: "mcp-2026-07-28"`. Better Auth requires an application-supplied `fetchClientMetadataResource` transport for a non-localhost deployment. Ours (`src/auth/cimd.ts`) allows only exact Claude and ChatGPT metadata document URLs and JWKS URLs, and checks the host and path before fetching. It requires HTTPS, rejects credentials, ports, query strings and fragments, sends `redirect: "manual"` and refuses every 3xx except 304 (conditional revalidation), limits each fetch to 5 seconds, limits metadata to 5 KiB and JWKS to 64 KiB, and applies the same redirect URI allowlist as DCR to `redirect_uris` and `post_logout_redirect_uris` in the fetched document. `private_key_jwt` clients have their `jwks_uri` fetched only when a client assertion is verified, through the same transport.
   - **Allowed URLs (verified live on 2027-01-01, all HTTP 200):**
     - `https://claude.ai/oauth/mcp-oauth-client-metadata` — Claude web/Desktop, `token_endpoint_auth_method: "none"`, redirect `https://claude.ai/api/mcp/auth_callback`.
     - `https://claude.ai/oauth/mcp-oauth-client-metadata/confidential_client` — confidential Claude client, `private_key_jwt`, `jwks_uri: https://claude.ai/v1/mcp/jwks`.
     - `https://claude.ai/oauth/claude-code-client-metadata` — Claude Code, loopback redirects; accepted only when this Worker runs on localhost, because a deployed Worker refuses loopback callbacks.
     - `https://chatgpt.com/oauth/client.json` — ChatGPT, `private_key_jwt` (also advertises `none`), redirect `https://chatgpt.com/connector_platform_oauth_redirect`, `jwks_uri: https://chatgpt.com/oauth/jwks.json`.
     - `https://chatgpt.com/oauth/public-client.json` — public ChatGPT client, `none`.
     - `https://chatgpt.com/oauth/<callback-id>/client.json` — per-connector ChatGPT document, redirect `https://chatgpt.com/connector/oauth/<callback-id>`.
     - JWKS: `https://claude.ai/v1/mcp/jwks` and `https://chatgpt.com/oauth/jwks.json`.
   - **DNS pinning is not done.** Some Better Auth CIMD guidance expects the transport to resolve the metadata host once and pin the approved IP address while verifying TLS. Cloudflare Workers has no DNS resolution API, plain `fetch()` cannot pin an address or expose the connection for that check, and `connect()` does not support the custom TLS hostname that HTTPS pinning needs. A DNS check followed by ordinary `fetch()` would still be open to DNS rebinding, so it is not attempted. Instead the transport is restricted to two exact Cloudflare-fronted hostnames and exact paths, refuses redirects, and bounds time and response size. This is a known limitation of running CIMD on Workers, recorded here rather than claiming address pinning that the platform cannot do.
   - **DCR stays on as fallback** (`allowDynamicClientRegistration: true`, `allowUnauthenticatedClientRegistration: true`). The `before` hook refuses any client whose `redirect_uris` or optional `post_logout_redirect_uris` are outside the Claude/ChatGPT callback allowlist on `/oauth2/register`, `/oauth2/create-client`, `/oauth2/update-client` and their `/admin/oauth2/*` variants, so the authenticated account endpoints cannot plant an open redirect either. Clients get only the server's configured scopes; extra scopes are refused; registration and client management are rate limited in D1.
   - **Which one Claude and ChatGPT use:** Discovery now advertises `client_id_metadata_document_supported: true`, `token_endpoint_auth_methods_supported` including `"none"` and `"private_key_jwt"`, and `registration_endpoint` for DCR fallback. The MCP 2026-07-28 spec prefers CIMD. Both clients publish CIMD metadata documents (links above). Whether a particular client build chooses CIMD or falls back to DCR at runtime, and a complete live sign-in, are **unverified** until tested against the deployed Worker in claude.ai, Claude Desktop and ChatGPT.
2. **Sign-in:** email and password, no email verification (no mail provider needed). Every account gets its own personal company on first sign-in.
3. **Roles:** `member` and `admin` only. Better Auth's `owner` counts as `admin`; an unknown role gets no access.
4. **Scopes:** one scope, `mcp:tools`. Roles are checked in D1, not as scopes.
5. **List-changed notifications:** kept as in step 3. They are broadcast to every open listen stream in the isolate, so a save in one company can wake another company's listener. No note content is ever sent, only "the list changed". Step 7 revisits this.
6. **Dependencies:** Better Auth and its matching plugins (`@better-auth/mcp`, `@better-auth/cimd`, `@better-auth/oauth-provider`) are pinned to 1.7.29 in `package.json`.

## Better Auth configuration

Each option set in `src/auth/auth.ts` and why:

- **`appName`, `baseURL`, `secret`, `database`** — identifies the server, sets the OAuth issuer origin (`BETTER_AUTH_URL`), supplies the signing secret, and passes the D1 binding straight in as Better Auth's database.
- **`emailAndPassword`** — enables email/password sign-in with a 10-character minimum and no email verification (no mail provider in this step).
- **`session`** — sessions last 7 days and their expiry is extended once a day on activity.
- **`disabledPaths: ["/token"]`** — disables the JWT plugin's `/token` route so a session JWT signed with the same key can never be passed off as an access token.
- **`advanced.ipAddress`** — takes the caller IP from Cloudflare's `cf-connecting-ip` header for rate limiting.
- **`advanced.useSecureCookies`** — marks session cookies `Secure` whenever `BETTER_AUTH_URL` is HTTPS (locally over HTTP they remain usable).
- **`rateLimit`** — enabled with D1 storage (Worker memory is per-isolate, so limits must live in D1): registration, client create/update, authorize, token exchange, sign-up and sign-in each have a custom window.
- **`hooks.before`** — enforces the Claude/ChatGPT callback allowlist on client creation and update endpoints (DCR fallback and authenticated client management).
- **`databaseHooks.session.create.before`** — creates a personal company on a user's first sign-in and makes it the active company for the session.
- **`plugins.jwt`** — signs access tokens (1 hour) and refresh tokens (7 days) and publishes the keys at `/jwks`; `disableSettingJwtHeader` keeps the JWT out of response headers.
- **`plugins.organization`** — companies and their members; the creator is `admin`, and roles are re-read from D1 on every request.
- **`plugins.mcp`** — the OAuth provider and discovery endpoints: `loginPage` and `consentPage` point at this Worker's pages; `resource` sets the token audience to `<baseURL>/mcp`; `scopes` limits what can be granted; `allowDynamicClientRegistration`, `allowUnauthenticatedClientRegistration`, `clientRegistrationDefaultScopes` and `clientRegistrationDefaultApplicationType` configure the DCR fallback; `refreshTokenReuseInterval: 0` stops refresh-token replay; `postLogin` sends multi-company users to `/select-company`; `consentReferenceId` and `customAccessTokenClaims` put the chosen company in the token as `org_id`.
- **`plugins.cimd`** — turns on Client ID Metadata Documents: `fetchClientMetadataResource` is our restricted transport, `metadataProfile: "mcp-2026-07-28"` applies that profile's validation, and `isMetadataDocumentUrlAllowed` is our pre-fetch URL allowlist.

## Set up

```bash
npm install
npx wrangler d1 create learn-mcp-step-04-auth            # paste the database_id into wrangler.jsonc
npx wrangler kv namespace create NOTES-step-04           # paste the id into wrangler.jsonc
cp .dev.vars.example .dev.vars                           # then put a real BETTER_AUTH_SECRET in it
npm run auth:generate                                    # writes migrations/0001_better_auth.sql
npm run db:migrate:local
npm run dev
```

Deploy: set `BETTER_AUTH_URL` in `wrangler.jsonc` `vars` to your Worker's origin (no path, no trailing slash), run `npx wrangler secret put BETTER_AUTH_SECRET`, run `npm run db:migrate:remote`, then `npm run deploy`. `BETTER_AUTH_URL` is a plain variable, not a secret; locally both values come from `.dev.vars`.

```bash
cd step-04-auth
npx wrangler login                         # if not already signed in
npx wrangler whoami                        # confirm the intended Cloudflare account
npx wrangler d1 migrations apply DB --remote
npx wrangler secret put BETTER_AUTH_SECRET # paste a long random value
npm run deploy
```

## Security measures in this step

- **Token and session lifetimes:** access tokens 1 hour; refresh tokens 7 days; sessions 7 days, extended once a day on activity. Cookies are marked `Secure` when `BETTER_AUTH_URL` starts with `https://`. Refresh-token reuse interval is 0.
- **Rate limits (stored in D1):** `/oauth2/register` 10/hour, `/oauth2/create-client` 10/hour, `/oauth2/update-client` 20/hour, `/oauth2/authorize` 100/hour, `/oauth2/token` 50/hour, `/sign-up/email` 10/hour, `/sign-in/email` 10/minute.
- **Security headers:** every response from `createApp` (HTML pages, `/mcp`, `/api/auth/*`, `/.well-known/*`, `/`, 404 and the misconfiguration error) gets `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer` and `X-Permitted-Cross-Domain-Policies: none`. HTTPS requests also get `Strict-Transport-Security: max-age=31536000; includeSubDomains`. HTML pages additionally get a per-response nonce CSP with `frame-ancestors 'none'`.
- **Client registration (CIMD):** exact Claude/ChatGPT metadata and JWKS URLs only, HTTPS only, no credentials/ports/query/fragment, host checked before any fetch, redirects refused (except 304 revalidation), 5-second timeout, 5 KiB metadata / 64 KiB JWKS body caps, redirect allowlist enforced on the fetched document and applied again by the CIMD plugin. No DNS pinning (see Decisions).
- **Client registration (DCR fallback) and client management:** only the Claude and ChatGPT callback allowlist is accepted for `redirect_uris` and optional `post_logout_redirect_uris` on register, create and update; the server assigns its configured scopes and rejects requests for other scopes; accounts cannot modify clients created from a metadata document.
- **`/mcp` guard:** verifies the token signature against the local JWKS, the issuer, the resource audience, expiry, and the `mcp:tools` scope. A missing or invalid token gets a 401 with the RFC 9728 `WWW-Authenticate` challenge; a valid token missing the scope gets a 403 `insufficient_scope` challenge.
- **Tenant data:** roles are looked up in D1 on every request, never trusted from the token, and IDs used in KV keys are checked with `isSafeId()` and prefixed `org:<orgId>:user:<userId>:`.
- **CORS and origins:** Better Auth trusts only its configured origin (`BETTER_AUTH_URL`); an untrusted `Origin` gets no `Access-Control-Allow-Origin` permission, and a cookie-authenticated write from an untrusted origin is rejected. `/mcp` is bearer-token only and sets no CORS permission.
- **Secret handling:** `BETTER_AUTH_SECRET` is read only from the environment (`.dev.vars` locally, `wrangler secret put` deployed); `.dev.vars` is git-ignored and only placeholder values live in `.dev.vars.example`. The secret is not logged. `BETTER_AUTH_URL` is a plain `vars` entry in `wrangler.jsonc`.

## Requirements from README steps 1–8

| # | Requirement | Status |
| --- | --- | --- |
| 1 | Step-04 code in place from step 03, Worker named `learn-mcp-step-04`, builds | Done (existing step-04 tree kept; not copied over) |
| 2 | Plan auth before building | Done (implemented and documented here) |
| 3 | D1 database, binding, generated migrations | Done; learner deployed the Worker and remote D1 has the expected tables |
| 4 | Better Auth + D1, MCP OAuth provider, discovery, organization plugin, personal company on first sign-in, explain options, CIMD with DCR fallback, say which client uses which | Done; live choice of registration method by each client is unverified |
| 5 | Protect `/mcp`, 401 with discovery info, user/company from verified token, current role from D1 per request | Done and tested |
| 6 | Per-user notes with `org:<orgId>:user:<userId>:` keys, admin-only `list_company_members`, isolation and role tests | Done and tested |
| 7 | Deploy and sign-in checklist for claude.ai, Claude Desktop and ChatGPT | Deployed by learner; commands and checklist provided; complete live client sign-in still unverified |
| 8 | Security review (token validation, redirect URIs, secrets, CORS), list and fix issues | Done; no DNS pinning limitation documented above |

## Verified

Checked locally in `step-04-auth` on 2027-01-01 (nothing was deployed, committed or pushed by these checks):

- `npm run typecheck` passes (`wrangler types && tsc && tsc -p test/tsconfig.json`).
- `npm test` passes: 11 test files, 120 tests. This includes:
  - `test/real-auth.test.ts`: real guard with test-signed tokens against a real Better Auth instance and migrated D1 (401 challenge, valid token, bad signature, wrong issuer, wrong audience, expired token, missing scope 403); OAuth discovery metadata including `client_id_metadata_document_supported: true` and `none`/`private_key_jwt`; DCR fallback (allowed callbacks, disallowed `redirect_uris` and `post_logout_redirect_uris`, default scopes, extra scopes rejected); CIMD acceptance for Claude and ChatGPT metadata documents (including the per-connector and public-client variants), rejection of disallowed redirect URIs and disallowed `client_id` hosts; client create/update allowlist; metadata-document clients not editable by accounts; CORS/origin rejection; sign-up and sign-in with a valid signed `oauth_query` continuing to consent without an existing session cookie; tampered/expired `oauth_query` rejected with `invalid_signature`.
  - `test/cimd.test.ts`: URL allowlist, transport URL/method/redirect checks, redirect refusal, non-200 passthrough, 5 KiB and 64 KiB limits, timeout, external abort, and redirect URI policy including loopback handling.
  - `test/security-headers.test.ts`: security headers for every app route over HTTP and HTTPS, page CSP, expired-connection-link message on the sign-in and consent pages, and the misconfiguration error.
- `npx wrangler deploy --dry-run --outdir ...` succeeds without deploying.
- The live metadata documents at claude.ai and chatgpt.com listed under Decisions were fetched on 2027-01-01 and returned HTTP 200 with the fields noted.
- **Fixes after the live sign-up failure:** (1) `postLogin.shouldRedirect` read company memberships through `auth.api.listOrganizations({ headers })`; the continuation after sign-up or sign-in has no session cookie on the request yet, so that call returned 401 and replaced the successful auth response. It now reads membership rows from the Better Auth adapter using the session's user ID. (2) The sign-in/consent pages now explain `invalid_signature` as an expired connection link instead of showing a generic failure (a signed `oauth_query` expires after 10 minutes; restarting from the MCP client issues a fresh one).
- **Live checks on the deployed Worker:** the discovery document advertised CIMD and returned the expected fields; a fresh authorization request redirected to `/sign-in` with a signed query; posting it to `/sign-up/email` passed signature verification and reached the account check (`422` for an existing email). The remote D1 has the expected auth/organization tables and 10 existing users/organizations/members. No sign-up test account was created and no live client sign-in was completed.
- **Not verified:** a complete sign-in in claude.ai, Claude Desktop or ChatGPT, and which registration method each client chooses at runtime. Verify these in the sign-in checklist after deploying the fixes.
