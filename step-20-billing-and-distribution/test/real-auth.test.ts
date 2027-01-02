import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";
import migrationSql from "../migrations/0001_better_auth.sql?raw";
import ssoMigrationSql from "../migrations/0003_sso_provider.sql?raw";
import { createApp } from "../src/app";
import { createAuth } from "../src/auth/auth";
import { CHALLENGE_SCOPES, type AuthConfig, SCOPES } from "../src/auth/config";
import { authDirectory } from "../src/auth/directory";
import { createGuard, type Guard } from "../src/auth/guard";
import type { AuthLike } from "../src/auth/types";
import { createHandler } from "../src/handler";

const TIMEOUT = 30_000;

const BASE_URL = "http://localhost";
const RESOURCE = `${BASE_URL}/mcp`;
const ISSUER = `${BASE_URL}/api/auth`;
const CLAUDE_CALLBACK = "https://claude.ai/api/mcp/auth_callback";
const CHATGPT_CALLBACK = "https://chatgpt.com/connector/oauth/test_client-1";
const CHATGPT_STABLE_CALLBACK = "https://chatgpt.com/connector_platform_oauth_redirect";
const CLAUDE_METADATA_URL = "https://claude.ai/oauth/mcp-oauth-client-metadata";
const CHATGPT_METADATA_URL = "https://chatgpt.com/oauth/client.json";
const CHATGPT_JWKS_URL = "https://chatgpt.com/oauth/jwks.json";
// This step grants one scope per capability rather than a single mcp:tools scope.
const ALL_SCOPES = CHALLENGE_SCOPES.join(" ");

const config: AuthConfig = {
  baseURL: BASE_URL,
  secret: "step-20-test-only-secret-not-for-production-0123456789",
  allowLoopbackRedirects: true,
};

const ctx = { waitUntil() {}, passThroughOnException() {}, props: {} } as unknown as ExecutionContext;

let signingKey: CryptoKey;
let wrongSigningKey: CryptoKey;
let guard: Guard;
let app: (request: Request) => Promise<Response>;
let cimdFetch: typeof fetch = async () => {
  throw new Error("Unexpected CIMD fetch in a test that did not install a fixture.");
};

const KID = "test-signing-key";

function base64url(value: string | Uint8Array): string {
  const bytes = typeof value === "string" ? new TextEncoder().encode(value) : value;
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function signToken(
  overrides: Record<string, unknown> = {},
  key: CryptoKey = signingKey,
): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const header = base64url(JSON.stringify({ alg: "ES256", typ: "JWT", kid: KID }));
  const payload = base64url(
    JSON.stringify({
      iss: ISSUER,
      aud: RESOURCE,
      sub: "user_alice",
      org_id: "org_stockroom",
      scope: ALL_SCOPES,
      azp: "test_client",
      iat: now,
      exp: now + 3600,
      ...overrides,
    }),
  );
  const signature = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    key,
    new TextEncoder().encode(`${header}.${payload}`),
  );
  return `${header}.${payload}.${base64url(new Uint8Array(signature))}`;
}

async function callGuard(token?: string) {
  const headers: Record<string, string> = {};
  if (token) headers.authorization = `Bearer ${token}`;
  const request = new Request(RESOURCE, { method: "POST", headers });
  let seen: unknown;
  const response = await guard(request, async (claims) => {
    seen = claims;
    return new Response("reached handler", { status: 200 });
  });
  return { response, text: await response.text(), seen };
}

async function generateSigningKeyPair() {
  return (await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  )) as CryptoKeyPair;
}

function installCimdFetch(documents: Record<string, unknown>): string[] {
  const requested: string[] = [];
  cimdFetch = async (input) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    requested.push(url);
    const document = documents[url];
    if (!document) return new Response("not found", { status: 404 });
    return new Response(JSON.stringify(document), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };
  return requested;
}

