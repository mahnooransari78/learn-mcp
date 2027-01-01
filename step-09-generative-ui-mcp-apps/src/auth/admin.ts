import type { AuthLike } from "./types";
import type { Role } from "../tenant";

// Admin operations for company membership, backed by Better Auth's D1 tables via the adapter.
// Callers MUST have already verified the caller is an admin of orgId (token-derived).
// These functions never accept an orgId from tool input; orgId comes from the verified identity.

export interface InviteResult {
  invitationId: string;
  email: string;
  role: Role;
  status: string;
}

export async function inviteMember(
  auth: AuthLike,
  orgId: string,
  inviterUserId: string,
  email: string,
  role: Role,
): Promise<InviteResult> {
  const { adapter } = await auth.$context;
  const normalizedEmail = email.trim().toLowerCase();

  // Don't invite someone who is already a member.
  const existingUser = await adapter.findOne<{ id: string }>({
    model: "user",
    where: [{ field: "email", value: normalizedEmail }],
  });
  if (existingUser?.id) {
    const existingMember = await adapter.findOne<{ id: string }>({
      model: "member",
      where: [
        { field: "organizationId", value: orgId },
        { field: "userId", value: existingUser.id },
      ],
    });
    if (existingMember) {
      throw new Error("ALREADY_MEMBER");
    }
  }

  // Reuse a pending invitation for the same email+org if present.
  const pending = await adapter.findMany<{ id: string; status: string }>({
    model: "invitation",
    where: [
      { field: "organizationId", value: orgId },
      { field: "email", value: normalizedEmail },
    ],
    limit: 10,
  });
  const existingPending = pending.find((p) => p.status === "pending");
  if (existingPending) {
    await adapter.update<{ id: string }>({
      model: "invitation",
      where: [{ field: "id", value: existingPending.id }],
      update: {
        role,
        status: "pending",
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
        inviterId: inviterUserId,
      },
    });
    return { invitationId: existingPending.id, email: normalizedEmail, role, status: "pending" };
  }

  const invitationId = crypto.randomUUID().replace(/-/g, "");
  const now = new Date().toISOString();
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
  await adapter.create({
    model: "invitation",
    data: {
      id: invitationId,
      organizationId: orgId,
      email: normalizedEmail,
      role,
      status: "pending",
      expiresAt,
      createdAt: now,
      inviterId: inviterUserId,
    },
  });
  return { invitationId, email: normalizedEmail, role, status: "pending" };
}

export interface RemoveResult {
  removedUserId: string;
  email: string;
}

export async function removeMember(
  auth: AuthLike,
  orgId: string,
  memberEmail: string,
  actingUserId: string,
): Promise<RemoveResult> {
  const { adapter } = await auth.$context;
  const normalizedEmail = memberEmail.trim().toLowerCase();
  const user = await adapter.findOne<{ id: string; email: string }>({
    model: "user",
    where: [{ field: "email", value: normalizedEmail }],
  });
  if (!user) {
    throw new Error("MEMBER_NOT_FOUND");
  }
  if (user.id === actingUserId) {
    throw new Error("CANNOT_REMOVE_SELF");
  }
  const member = await adapter.findOne<{ id: string; role: string; userId: string }>({
    model: "member",
    where: [
      { field: "organizationId", value: orgId },
      { field: "userId", value: user.id },
    ],
  });
  if (!member) {
    throw new Error("MEMBER_NOT_FOUND");
  }

  // Prevent removing the last admin/owner.
  const members = await adapter.findMany<{ id: string; role: string }>({
    model: "member",
    where: [{ field: "organizationId", value: orgId }],
    limit: 200,
  });
  const isAdmin = member.role.split(",").map((p) => p.trim().toLowerCase()).some((r) => r === "admin" || r === "owner");
  if (isAdmin) {
    const adminCount = members.filter((m) => m.role.split(",").map((p) => p.trim().toLowerCase()).some((r) => r === "admin" || r === "owner")).length;
    if (adminCount <= 1) {
      throw new Error("LAST_ADMIN");
    }
  }

  await adapter.deleteMany({
    model: "member",
    where: [
      { field: "organizationId", value: orgId },
      { field: "userId", value: user.id },
    ],
  });
  return { removedUserId: user.id, email: normalizedEmail };
}

// Link a company's OIDC identity provider to its organization (admin-only, server-side).
// This registers a Better Auth SSO provider row scoped to the given orgId. The actual
// sign-in happens via Better Auth's /sign-in/sso flow (browser), not via an MCP tool.
export interface LinkOidcProviderInput {
  orgId: string;
  providerId: string;
  issuer: string;
  domain: string;
  clientId: string;
  clientSecret: string;
  discoveryEndpoint?: string;
}

export async function linkCompanyOidcProvider(auth: AuthLike, input: LinkOidcProviderInput): Promise<{ providerId: string; orgId: string }> {
  // Better Auth SSO exposes registerSSOProvider on the server API; we call it through the
  // auth object. Types are kept loose here because the SSO plugin augments the API surface.
  const api = (auth as unknown as { api: Record<string, unknown> }).api;
  const register = api["registerSSOProvider"] as
    | ((args: { body: Record<string, unknown> }) => Promise<{ providerId?: string } | null>)
    | undefined;
  if (typeof register !== "function") {
    throw new Error("SSO_PROVIDER_API_UNAVAILABLE");
  }
  const result = await register({
    body: {
      providerId: input.providerId,
      issuer: input.issuer,
      domain: input.domain,
      organizationId: input.orgId,
      oidcConfig: {
        clientId: input.clientId,
        clientSecret: input.clientSecret,
        discoveryEndpoint: input.discoveryEndpoint ?? `${input.issuer.replace(/\/$/, "")}/.well-known/openid-configuration`,
        scopes: ["openid", "email", "profile"],
        pkce: true,
        mapping: { email: "email", name: "name", image: "picture", emailVerified: "email_verified" },
      },
    },
  });
  return { providerId: result?.providerId ?? input.providerId, orgId: input.orgId };
}
