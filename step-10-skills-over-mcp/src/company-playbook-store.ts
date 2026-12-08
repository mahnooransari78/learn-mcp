import { forTenant, type TenantContext } from "./db/tenant";
import { DEFAULT_COMPANY_PLAYBOOK, type CompanyPlaybook } from "./company-playbook";

// The per-company playbook lives in Neon under the same row-level security as the rest of
// the business data. Every read and write goes through forTenant(), so the company is set
// for one transaction and never comes from tool input.

export async function readCompanyPlaybook(ctx: TenantContext): Promise<CompanyPlaybook> {
  return forTenant(ctx, async (client) => {
    const { rows } = await client.query(
      `SELECT content, version
       FROM public.company_playbook
       WHERE org_id = $1
       LIMIT 1`,
      [ctx.orgId],
    );
    const row = rows[0] as { content?: string; version?: number } | undefined;
    if (!row) return { ...DEFAULT_COMPANY_PLAYBOOK };
    return {
      content: typeof row.content === "string" ? row.content : "",
      version: Number.isInteger(row.version) ? Number(row.version) : 1,
    };
  });
}

// Replaces the whole playbook. The first save writes version 2 (the default is 0, so the
// text and the version both change); later saves add one. Bumping the version changes the
// skill's digest, which is what makes a client ask the user to approve it again.
export async function writeCompanyPlaybook(
  ctx: TenantContext,
  content: string,
): Promise<CompanyPlaybook> {
  return forTenant(ctx, async (client) => {
    const { rows } = await client.query(
      `INSERT INTO public.company_playbook (org_id, content, version, updated_at)
       VALUES ($1, $2, 2, NOW())
       ON CONFLICT (org_id) DO UPDATE
         SET content = EXCLUDED.content,
             version = public.company_playbook.version + 1,
             updated_at = NOW()
       RETURNING content, version`,
      [ctx.orgId, content],
    );
    const row = rows[0] as { content: string; version: number };
    return { content: row.content, version: Number(row.version) };
  });
}