let authorizeCounter = 0;
async function authorize(clientId: string, redirectUri: string) {
  authorizeCounter += 1;
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode("step-20-test-pkce-verifier-0123456789abcdef"),
  );
  const params = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: redirectUri,
    scope: ALL_SCOPES,
    state: "test-state",
    code_challenge: base64url(new Uint8Array(digest)),
    code_challenge_method: "S256",
    resource: RESOURCE,
  });
  const response = await app(
    new Request(`${ISSUER}/oauth2/authorize?${params}`, {
      headers: { "cf-connecting-ip": `203.0.113.${authorizeCounter}` },
    }),
  );
  const raw = await response.text();
  return { response, raw, location: response.headers.get("location") };
}

interface ClientRow {
  clientId: string;
  name: string | null;
  redirectUris: string;
  tokenEndpointAuthMethod: string | null;
  jwksUri: string | null;
}

async function findClient(clientId: string): Promise<ClientRow | null> {
  return env.DB.prepare(
    'SELECT "clientId", "name", "redirectUris", "tokenEndpointAuthMethod", "jwksUri" FROM "oauthClient" WHERE "clientId" = ?',
  )
    .bind(clientId)
    .first<ClientRow>();
}

let signUpCounter = 0;
async function signUp(): Promise<string> {
  signUpCounter += 1;
  const response = await app(
    new Request(`${ISSUER}/sign-up/email`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: BASE_URL,
        "cf-connecting-ip": `192.0.2.${signUpCounter}`,
      },
      body: JSON.stringify({
        name: "Client Manager",
        email: `client-manager-${signUpCounter}-${Date.now()}@example.com`,
        password: "a-long-test-password-123",
      }),
    }),
  );
  const raw = await response.text();
  if (response.status !== 200) throw new Error(`sign-up failed: ${response.status} ${raw}`);
  const setCookies = response.headers.getSetCookie();
  const cookie = setCookies
    .map((header) => header.split(";")[0] ?? "")
    .filter(Boolean)
    .join("; ");
  if (!cookie) throw new Error(`sign-up returned no session cookie: ${raw}`);
  return cookie;
}

async function manageClient(
  path: string,
  method: "POST" | "PATCH",
  body: Record<string, unknown>,
  cookie: string,
  ip: string,
) {
  const response = await app(
    new Request(`${ISSUER}${path}`, {
      method,
      headers: {
        "content-type": "application/json",
        origin: BASE_URL,
        cookie,
        "cf-connecting-ip": ip,
      },
      body: JSON.stringify(body),
    }),
  );
  const raw = await response.text();
  let json: Record<string, unknown> | undefined;
  try {
    json = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    json = undefined;
  }
  return { response, raw, json };
}

let ipCounter = 0;
async function register(body: Record<string, unknown>) {
  ipCounter += 1;
  const response = await app(
    new Request(`${ISSUER}/oauth2/register`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "cf-connecting-ip": `198.51.100.${ipCounter}`,
      },
      body: JSON.stringify(body),
    }),
  );
  const raw = await response.text();
  let json: Record<string, unknown> | undefined;
  try {
    json = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    json = undefined;
  }
  return { response, raw, json };
}

