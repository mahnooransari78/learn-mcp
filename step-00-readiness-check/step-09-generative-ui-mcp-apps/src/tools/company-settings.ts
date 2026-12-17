import type { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import { companySettingsSchema, DEFAULT_COMPANY_SETTINGS, type CompanySettings } from "../company-settings";
import { readCompanySettings, writeCompanySettings } from "../company-settings-store";
import { tenantKey, type Identity } from "../tenant";
import type { TenantContext } from "../db/tenant";
import { logDatabaseFailure, toolError } from "./errors";

const OutputSchema = companySettingsSchema.extend({
  source: z.enum(["cache", "database", "default"]).optional(),
});

function settingsKey(identity: Identity): string {
  return tenantKey(identity, "settings");
}

async function getSettings(ctx: TenantContext, identity: Identity, kv: KVNamespace | undefined): Promise<{ settings: CompanySettings; source: "cache" | "database" | "default" }> {
  const key = settingsKey(identity);
  if (kv) {
    const cached = await kv.get(key, "json").catch(() => null);
    const parsed = companySettingsSchema.safeParse(cached);
    if (parsed.success) return { settings: parsed.data, source: "cache" };
  }
  const settings = await readCompanySettings(ctx);
  const source = settings.currency === DEFAULT_COMPANY_SETTINGS.currency && settings.fiscal_year_start_month === DEFAULT_COMPANY_SETTINGS.fiscal_year_start_month && settings.sales_threshold === DEFAULT_COMPANY_SETTINGS.sales_threshold ? "default" : "database";
  // best-effort cache fill
  if (kv) await kv.put(key, JSON.stringify(settings), { expirationTtl: 300 }).catch(() => undefined);
  return { settings, source };
}

export function registerGetCompanySettings(server: McpServer, identity: Identity, ctx: TenantContext, kv: KVNamespace | undefined): void {
  server.registerTool(
    "get_company_settings",
    {
      title: "Get company settings",
      description:
        "Returns this company's settings (currency, fiscal_year_start_month, sales_threshold). " +
        "Settings are stored in Neon per company (RLS) and cached in Workers KV under a tenant-scoped key. " +
        "Any member may read; no company id is accepted as input.",
      inputSchema: z.object({}),
      outputSchema: OutputSchema,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async () => {
      try {
        const { settings, source } = await getSettings(ctx, identity, kv);
        const text = `Company settings (${identity.orgId}): currency=${settings.currency}, fiscal_year_start_month=${settings.fiscal_year_start_month}, sales_threshold=${settings.sales_threshold} (${source}).`;
        return { content: [{ type: "text" as const, text }], structuredContent: { ...settings, source } };
      } catch (error) {
        logDatabaseFailure("get_company_settings", error);
        return toolError("Failed to read company settings. Try again in a moment.");
      }
    },
  );
}

export function registerUpdateCompanySettings(server: McpServer, identity: Identity, ctx: TenantContext, kv: KVNamespace | undefined): void {
  server.registerTool(
    "update_company_settings",
    {
      title: "Update company settings",
      description:
        "Admin-only. Updates this company's settings (currency ISO code, fiscal_year_start_month 1-12, sales_threshold >= 0). " +
        "Stored in Neon with RLS and cached in Workers KV under a tenant-scoped key; the cache is cleared on update. " +
        "No company id is accepted as input.",
      inputSchema: companySettingsSchema,
      outputSchema: companySettingsSchema,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async (input) => {
      if (identity.role !== "admin") {
        return toolError("403: only company admins can update company settings.");
      }
      try {
        const saved = await writeCompanySettings(ctx, input);
        // Clear tenant-scoped cache so the next read sees the new value.
        if (kv) await kv.delete(settingsKey(identity)).catch(() => undefined);
        const text = `Updated company settings (${identity.orgId}): currency=${saved.currency}, fiscal_year_start_month=${saved.fiscal_year_start_month}, sales_threshold=${saved.sales_threshold}.`;
        return { content: [{ type: "text" as const, text }], structuredContent: saved };
      } catch (error) {
        logDatabaseFailure("update_company_settings", error);
        return toolError("Failed to update company settings. Check the values and try again.");
      }
    },
  );
}
