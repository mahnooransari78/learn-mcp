// The parameters a generate_sales_report instance is created with.
//
// The tool that starts a run builds these, but the Workflow treats them as untrusted input:
// an instance can also be started from the CLI, and a typo in a manual trigger must end
// with a clear message rather than half a report. The company and user ids are patterns
// rather than free text because they also reach log fields and database keys.

import * as z from "zod/v4";

// Exported for the approval event schema, which validates the same kind of id.
export const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;
const REQUEST_ID = /^[A-Za-z0-9_-]{8,128}$/;
// An ISO 8601 date and time with a zone: 2026-12-31T23:00:00Z or +05:00. Deliberately
// strict, because the value decides when a scheduled report starts.
const ISO_DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/;

export const reportParamsSchema = z.object({
  // The step 7 tenant envelope. Carried with the run so every step knows which company it
  // acts for, without ever asking a tool argument for an org or user id.
  tenant: z.object({
    orgId: z.string().regex(SAFE_ID),
    userId: z.string().regex(SAFE_ID),
    requestId: z.string().regex(REQUEST_ID),
  }),
  // The Workflow instance id, chosen by the tool before the instance is created so the
  // reports row and the run share one id.
  reportId: z.string().uuid(),
  // Omitted means "the most recent year that has orders", which keeps the demo friendly
  // when the sample data is older than this year.
  year: z.number().int().min(2000).max(2100).optional(),
  // Optional scheduled start, for a year-end report that should run after midnight.
  startAt: z.string().regex(ISO_DATE_TIME).optional(),
});

export type ReportParams = z.infer<typeof reportParamsSchema>;

// Workflows can sleep at most 365 days, so a schedule further ahead would fail after the
// run was recorded. The tool rejects it and the Workflow checks again.
export const MAX_SCHEDULE_AHEAD_MS = 365 * 24 * 60 * 60 * 1000;

// What the first step hands to the rest of the run. These values are saved, so a replay
// makes the same decisions about sleeping and about which year to report.
export interface ReportRun {
  orgId: string;
  userId: string;
  reportId: string;
  year: number | null;
  sleepUntil: number | null;
}