beforeAll(async () => {
  await env.DB.exec(migrationSql);
  // D1's exec in the test runtime cannot parse a multi-line statement, so flatten 0003.
  await env.DB.exec(ssoMigrationSql.replace(/--.*$/gm, "").replace(/\s+/g, " "));

  const good = await generateSigningKeyPair();
  signingKey = good.privateKey;
  const exported = (await crypto.subtle.exportKey("jwk", good.publicKey)) as JsonWebKey;
  const publicJwk = {
    kty: exported.kty,
    crv: exported.crv,
    x: exported.x,
    y: exported.y,
    use: "sig",
    alg: "ES256",
  };
  await env.DB.prepare(
    'INSERT INTO "jwks" ("id", "publicKey", "privateKey", "createdAt", "expiresAt", "alg", "crv") VALUES (?, ?, ?, ?, NULL, ?, ?)',
  )
    .bind(KID, JSON.stringify(publicJwk), "unused-by-the-verifier", new Date().toISOString(), "ES256", "P-256")
    .run();

  wrongSigningKey = (await generateSigningKeyPair()).privateKey;

  const auth = createAuth(config, env.DB, { cimdFetch: (input, init) => cimdFetch(input, init) });
  guard = createGuard(auth, config);

  const handler = createHandler();
  const worker = createApp((workerEnv) => {
    const authPerRequest = createAuth(config, workerEnv.DB, {
      cimdFetch: (input, init) => cimdFetch(input, init),
    });
    return {
      guard: createGuard(authPerRequest, config),
      directory: authDirectory(authPerRequest as unknown as AuthLike),
      auth: authPerRequest as unknown as AuthLike,
      authHandler: (request) => authPerRequest.handler(request),
      settingsCache: undefined,
      userState: workerEnv.USER_STATE,
    };
  }, handler);
  app = (request) => worker.fetch(request, env as never, ctx);
});

describe("the real /mcp token guard", () => {
  it("answers a request with no token with a 401 discovery challenge", async () => {
    const { response, text, seen } = await callGuard();
    expect(response.status, text).toBe(401);
    expect(seen).toBeUndefined();
    const challenge = response.headers.get("www-authenticate") ?? "";
    expect(challenge).toContain("Bearer");
    expect(challenge).toContain(`resource_metadata="${BASE_URL}/.well-known/oauth-protected-resource/mcp"`);
    expect(challenge).toContain(SCOPES.SALES_READ);
    expect(response.headers.get("content-type")).toContain("application/json");
  }, TIMEOUT);

  it("lets a validly signed token with the right claims and scope through", async () => {
    const token = await signToken();
    const { response, text, seen } = await callGuard(token);
    expect(response.status, text).toBe(200);
    expect(text).toBe("reached handler");
    expect(seen).toMatchObject({ sub: "user_alice", org_id: "org_stockroom", azp: "test_client" });
  }, TIMEOUT);

  it("rejects a token signed with another key", async () => {
    const token = await signToken({}, wrongSigningKey);
    const { response, seen } = await callGuard(token);
    expect(response.status).toBe(401);
    expect(seen).toBeUndefined();
    expect(response.headers.get("www-authenticate")).toContain('error="invalid_token"');
  }, TIMEOUT);

  it("rejects a token issued by another issuer", async () => {
    const token = await signToken({ iss: "https://another-issuer.example/api/auth" });
    const { response, seen } = await callGuard(token);
    expect(response.status).toBe(401);
    expect(seen).toBeUndefined();
    expect(response.headers.get("www-authenticate")).toContain('error="invalid_token"');
  }, TIMEOUT);

  it("rejects a token issued for another audience", async () => {
    const token = await signToken({ aud: "https://another-service.example/mcp" });
    const { response, seen } = await callGuard(token);
    expect(response.status).toBe(401);
    expect(seen).toBeUndefined();
    expect(response.headers.get("www-authenticate")).toContain('error="invalid_token"');
  }, TIMEOUT);

  it("rejects an expired token", async () => {
    const now = Math.floor(Date.now() / 1000);
    const token = await signToken({ iat: now - 120, exp: now - 60 });
    const { response, seen } = await callGuard(token);
    expect(response.status).toBe(401);
    expect(seen).toBeUndefined();
    expect(response.headers.get("www-authenticate")).toContain('error="invalid_token"');
  }, TIMEOUT);

  it("rejects a valid token that lacks the server's scopes with a 403 challenge", async () => {
    const token = await signToken({ scope: "openid offline_access" });
    const { response, seen } = await callGuard(token);
    expect(response.status).toBe(403);
    expect(seen).toBeUndefined();
    const challenge = response.headers.get("www-authenticate") ?? "";
    expect(challenge).toContain('error="insufficient_scope"');
    expect(challenge).toContain(`scope="${SCOPES.SALES_READ}"`);
  }, TIMEOUT);
});

