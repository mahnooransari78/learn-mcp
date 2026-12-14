import * as z from "zod/v4";

// Calendar dates only, with no time or timezone. Postgres compares these directly as
// dates, and the order cursor round-trips them as text.
export const dateOnly = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use a calendar date in YYYY-MM-DD format.");

// A real calendar date, not just the right shape: rejects 2025-02-30 and 2025-13-01.
// The regex in dateOnly catches the format; this catches impossible days and months.
export function isCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

// The schema form of the check above. Tools that accept a date use this so an impossible
// day is refused before a query reaches Postgres.
export const calendarDate = dateOnly.refine(isCalendarDate, {
  message: "Use a real calendar date in YYYY-MM-DD format, for example 2025-03-31.",
});

// ISO dates sort lexicographically, so a plain string comparison is enough.
export function isOrderedDateRange(input: { start_date?: string; end_date?: string }): boolean {
  return !input.start_date || !input.end_date || input.start_date <= input.end_date;
}
