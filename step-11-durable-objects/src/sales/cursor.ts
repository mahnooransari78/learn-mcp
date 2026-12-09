// Opaque cursors for keyset pagination.
//
// A cursor is the sort key of the last row on a page: the order date and the order
// id. The next page asks for rows strictly after that key, so pages never skip or
// repeat rows even when new orders arrive between calls. Encoding it keeps callers
// from treating it as a plain date and editing it by accident.
const CURSOR_VERSION = 1;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface OrderCursor {
  order_date: string;
  order_id: string;
}

export class InvalidCursorError extends Error {
  constructor() {
    super("Invalid order cursor");
    this.name = "InvalidCursorError";
  }
}

function isCalendarDate(value: unknown): value is string {
  if (typeof value !== "string" || !DATE_ONLY.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export function encodeOrderCursor(cursor: OrderCursor): string {
  const json = JSON.stringify({
    v: CURSOR_VERSION,
    d: cursor.order_date,
    i: cursor.order_id,
  });
  // The payload is ASCII, so btoa is safe. URL-safe base64 avoids characters that
  // some clients escape or wrap in tool arguments.
  return btoa(json).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function decodeOrderCursor(value: string): OrderCursor {
  try {
    const normalised = value.replace(/-/g, "+").replace(/_/g, "/");
    const padded = normalised + "=".repeat((4 - (normalised.length % 4)) % 4);
    const decoded: unknown = JSON.parse(atob(padded));

    if (typeof decoded !== "object" || decoded === null) throw new InvalidCursorError();
    const record = decoded as Record<string, unknown>;

    if (
      record.v !== CURSOR_VERSION ||
      !isCalendarDate(record.d) ||
      typeof record.i !== "string" ||
      !UUID.test(record.i)
    ) {
      throw new InvalidCursorError();
    }

    return { order_date: record.d, order_id: record.i };
  } catch (error) {
    if (error instanceof InvalidCursorError) throw error;
    throw new InvalidCursorError();
  }
}