describe("OAuth discovery metadata through the app", () => {
  it("serves protected resource metadata with the resource, issuer and scopes", async () => {
    for (const path of ["/.well-known/oauth-protected-resource", "/.well-known/oauth-protected-resource/mcp"]) {
      const response = await app(new Request(`${BASE_URL}${path}`));
      expect(response.status, path).toBe(200);
      const metadata = (await response.json()) as Record<string, unknown>;
      expect(metadata.resource, path).toBe(RESOURCE);
      expect(metadata.authorization_servers, path).toEqual([ISSUER]);
      expect(metadata.bearer_methods_supported, path).toContain("header");
      expect(metadata.scopes_supported, path).toContain(SCOPES.SALES_READ);
      expect(metadata.scopes_supported, path).toContain(SCOPES.SALES_WRITE);
      expect(metadata.scopes_supported, path).toContain(SCOPES.ADMIN_MEMBERS);
      expect(metadata.scopes_supported, path).not.toContain("openid");
    }
  }, TIMEOUT);

  it("serves the authorization server metadata at the issuer's well-known path", async () => {
    for (const path of [
      `/.well-known/oauth-authorization-server/api/auth`,
      `/api/auth/.well-known/oauth-authorization-server`,
    ]) {
      const response = await app(new Request(`${BASE_URL}${path}`));
      expect(response.status, path).toBe(200);
      const metadata = (await response.json()) as Record<string, unknown>;
      expect(metadata.issuer, path).toBe(ISSUER);
      expect(metadata.authorization_endpoint, path).toBe(`${ISSUER}/oauth2/authorize`);
      expect(metadata.token_endpoint, path).toBe(`${ISSUER}/oauth2/token`);
      expect(metadata.registration_endpoint, path).toBe(`${ISSUER}/oauth2/register`);
      expect(metadata.client_id_metadata_document_supported, path).toBe(true);
      expect(metadata.token_endpoint_auth_methods_supported, path).toContain("none");
      expect(metadata.token_endpoint_auth_methods_supported, path).toContain("private_key_jwt");
      expect(metadata.jwks_uri, path).toBe(`${ISSUER}/jwks`);
      expect(metadata.scopes_supported, path).toContain(SCOPES.SALES_READ);
    }
  }, TIMEOUT);

  it("serves the OpenID configuration and advertises PKCE S256", async () => {
    const response = await app(new Request(`${BASE_URL}/api/auth/.well-known/openid-configuration`));
    expect(response.status).toBe(200);
    const metadata = (await response.json()) as Record<string, unknown>;
    expect(metadata.issuer).toBe(ISSUER);
    expect(metadata.authorization_endpoint).toBe(`${ISSUER}/oauth2/authorize`);
    expect(metadata.code_challenge_methods_supported).toContain("S256");
    expect(metadata.client_id_metadata_document_supported).toBe(true);
  }, TIMEOUT);
});

