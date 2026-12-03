# Step 04 notes

**Live `/mcp` URL:** https://learn-mcp-step-04.learn-mcp-step01.workers.dev/mcp

## What this step adds

Better Auth (OAuth) in front of the notes server, with Cloudflare D1 as Better Auth's database, so Claude and ChatGPT can sign a person in when they add the connector. Notes are now per user, inside a company.

| Piece | Where |
| --- | --- |
| Better Auth with `mcp()` (the OAuth provider), `jwt`, `organization` | `src/auth/auth.ts` |
| Token check on `/mcp` (signature, issuer, audience, expiry, scope) | `src/auth/guard.ts` |
| Who is calling: user and company from the token, role from D1 on every request | `src/tenant.ts`, `src/app.ts` |
| Identity reaches `createServer()` through an AsyncLocalStorage | `src/context.ts` |
| Per-user notes: `org:<orgId>:user:<userId>:note:<id>` | `src/notes/store.ts` |
| Admin-only `list_company_members` | `src/tools/list-company-members.ts` |
| Sign-in, choose-company and consent pages | `src/pages.ts` |

## Decisions

1. **Client registration: hardened Dynamic Client Registration (DCR), not Client ID Metadata Documents (CIMD).** Better Auth supports CIMD, but its docs say a Workers app must supply its own metadata-fetch transport that resolves DNS once and pins the connection, and Workers' plain `fetch` cannot do that. AGENTS.md prefers CIMD, so this is a **deliberate deviation**: DCR works in both clients today. Hardening: only Claude's and ChatGPT's callback URLs are accepted (`src/auth/redirects.ts`), clients get only the scopes they need, and registration is rate limited in D1. **Revisit:** add CIMD limited to claude.ai and chatgpt.com once a safe transport is settled.
2. **Sign-in:** email and password, no email verification (no mail provider needed). Every account gets its own personal company on first sign-in.
3. **Roles:** `member` and `admin` only. Better Auth's `owner` counts as `admin`; an unknown role gets no access.
4. **Scopes:** one scope, `mcp:tools`. Roles are checked in D1, not as scopes.
5. **List-changed notifications:** kept as in step 3. They are broadcast to every open listen stream in the isolate, so a save in one company can wake another company's listener. No note content is ever sent, only "the list changed". Step 7 revisits this.
6. **Better Auth** is pinned to the latest stable 1.7.x.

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

Deploy: `npx wrangler secret put BETTER_AUTH_SECRET`, `npx wrangler secret put BETTER_AUTH_URL` (your Worker's origin, no path), `npm run db:migrate:remote`, `npm run deploy`.

## Security hardening (completed)

A comprehensive security review was performed and the following hardening measures were implemented:

### Token and Session Expiration
- **Access tokens:** 1 hour lifetime (requires refresh after expiry)
- **Refresh tokens:** 7 days lifetime (matches session duration)
- **Sessions:** 7 days with automatic extension on activity (updated every 24 hours)
- **Secure cookies:** Automatically enforced when served over HTTPS

### Security Headers
All responses now include:
- `X-Frame-Options: DENY` - prevents clickjacking attacks
- `X-Content-Type-Options: nosniff` - prevents MIME sniffing
- `Referrer-Policy: no-referrer` - prevents referrer leakage
- `X-Permitted-Cross-Domain-Policies: none` - disables legacy Adobe policies
- `Strict-Transport-Security` - enforces HTTPS (only on production, not localhost)
- OAuth pages already had CSP with nonces, now all routes are protected

### Enhanced Rate Limiting
Added rate limits to prevent DoS:
- `/oauth2/authorize`: 100 requests/hour (authorization requests)
- `/oauth2/token`: 50 requests/hour (token exchange)
- Existing limits maintained: registration (10/hour), sign-up (10/hour), sign-in (10/hour per minute)

### Already Secure
Confirmed the following were already properly implemented:
- ✅ Token validation: signature (JWKS), issuer, audience, expiry, scopes
- ✅ ID injection prevention: `isSafeId()` blocks ":" in user/org IDs used in KV keys
- ✅ Redirect URI allowlist: only Claude and ChatGPT callbacks accepted
- ✅ Secret handling: environment variables, .gitignore, no hardcoded secrets
- ✅ CORS: correctly absent on /mcp (server-to-server), present where needed
- ✅ Role authorization: fetched fresh from D1 on every request, never trusted from token

## Verified

All functionality confirmed working:
- ✅ TypeScript compilation passes
- ✅ All 68 tests pass (including tenant isolation, auth gate, role checks)
- ✅ OAuth discovery metadata resolves correctly
- ✅ Deployed endpoint responds with proper 401 + WWW-Authenticate header
