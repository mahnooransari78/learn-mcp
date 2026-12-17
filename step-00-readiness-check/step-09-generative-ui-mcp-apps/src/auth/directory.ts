import { type CompanyMember, type Directory, parseRole } from "../tenant";
import type { AuthLike } from "./types";

// Membership and roles, read from Better Auth's own tables through its database adapter
// (so column names always match the schema Better Auth generated). Nothing is cached:
// every call goes to D1, which is what makes a removal or demotion take effect immediately.
export function authDirectory(auth: AuthLike): Directory {
  return {
    async roleOf(orgId, userId) {
      const { adapter } = await auth.$context;
      const member = await adapter.findOne<{ role: string }>({
        model: "member",
        where: [
          { field: "organizationId", value: orgId },
          { field: "userId", value: userId },
        ],
      });
      return member ? parseRole(member.role) : null;
    },

    async listMembers(orgId) {
      const { adapter } = await auth.$context;
      const rows = await adapter.findMany<{ userId: string; role: string }>({
        model: "member",
        where: [{ field: "organizationId", value: orgId }],
        limit: 200,
      });
      if (rows.length === 0) return [];

      const users = await adapter.findMany<{ id: string; name: string; email: string }>({
        model: "user",
        where: [{ field: "id", value: rows.map((row) => row.userId), operator: "in" }],
      });
      const byId = new Map(users.map((user) => [user.id, user]));

      const members: CompanyMember[] = [];
      for (const row of rows) {
        const role = parseRole(row.role);
        const user = byId.get(row.userId);
        if (!role || !user) continue; // an unrecognised role or a missing user is left out
        members.push({ userId: user.id, name: user.name, email: user.email, role });
      }
      return members;
    },
  };
}