describe("dynamic client registration", () => {
  it("accepts Claude's and ChatGPT's callbacks and assigns the server's scopes", async () => {
    for (const callback of [CLAUDE_CALLBACK, CHATGPT_CALLBACK]) {
      const { response, raw, json } = await register({
        client_name: "Allowed test client",
        redirect_uris: [callback],
      });
      expect(response.status, raw).toBe(201);
      expect(typeof json?.client_id).toBe("string");
      expect(json?.redirect_uris).toEqual([callback]);
      expect(String(json?.scope).split(" ").sort()).toEqual([...CHALLENGE_SCOPES].sort());
    }
  }, TIMEOUT);

  it("rejects a registration with a redirect URI that is not a Claude or ChatGPT callback", async () => {
    const { response, raw } = await register({
      client_name: "Wrong callback",
      redirect_uris: ["https://evil.example/callback"],
    });
    expect(response.status, raw).toBe(400);
    expect(raw).toContain("invalid_redirect_uri");
  }, TIMEOUT);

  it("rejects a registration with a post-logout redirect URI outside the allowlist", async () => {
    const { response, raw } = await register({
      client_name: "Wrong logout callback",
      redirect_uris: [CLAUDE_CALLBACK],
      post_logout_redirect_uris: ["https://evil.example/logged-out"],
    });
    expect(response.status, raw).toBe(400);
    expect(raw).toContain("invalid_redirect_uri");
  }, TIMEOUT);

  it("accepts a post-logout redirect URI inside the allowlist", async () => {
    const { response, raw, json } = await register({
      client_name: "Allowed logout callback",
      redirect_uris: [CLAUDE_CALLBACK],
      post_logout_redirect_uris: [CLAUDE_CALLBACK],
    });
    expect(response.status, raw).toBe(201);
    expect(json?.post_logout_redirect_uris).toEqual([CLAUDE_CALLBACK]);
  }, TIMEOUT);

  it("refuses scopes beyond the ones the server grants", async () => {
    const { response, raw } = await register({
      client_name: "Extra scope",
      redirect_uris: [CLAUDE_CALLBACK],
      scope: "openid sales:read admin",
    });
    expect(response.status, raw).toBe(400);
    expect(raw).toContain("invalid_scope");
  }, TIMEOUT);
});

