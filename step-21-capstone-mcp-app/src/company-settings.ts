import { z } from "zod";

export const companySettingsSchema = z.object({
  currency: z
    .string()
    .trim()
    .length(3)
    .regex(/^[A-Z]{3}$/)
    .default("USD"),
  default_lead_time_days: z.number().int().min(0).max(365).default(5),
  low_stock_email: z
    .string()
    .trim()
    .email()
    .max(320)
    .nullable()
    .default(null)
    .describe("Where low-stock alerts would be sent, or null when no address is set."),
});

export type CompanySettings = z.infer<typeof companySettingsSchema>;

export const DEFAULT_COMPANY_SETTINGS: CompanySettings = {
  currency: "USD",
  default_lead_time_days: 5,
  low_stock_email: null,
};
