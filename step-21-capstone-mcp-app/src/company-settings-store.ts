import { forTenant, type TenantContext } from "./db/tenant";
import { companySettingsSchema, DEFAULT_COMPANY_SETTINGS, type CompanySettings } from "./company-settings";

// Per-company settings live in Neon under row-level security. Every read and write goes
// through forTenant(), so the company setting is scoped to one transaction and companies
// never see each other's settings. There is no cache: settings are small and change rarely,
// but a stale value would still be wrong.

export async function readCompanySettings(ctx: TenantContext): Promise<CompanySettings> {
  return forTenant(ctx, async (client) => {
    const { rows } = await client.query(
      `SELECT currency, default_lead_time_days, low_stock_email
       FROM public.company_settings
       WHERE org_id = $1
       LIMIT 1`,
      [ctx.orgId],
    );
    const row = rows[0] as
      | { currency?: string; default_lead_time_days?: string | number; low_stock_email?: string | null }
      | undefined;
    if (!row) return { ...DEFAULT_COMPANY_SETTINGS };
    const parsed = companySettingsSchema.safeParse({
      currency: row.currency,
      default_lead_time_days: Number(row.default_lead_time_days),
      low_stock_email: row.low_stock_email ?? null,
    });
    return parsed.success ? parsed.data : { ...DEFAULT_COMPANY_SETTINGS };
  });
}

export async function writeCompanySettings(
  ctx: TenantContext,
  settings: CompanySettings,
): Promise<CompanySettings> {
  return forTenant(ctx, async (client) => {
    const { rows } = await client.query(
      `INSERT INTO public.company_settings
         (org_id, currency, default_lead_time_days, low_stock_email, updated_at)
       VALUES ($1, $2, $3, $4, NOW())
       ON CONFLICT (org_id) DO UPDATE
         SET currency = EXCLUDED.currency,
             default_lead_time_days = EXCLUDED.default_lead_time_days,
             low_stock_email = EXCLUDED.low_stock_email,
             updated_at = NOW()
       RETURNING currency, default_lead_time_days, low_stock_email`,
      [ctx.orgId, settings.currency, settings.default_lead_time_days, settings.low_stock_email],
    );
    const row = rows[0] as {
      currency: string;
      default_lead_time_days: number | string;
      low_stock_email: string | null;
    };
    return companySettingsSchema.parse({
      currency: row.currency,
      default_lead_time_days: Number(row.default_lead_time_days),
      low_stock_email: row.low_stock_email,
    });
  });
}