describe("Client ID Metadata Documents (CIMD)", () => {
  it("accepts Claude's published metadata document and stores a public client", async () => {
    const requested = installCimdFetch({
      // Mirrors the live document at https://claude.ai/oauth/mcp-oauth-client-metadata.
      [CLAUDE_METADATA_URL]: {
        client_id: CLAUDE_METADATA_URL,
        client_name: "Claude",
        redirect_uris: [CLAUDE_CALLBACK],
        token_endpoint_auth_method: "none",
        grant_types: [
          "authorization_code",
          "refresh_token",
          "urn:ietf:params:oauth:grant-type:jwt-bearer",
        ],
        response_types: ["code"],
      },
    });

    const { response, raw, location } = await authorize(CLAUDE_METADATA_URL, CLAUDE_CALLBACK);
    expect(response.status, raw).toBe(302);
    expect(location).toContain("/sign-in?");
    expect(requested).toEqual([CLAUDE_METADATA_URL]);

    const row = await findClient(CLAUDE_METADATA_URL);
    expect(row, JSON.stringify(row)).not.toBeNull();
    expect(row?.tokenEndpointAuthMethod).toBe("none");
    expect(JSON.parse(row!.redirectUris)).toEqual([CLAUDE_CALLBACK]);
  }, TIMEOUT);

  it("accepts ChatGPT's confidential metadata document and records its JWKS URL", async () => {
    const requested = installCimdFetch({
      // Mirrors the live document at https://chatgpt.com/oauth/client.json.
      [CHATGPT_METADATA_URL]: {
        client_id: CHATGPT_METADATA_URL,
        client_name: "ChatGPT",
        redirect_uris: [CHATGPT_STABLE_CALLBACK],
        token_endpoint_auth_method: "private_key_jwt",
        token_endpoint_auth_methods_supported: ["none", "private_key_jwt"],
        jwks_uri: CHATGPT_JWKS_URL,
        grant_types: [
          "authorization_code",
          "refresh_token",
          "urn:ietf:params:oauth:grant-type:jwt-bearer",
        ],
        response_types: ["code"],
      },
    });

    const { response, raw, location } = await authorize(CHATGPT_METADATA_URL, CHATGPT_STABLE_CALLBACK);
    expect(response.status, raw).toBe(302);
    expect(location).toContain("/sign-in?");
    // The JWKS is fetched only when a client assertion is verified, not during authorize.
    expect(requested).toEqual([CHATGPT_METADATA_URL]);

    const row = await findClient(CHATGPT_METADATA_URL);
    expect(row, JSON.stringify(row)).not.toBeNull();
    expect(row?.tokenEndpointAuthMethod).toBe("private_key_jwt");
    expect(row?.jwksUri).toBe(CHATGPT_JWKS_URL);
    expect(JSON.parse(row!.redirectUris)).toEqual([CHATGPT_STABLE_CALLBACK]);
  }, TIMEOUT);

  it("accepts a ChatGPT per-connector metadata document and its matching callback", async () => {
    const metadataUrl = "https://chatgpt.com/oauth/connector42/client.json";
    const callback = "https://chatgpt.com/connector/oauth/connector42";
    installCimdFetch({
      // Mirrors a live per-connector document: https://chatgpt.com/oauth/<id>/client.json.
      [metadataUrl]: {
        client_id: metadataUrl,
        client_name: "ChatGPT",
        redirect_uris: [callback],
        token_endpoint_auth_method: "private_key_jwt",
        token_endpoint_auth_methods_supported: ["none", "private_key_jwt"],
        jwks_uri: CHATGPT_JWKS_URL,
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
      },
    });

    const { response, raw, location } = await authorize(metadataUrl, callback);
    expect(response.status, raw).toBe(302);
    expect(location).toContain("/sign-in?");

    const row = await findClient(metadataUrl);
    expect(row, JSON.stringify(row)).not.toBeNull();
    expect(row?.tokenEndpointAuthMethod).toBe("private_key_jwt");
    expect(JSON.parse(row!.redirectUris)).toEqual([callback]);
  }, TIMEOUT);

  it("accepts ChatGPT's public-client metadata document", async () => {
    const metadataUrl = "https://chatgpt.com/oauth/public-client.json";
    installCimdFetch({
      [metadataUrl]: {
        client_id: metadataUrl,
        client_name: "ChatGPT",
        redirect_uris: [CHATGPT_STABLE_CALLBACK],
        token_endpoint_auth_method: "none",
        token_endpoint_auth_methods_supported: ["none"],
        grant_types: [
          "authorization_code",
          "refresh_token",
          "urn:ietf:params:oauth:grant-type:jwt-bearer",
        ],
        response_types: ["code"],
      },
    });

    const { response, raw, location } = await authorize(metadataUrl, CHATGPT_STABLE_CALLBACK);
    expect(response.status, raw).toBe(302);
    expect(location).toContain("/sign-in?");

    const row = await findClient(metadataUrl);
    expect(row, JSON.stringify(row)).not.toBeNull();
    expect(row?.tokenEndpointAuthMethod).toBe("none");
    expect(row?.jwksUri).toBeNull();
  }, TIMEOUT);

  it("rejects a metadata document whose redirect URI is outside the allowlist", async () => {
    const metadataUrl = "https://chatgpt.com/oauth/badredirect/client.json";
    const requested = installCimdFetch({
      [metadataUrl]: {
        client_id: metadataUrl,
        client_name: "Bad redirect client",
        redirect_uris: ["https://evil.example/callback"],
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        token_endpoint_auth_method: "none",
      },
    });

    const { response, raw, location } = await authorize(metadataUrl, CHATGPT_STABLE_CALLBACK);
    expect(requested).toEqual([metadataUrl]);
    const failed = response.status >= 400 || (location ?? "").includes("error");
    expect(failed, `${response.status} ${location} ${raw}`).toBe(true);
    expect(location ?? "").not.toContain("/sign-in");
    expect(await findClient(metadataUrl)).toBeNull();
  }, TIMEOUT);

  it("rejects a client_id outside the allowlist without fetching it", async () => {
    const metadataUrl = "https://evil.example/client.json";
    const requested = installCimdFetch({});

    const { response, raw, location } = await authorize(metadataUrl, CHATGPT_STABLE_CALLBACK);
    expect(requested).toEqual([]);
    const failed = response.status >= 400 || (location ?? "").includes("error");
    expect(failed, `${response.status} ${location} ${raw}`).toBe(true);
    expect(location ?? "").not.toContain("/sign-in");
    expect(await findClient(metadataUrl)).toBeNull();
  }, TIMEOUT);
});

