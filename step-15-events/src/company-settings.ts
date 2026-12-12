import { z } from 'zod';

export const companySettingsSchema = z.object({
  currency: z.string().trim().length(3).regex(/^[A-Z]{3}$/).default('USD'),
  fiscal_year_start_month: z.number().int().min(1).max(12).default(1),
  sales_threshold: z.number().min(0).max(1_000_000_000).default(0),
});

export type CompanySettings = z.infer<typeof companySettingsSchema>;

export const DEFAULT_COMPANY_SETTINGS: CompanySettings = {
  currency: 'USD',
  fiscal_year_start_month: 1,
  sales_threshold: 0,
};
