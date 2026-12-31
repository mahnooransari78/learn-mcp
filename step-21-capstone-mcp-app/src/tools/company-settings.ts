import type { McpServer, ScopeChallengeHandler } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import { companySettingsSchema } from "../company-settings";
import { readCompanySettings, writeCompanySettings } from "../company-settings-store";
import {
  CONFIRMATION_WORD_TOOL_NOTE,
  confirmableOutput,
  confirmationTokenSchema,
  confirmationWordSchema,
  type ConfirmationService,
} from "../confirmation";
import type { Identity } from "../tenant";
import type { TenantContext } from "../db/tenant";
import { logDatabaseFailure, toolError } from "./errors";
import { enforceWriteLimit } from "./write-limit";

export function registerGetCompanySettings(
  server: McpServer,
  identity: Identity,
  ctx: TenantContext,
  scopeChallenge?: ScopeChallengeHandler,
): void {
  server.registerTool(
    "get_company_settings",
    {
      title: "Get company settings",
      description:
        "Return this company's settings: currency, default_lead_time_days and low_stock_email. " +
        "Read-only, scoped to the signed-in company.",
      inputSchema: z.object({}),
      outputSchema: companySettingsSchema,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      scopeChallenge,
    },
    async () => {
      try {
        const settings = await readCompanySettings(ctx);
        const text =
          `Company settings (${identity.orgId}): currency=${settings.currency}, ` +
          `default_lead_time_days=${settings.default_lead_time_days}, ` +
          `low_stock_email=${settings.low_stock_email ?? "not set"}.`;
        return { content: [{ type: "text" as const, text }], structuredContent: settings };
      } catch (error) {
        logDatabaseFailure("get_company_settings", error);
        return toolError("Failed to read company settings. Try again in a moment.");
      }
    },
  );
}

export function registerUpdateCompanySettings(
  server: McpServer,
  confirmation: ConfirmationService,
  identity: Identity,
  ctx: TenantContext,
  scopeChallenge?: ScopeChallengeHandler,
): void {
  server.registerTool(
    "update_company_settings",
    {
      title: "Update company settings",
      description:
        "Manager-only. Update this company's settings: currency (ISO code), " +
        "default_lead_time_days (0-365) and low_stock_email (email address or null). Returns the " +
        "saved settings. The person is asked to confirm, and to type SETTINGS back, before anything is saved. " +
        CONFIRMATION_WORD_TOOL_NOTE,
      inputSchema: companySettingsSchema.extend({
        confirmation_token: confirmationTokenSchema,
        confirmation_word: confirmationWordSchema,
      }),
      outputSchema: confirmableOutput(companySettingsSchema),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      scopeChallenge,
    },
    async (input, toolCtx) => {
      // Authority first: staff get the 403 even if the limiter is unavailable.
      if (identity.role !== "manager") {
        return toolError("403: only company managers can update company settings.");
      }

      // These settings affect lead times and low-stock alerts, so the person is asked before
      // they are saved.
      const { confirmation_token, confirmation_word, ...values } = input;
      const gate = await confirmation.check({
        ctx: toolCtx,
        token: confirmation_token,
        confirmationWord: confirmation_word,
        action: {
          tool: "update_company_settings",
          args: values,
          summary:
            `Change ${identity.orgId}'s settings to currency ${values.currency}, ` +
            `default lead time ${values.default_lead_time_days} days and low-stock email ` +
            `${values.low_stock_email ?? "not set"}.`,
          word: "SETTINGS",
          wordLabel: "Confirmation word",
        },
      });
      if (!gate.confirmed) return gate.result;

      const limited = await enforceWriteLimit("update_company_settings");
      if (limited) return limited;

      try {
        const saved = await writeCompanySettings(ctx, values);
        const text =
          `Updated company settings (${identity.orgId}): currency=${saved.currency}, ` +
          `default_lead_time_days=${saved.default_lead_time_days}, ` +
          `low_stock_email=${saved.low_stock_email ?? "not set"}.`;
        return { content: [{ type: "text" as const, text }], structuredContent: saved };
      } catch (error) {
        logDatabaseFailure("update_company_settings", error);
        return toolError("Failed to update company settings. Check the values and try again.");
      }
    },
  );
}