describe("the sign-in page flow", () => {
  const metadataUrl = "https://chatgpt.com/oauth/pageflow/client.json";
  const callback = "https://chatgpt.com/connector/oauth/pageflow";

  function installPageClient() {
    installCimdFetch({
      [metadataUrl]: {
        client_id: metadataUrl,
        client_name: "ChatGPT",
        redirect_uris: [callback],
        token_endpoint_auth_method: "none",
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
      },
    });
  }

  async function signedQuery(): Promise<string> {
    installPageClient();
    const { location } = await authorize(metadataUrl, callback);
    expect(location).toContain("/sign-in?");
    const signInUrl = new URL(location!, BASE_URL);
    const oauthQuery = signInUrl.search.slice(1);
    expect(oauthQuery).toContain("sig=");
    return oauthQuery;
  }

  async function postAuth(path: string, body: Record<string, unknown>, ip: string) {
    const response = await app(
      new Request(`${ISSUER}${path}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: BASE_URL,
          "cf-connecting-ip": ip,
        },
        body: JSON.stringify(body),
      }),
    );
    const raw = await response.text();
    return { response, raw };
  }

  it("creates an account and continues the connection from a signed oauth_query", async () => {
    const oauthQuery = await signedQuery();
    const email = `signup-flow-${Date.now()}@example.com`;
    const { response, raw } = await postAuth(
      "/sign-up/email",
      {
        name: "Signup Flow",
        email,
        password: "a-long-test-password-123",
        oauth_query: oauthQuery,
      },
      "192.0.2.200",
    );
    expect(response.status, raw).toBe(200);
    const body = JSON.parse(raw) as { redirect?: boolean; url?: string };
    expect(body.redirect).toBe(true);
    expect(body.url).toContain("/consent?");
  }, TIMEOUT);

  it("signs in and continues the connection without an existing session cookie", async () => {
    const email = `signin-flow-${Date.now()}@example.com`;
    const password = "a-long-test-password-123";
    const created = await postAuth(
      "/sign-up/email",
      { name: "Signin Flow", email, password },
      "192.0.2.201",
    );
    expect(created.response.status, created.raw).toBe(200);

    const oauthQuery = await signedQuery();
    const { response, raw } = await postAuth(
      "/sign-in/email",
      { email, password, oauth_query: oauthQuery },
      "192.0.2.202",
    );
    expect(response.status, raw).toBe(200);
    const body = JSON.parse(raw) as { redirect?: boolean; url?: string };
    expect(body.redirect).toBe(true);
    expect(body.url).toContain("/consent?");
  }, TIMEOUT);

  it("refuses a tampered or expired oauth_query with invalid_signature", async () => {
    const oauthQuery = await signedQuery();
    const tampered = new URLSearchParams(oauthQuery);
    tampered.set("state", "tampered-state");
    const { response, raw } = await postAuth(
      "/sign-up/email",
      {
        name: "Tampered Flow",
        email: `tampered-flow-${Date.now()}@example.com`,
        password: "a-long-test-password-123",
        oauth_query: tampered.toString(),
      },
      "192.0.2.203",
    );
    expect(response.status, raw).toBe(400);
    expect(JSON.parse(raw)).toMatchObject({ error: "invalid_signature" });
  }, TIMEOUT);
});

describe("OAuth client management endpoints", () => {
  it("applies the redirect allowlist to create and update, not only registration", async () => {
    const cookie = await signUp();

    const badCreate = await manageClient(
      "/oauth2/create-client",
      "POST",
      { client_name: "Bad client", redirect_uris: ["https://evil.example/callback"] },
      cookie,
      "192.0.2.101",
    );
    expect(badCreate.response.status, badCreate.raw).toBe(400);
    expect(badCreate.raw).toContain("invalid_redirect_uri");

    const goodCreate = await manageClient(
      "/oauth2/create-client",
      "POST",
      { client_name: "Good client", redirect_uris: [CLAUDE_CALLBACK] },
      cookie,
      "192.0.2.102",
    );
    expect(goodCreate.response.status, goodCreate.raw).toBe(201);
    const clientId = String(goodCreate.json?.client_id ?? "");
    expect(clientId.length).toBeGreaterThan(0);

    const badUpdate = await manageClient(
      "/oauth2/update-client",
      "POST",
      {
        client_id: clientId,
        update: { redirect_uris: ["https://evil.example/callback"] },
      },
      cookie,
      "192.0.2.103",
    );
    expect(badUpdate.response.status, badUpdate.raw).toBe(400);
    expect(badUpdate.raw).toContain("invalid_redirect_uri");

    const badPostLogout = await manageClient(
      "/oauth2/update-client",
      "POST",
      {
        client_id: clientId,
        update: { post_logout_redirect_uris: ["https://evil.example/logged-out"] },
      },
      cookie,
      "192.0.2.104",
    );
    expect(badPostLogout.response.status, badPostLogout.raw).toBe(400);
    expect(badPostLogout.raw).toContain("invalid_redirect_uri");

    const goodUpdate = await manageClient(
      "/oauth2/update-client",
      "POST",
      {
        client_id: clientId,
        update: { redirect_uris: [CHATGPT_STABLE_CALLBACK] },
      },
      cookie,
      "192.0.2.105",
    );
    expect(goodUpdate.response.status, goodUpdate.raw).toBe(200);
    expect(goodUpdate.json?.redirect_uris).toEqual([CHATGPT_STABLE_CALLBACK]);
  }, TIMEOUT);

  it("does not let an account update a client created from a metadata document", async () => {
    const metadataUrl = "https://chatgpt.com/oauth/unowned/client.json";
    installCimdFetch({
      [metadataUrl]: {
        client_id: metadataUrl,
        client_name: "ChatGPT",
        client_uri: "https://chatgpt.com/",
        redirect_uris: [CHATGPT_STABLE_CALLBACK],
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        token_endpoint_auth_method: "none",
      },
    });
    const auth = await authorize(metadataUrl, CHATGPT_STABLE_CALLBACK);
    expect(auth.location ?? "").toContain("/sign-in?");
    expect(await findClient(metadataUrl)).not.toBeNull();

    const cookie = await signUp();
    const attempt = await manageClient(
      "/oauth2/update-client",
      "POST",
      { client_id: metadataUrl, update: { redirect_uris: [CLAUDE_CALLBACK] } },
      cookie,
      "192.0.2.160",
    );
    expect(attempt.response.status, attempt.raw).toBe(401);
  }, TIMEOUT);
});

describe("CORS and origin handling", () => {
  it("does not send CORS permission to an untrusted origin", async () => {
    const response = await app(
      new Request(`${ISSUER}/get-session`, { headers: { origin: "https://evil.example" } }),
    );
    expect(response.headers.get("access-control-allow-origin")).toBeNull();
    expect(response.headers.get("access-control-allow-credentials")).toBeNull();
  }, TIMEOUT);

  it("rejects a cookie-authenticated write from an untrusted origin", async () => {
    const cookie = await signUp();
    const response = await app(
      new Request(`${ISSUER}/organization/set-active`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "https://evil.example",
          cookie,
          "cf-connecting-ip": "192.0.2.170",
        },
        body: JSON.stringify({ organizationId: "org_whatever" }),
      }),
    );
    expect(response.status).toBe(403);
  }, TIMEOUT);
});
