import { type CompanyMember, type Directory, type Role, type TenantTier, parseRole } from "../src/tenant";

// An in-memory stand-in for the company directory, so the tests can add, remove and demote
// members between two calls. The code under test reads it on EVERY request, exactly as it
// reads D1 in the deployed Worker, which is what the "takes effect on the next call" tests
// rely on. (The deployed Directory is src/auth/directory.ts, over Better Auth's tables.)
export class FakeDirectory implements Directory {
  private readonly members = new Map<string, { role: string; name: string; email: string }>();
  private readonly tiers = new Map<string, TenantTier>();

  private key(orgId: string, userId: string): string {
    return `${orgId}|${userId}`;
  }

  add(orgId: string, userId: string, role: string, name = userId, email = `${userId}@example.com`): void {
    this.members.set(this.key(orgId, userId), { role, name, email });
  }

  remove(orgId: string, userId: string): void {
    this.members.delete(this.key(orgId, userId));
  }

  setTier(orgId: string, tier: TenantTier): void {
    this.tiers.set(orgId, tier);
  }

  async roleOf(orgId: string, userId: string): Promise<Role | null> {
    const member = this.members.get(this.key(orgId, userId));
    return member ? parseRole(member.role) : null;
  }

  async listMembers(orgId: string): Promise<CompanyMember[]> {
    const found: CompanyMember[] = [];
    for (const [key, member] of this.members) {
      const [org, userId] = key.split("|");
      const role = parseRole(member.role);
      if (org === orgId && role && userId) found.push({ userId, name: member.name, email: member.email, role });
    }
    return found;
  }

  async tierOf(orgId: string): Promise<TenantTier> {
    return this.tiers.get(orgId) ?? "shared";
  }
}
