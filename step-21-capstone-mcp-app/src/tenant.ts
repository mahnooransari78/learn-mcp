// Who is calling, and which company they are calling for. Everything a tool, resource or
// prompt needs to know about the caller comes from here, never from tool input.
//
// The company (orgId) and user come ONLY from the verified access token: the user picked the
// company when they connected the connector, and the token speaks for one company for its
// whole life. The role is NOT taken from the token. It is looked up in the database on every
// request, so removing a member or changing their role takes effect on the next call.

export type Role = "staff" | "manager";

export interface Identity {
  readonly userId: string;
  readonly orgId: string;
  readonly role: Role;
}

export interface CompanyMember {
  userId: string;
  name: string;
  email: string;
  role: Role;
}

// Where membership and roles live. The deployed Worker backs this with Better Auth's
// database (src/auth/directory.ts); the tests back it with a small in-memory fake.
export interface Directory {
  // The user's role in that company, or null when they are not a member (any more).
  roleOf(orgId: string, userId: string): Promise<Role | null>;
  listMembers(orgId: string): Promise<CompanyMember[]>;
}

// Better Auth ids are short letters, digits, "-" and "_". Checking the shape matters because
// these ids are placed into tenant-scoped names and log fields: an id containing ":" could
// otherwise reach into another company's or user's names.
const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

export function isSafeId(value: unknown): value is string {
  return typeof value === "string" && ID_PATTERN.test(value);
}

// Better Auth stores a role as text, and may store several separated by commas. This app has
// two roles: staff and manager. Better Auth's default "owner" and "admin" map to manager and
// "member" maps to staff; the app's own names are accepted as well. Anything unrecognised
// gets no access at all (fail closed) rather than being treated as staff.
export function parseRole(raw: string): Role | null {
  const roles = raw.split(",").map((part) => part.trim().toLowerCase());
  if (roles.includes("manager") || roles.includes("admin") || roles.includes("owner")) {
    return "manager";
  }
  if (roles.includes("staff") || roles.includes("member")) {
    return "staff";
  }
  return null;
}

export interface VerifiedClaims {
  sub?: unknown;
  org_id?: unknown;
}

export type IdentityResult =
  | { ok: true; identity: Identity }
  | { ok: false; status: 401 | 403; message: string };

export async function resolveIdentity(claims: VerifiedClaims, directory: Directory): Promise<IdentityResult> {
  if (!isSafeId(claims.sub)) {
    return { ok: false, status: 401, message: "The access token does not identify a user. Reconnect the connector." };
  }
  if (!isSafeId(claims.org_id)) {
    return {
      ok: false,
      status: 403,
      message: "The access token is not tied to a company. Remove the connector and add it again, then choose a company.",
    };
  }

  // Looked up on every request. Never cached, never read from the token.
  const role = await directory.roleOf(claims.org_id, claims.sub);
  if (!role) {
    return {
      ok: false,
      status: 403,
      message:
        "You are not a member of the company this connection was made for. " +
        "Remove the connector and add it again, then choose a company you belong to.",
    };
  }
  return { ok: true, identity: { userId: claims.sub, orgId: claims.org_id, role } };
}

// Names. Every key/name starts with the company so two companies never share an entry.
// The helpers live here so no other file builds a key by hand.
export function companyPrefix(identity: Pick<Identity, "orgId">): string {
  return `org:${identity.orgId}:`;
}

export function userPrefix(identity: Pick<Identity, "orgId" | "userId">): string {
  return `${companyPrefix(identity)}user:${identity.userId}:`;
}

export function tenantKey(ctx: Pick<Identity, "orgId">, ...parts: string[]): string {
  const safeParts = parts.map((part) => {
    if (!/^[A-Za-z0-9._-]{1,128}$/.test(part)) {
      throw new Error(`tenantKey() part is not safe to use in a key: ${part}`);
    }
    return part;
  });
  return `${companyPrefix(ctx)}${safeParts.join(":")}`;
}

export function tenantObjectName(ctx: Pick<Identity, "orgId" | "userId">, scope: "user" | "org" = "user"): string {
  // The name is a security boundary. Validate the same way we validate keys, so an id that
  // somehow contains ":" cannot address another company's or user's object.
  if (!isSafeId(ctx.orgId)) {
    throw new Error("tenantObjectName() needs a safe orgId from the verified identity.");
  }
  if (scope === "org") return `org:${ctx.orgId}`;
  if (!isSafeId(ctx.userId)) {
    throw new Error("tenantObjectName() needs a safe userId from the verified identity.");
  }
  return `org:${ctx.orgId}:user:${ctx.userId}`;
}

// Carried with every background message / Workflow run / event. Handlers re-check membership
// and role before any consequential action; this is just the envelope.
export interface TenantEnvelope {
  orgId: string;
  userId: string;
  requestId: string;
}

export function tenantEnvelope(ctx: Pick<Identity, "orgId" | "userId">, requestId: string): TenantEnvelope {
  if (!isSafeId(ctx.orgId) || !isSafeId(ctx.userId)) {
    throw new Error("tenantEnvelope() needs safe orgId and userId from the verified identity.");
  }
  if (!/^[A-Za-z0-9_-]{8,128}$/.test(requestId)) {
    throw new Error("tenantEnvelope() needs a safe requestId.");
  }
  return { orgId: ctx.orgId, userId: ctx.userId, requestId };
}
