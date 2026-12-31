/**
 * Number and date formatting for the widgets.
 *
 * The tools return numeric money amounts (and some decimal strings), so the
 * widget formats values with Intl rather than doing arithmetic on a price it
 * only displays. `toLocaleString(undefined, ...)` uses the browser's locale,
 * which follows the host conversation.
 */
import type { KpiFormat } from "./types";
import { displayText } from "./text";

/** Formats a decimal string like "1234.50" as "1,234.50". */
export function formatAmount(value: string, locale?: string): string {
  const amount = Number(value);
  if (!Number.isFinite(amount)) return displayText(value);

  return amount.toLocaleString(locale, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

/** Formats a "YYYY-MM-DD" date as a short date, e.g. "Mar 3, 2025". */
export function formatDate(value: string, locale?: string): string {
  const [year, month, day] = value.split("-").map(Number);
  if (!year || !month || !day) return value;

  return new Date(Date.UTC(year, month - 1, day)).toLocaleDateString(locale, {
    year: "numeric",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

/** Formats a "YYYY-MM" month key as a short month and year, e.g. "Jan 2025". */
export function formatMonth(value: string, locale?: string): string {
  const [year, month] = value.split("-").map(Number);
  if (!year || !month) return value;

  return new Date(Date.UTC(year, month - 1, 1)).toLocaleDateString(locale, {
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

/** Formats a "YYYY-MM-DD" date as a short month and day for compact labels, e.g. "Mar 3". */
export function formatShortDate(value: string, locale?: string): string {
  const [year, month, day] = value.split("-").map(Number);
  if (!year || !month || !day) return value;

  return new Date(Date.UTC(year, month - 1, day)).toLocaleDateString(locale, {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

/** Formats an ISO timestamp as a short date and time in the host locale. */
export function formatDateTime(value: string, locale?: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return displayText(value);
  return date.toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" });
}

/** Formats a KPI value by its declared format, keeping plain text escaped as text. */
export function formatMetricValue(
  value: string | number,
  format: KpiFormat = "text",
  locale?: string,
): string {
  if (format === "currency") return formatAmount(String(value), locale);

  if (format === "number") {
    const numeric = Number(value);
    if (!Number.isFinite(numeric)) return displayText(String(value));
    return numeric.toLocaleString(locale, { maximumFractionDigits: 2 });
  }

  return displayText(String(value));
}
