// The draft-order state and the small amount of logic that changes it. This file is
// deliberately free of Cloudflare imports so the rules can be tested in plain Node.
// src/user-state/durable-object.ts is the thin Durable Object wrapper around it.

export interface DraftLine {
  product_id: string;
  product_name: string;
  // Snapshot of the catalog price when the line was added. submit_draft checks the
  // price again against Neon, so this is for the preview, not the final charge.
  unit_price: string;
  quantity: number;
}

export interface Draft {
  customer_id?: string;
  customer_name?: string;
  order_date?: string;
  source_ref?: string;
  items: DraftLine[];
  updatedAt: number;
}

export interface NewDraftLine {
  product_id: string;
  product_name: string;
  unit_price: string;
  quantity: number;
}

export interface DraftHeader {
  customer_id?: string;
  customer_name?: string;
  order_date?: string;
  source_ref?: string;
}

// create_order accepts at most 100 lines, so a draft stops at the same number and a
// submit can never fail only because the draft grew too large.
export const DRAFT_MAX_LINES = 100;
export const DRAFT_MAX_QUANTITY = 100_000;

// How long a draft survives without a change. Any add_to_draft call resets the clock;
// viewing a draft does not, because looking at it does not mean the user is still working
// on it. The Durable Object schedules an alarm for this moment (see UserState.alarm).
export const DRAFT_TTL_MS = 24 * 60 * 60 * 1000;

export type DraftExpiryDecision =
  | { action: "none" }
  | { action: "delete" }
  | { action: "reschedule"; at: number };

// What the alarm should do when it fires. It reads the draft rather than assuming it is
// stale: a write can land after the alarm was scheduled, in which case the deadline has
// moved and the alarm is simply re-armed.
export function draftExpiryDecision(draft: Draft | null, now: number): DraftExpiryDecision {
  if (!draft) return { action: "none" };

  const expiresAt = draft.updatedAt + DRAFT_TTL_MS;
  if (now < expiresAt) return { action: "reschedule", at: expiresAt };
  return { action: "delete" };
}

export type AddItemsResult =
  | { ok: true; draft: Draft }
  | { ok: false; message: string };

// Adds lines to a draft, or replaces the header fields that were supplied. The caller
// passes the current draft and the current time, so this function is pure and testable.
export function addItemsToDraft(
  current: Draft | null,
  incoming: NewDraftLine[],
  header: DraftHeader,
  now: number,
): AddItemsResult {
  const byProduct = new Map<string, DraftLine>();
  for (const line of current?.items ?? []) {
    byProduct.set(line.product_id, { ...line });
  }

  for (const line of incoming) {
    if (!Number.isInteger(line.quantity) || line.quantity < 1) {
      return { ok: false, message: "Each draft line needs a whole quantity of at least 1." };
    }
    const existing = byProduct.get(line.product_id);
    const quantity = (existing?.quantity ?? 0) + line.quantity;
    if (quantity > DRAFT_MAX_QUANTITY) {
      return {
        ok: false,
        message:
          `The combined quantity for one product cannot exceed ${DRAFT_MAX_QUANTITY.toLocaleString("en-US")}. ` +
          "Reduce the quantity or submit this draft first.",
      };
    }
    // A later add refreshes the name and price snapshot while keeping the running quantity.
    byProduct.set(line.product_id, { ...line, quantity });
  }

  if (byProduct.size > DRAFT_MAX_LINES) {
    return {
      ok: false,
      message: `A draft can hold at most ${DRAFT_MAX_LINES} different products.`,
    };
  }

  return {
    ok: true,
    draft: {
      // undefined means "leave the current value alone"; clear_draft removes the whole draft.
      customer_id: header.customer_id ?? current?.customer_id,
      customer_name: header.customer_name ?? current?.customer_name,
      order_date: header.order_date ?? current?.order_date,
      source_ref: header.source_ref ?? current?.source_ref,
      items: [...byProduct.values()],
      updatedAt: now,
    },
  };
}

export type MissingDraftField = "customer_id" | "order_date" | "source_ref";

export function missingDraftFields(draft: Draft): MissingDraftField[] {
  const missing: MissingDraftField[] = [];
  if (!draft.customer_id) missing.push("customer_id");
  if (!draft.order_date) missing.push("order_date");
  if (!draft.source_ref) missing.push("source_ref");
  return missing;
}

export interface DraftViewLine extends DraftLine {
  line_total: string;
}

export interface DraftView {
  items: DraftViewLine[];
  customer_id: string | null;
  customer_name: string | null;
  order_date: string | null;
  source_ref: string | null;
  missing: MissingDraftField[];
  estimated_total: string;
  updated_at: string;
}

// Prices are DECIMAL(10,2) in Postgres, so work in integer cents rather than floats.
// This is an estimate from the snapshot; submit_draft gets the authoritative total.
function priceToCents(price: string): number {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(price);
  if (!match) throw new Error(`Unexpected money value: ${price}`);
  return Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
}

function centsToPrice(cents: number): string {
  return `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, "0")}`;
}

export function draftView(draft: Draft): DraftView {
  let totalCents = 0;
  const items = draft.items.map((line) => {
    const lineCents = priceToCents(line.unit_price) * line.quantity;
    totalCents += lineCents;
    return { ...line, line_total: centsToPrice(lineCents) };
  });

  return {
    items,
    customer_id: draft.customer_id ?? null,
    customer_name: draft.customer_name ?? null,
    order_date: draft.order_date ?? null,
    source_ref: draft.source_ref ?? null,
    missing: missingDraftFields(draft),
    estimated_total: centsToPrice(totalCents),
    updated_at: new Date(draft.updatedAt).toISOString(),
  };
}
