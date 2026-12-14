// When does a month cross its sales target?
//
// The answer is a comparison of three exact amounts, so it must not go through a JavaScript
// number: 0.1 + 0.2 is not 0.3, and a target that is reached at exactly 500000.00 could be
// missed by a cent. Every amount this server handles from Neon is a decimal string, so the
// comparison is done in integer cents with BigInt.
//
// The rule is deliberately "before < target <= after": a threshold event is about a
// crossing, not about being above the line. A company that started the month above its
// target (because an admin lowered the target) already had its crossing; creating another
// order must not announce it again.

const DECIMAL = /^(\d{1,18})(?:\.(\d{2}))?$/;

// Parses a NUMERIC(12,2) string such as "1250.00" or "1250" into cents. Anything else is a
// programming error, not user input: the value came from Postgres or a Zod-validated
// payload, so throwing here surfaces the bug instead of silently comparing zero.
export function toCents(amount: string): bigint {
  const match = DECIMAL.exec(amount);
  if (!match) {
    throw new Error(`Not a decimal amount: ${amount}`);
  }
  const [, whole, fraction = "00"] = match;
  return BigInt(whole) * 100n + BigInt(fraction);
}

// A target of zero is this server's "no target set" value (the schema's default), so it
// never fires. That keeps a freshly created company quiet until an admin sets a target.
export function crossedThreshold(before: string, after: string, threshold: string): boolean {
  const target = toCents(threshold);
  if (target <= 0n) return false;
  return toCents(before) < target && toCents(after) >= target;
}

// Formats a month from a calendar date, which is the period an order contributes to. Using
// the order's date, not today's, keeps a backdated order in the month it belongs to.
export function monthOf(orderDate: string): string {
  const match = /^(\d{4}-\d{2})-\d{2}$/.exec(orderDate);
  if (!match) {
    throw new Error(`Not a calendar date: ${orderDate}`);
  }
  return match[1];
}
