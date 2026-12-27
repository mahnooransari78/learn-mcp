import { forTenant, type TenantContext } from "./db/tenant";
import { companySettingsSchema, DEFAULT_COMPANY_SETTINGS, type CompanySettings } from "./company-settings";

// Per-company settings live in Neon (RLS, tenant-scoped) and are cached in KV.
// Cache key is built by the caller via tenantKey(ctx,"settings") so it is always org-scoped.

export async function readCompanySettings(ctx: TenantContext): Promise<CompanySettings> {
  return forTenant(ctx, async (client) => {
    const { rows } = await client.query(
      `SELECT currency, fiscal_year_start_month, sales_threshold
       FROM public.company_settings
       WHERE org_id = $1
       LIMIT 1`,
      [ctx.orgId],
    );
    const row = rows[0] as { currency?: string; fiscal_year_start_month?: number; sales_threshold?: string | number } | undefined;
    if (!row) return { ...DEFAULT_COMPANY_SETTINGS };
    const parsed = companySettingsSchema.safeParse({
      currency: row.currency,
      fiscal_year_start_month: Number(row.fiscal_year_start_month),
      sales_threshold: Number(row.sales_threshold),
    });
    return parsed.success ? parsed.data : { ...DEFAULT_COMPANY_SETTINGS };
  });
}

export async function writeCompanySettings(ctx: TenantContext, settings: CompanySettings): Promise<CompanySettings> {
  return forTenant(ctx, async (client) => {
    const { rows } = await client.query(
      `INSERT INTO public.company_settings (org_id, currency, fiscal_year_start_month, sales_threshold, updated_at)
       VALUES ($1, $2, $3, $4, NOW())
       ON CONFLICT (org_id) DO UPDATE
         SET currency = EXCLUDED.currency,
             fiscal_year_start_month = EXCLUDED.fiscal_year_start_month,
             sales_threshold = EXCLUDED.sales_threshold,
             updated_at = NOW()
       RETURNING currency, fiscal_year_start_month, sales_threshold`,
      [ctx.orgId, settings.currency, settings.fiscal_year_start_month, settings.sales_threshold],
    );
    const row = rows[0] as { currency: string; fiscal_year_start_month: number; sales_threshold: string | number };
    return companySettingsSchema.parse({
      currency: row.currency,
      fiscal_year_start_month: Number(row.fiscal_year_start_month),
      sales_threshold: Number(row.sales_threshold),
    });
  });
}
