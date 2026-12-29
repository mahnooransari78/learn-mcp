import { describe, expect, it } from "vitest";
import { ALICE, callTool, textOf } from "./helpers";

// Step 16, prompt 6: large or malformed tool input is refused at the schema, before a
// handler runs. The limits are the ones the tools advertise, so this table is also a check
// that the advertised cap is the cap the runtime enforces. The tools/call family reports a
// validation failure as an `isError` result (the 2025 idiom), never as a normal answer:
// the handler never gets a chance to spend a write, call Workers AI or reach Neon.

const TIMEOUT = 30_000;

// A valid UUID, so only the property under test is wrong.
const UUID = "00000000-0000-4000-8000-000000000001";

function lines(count: number): Array<{ product_id: string; quantity: number }> {
  return Array.from({ length: count }, (_, index) => ({
    // Unique ids keep the duplicate-line rule out of the way: the size cap must be what fails.
    product_id: `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
    quantity: 1,
  }));
}

const cases: Array<{ name: string; tool: string; args: Record<string, unknown> }> = [
  {
    name: "101 order lines (the cap is 100)",
    tool: "create_order",
    args: {
      customer_id: UUID,
      order_date: "2025-03-31",
      source_ref: "PO-LIMIT",
      items: lines(101),
    },
  },
  {
    name: "an order quantity above 100,000",
    tool: "create_order",
    args: {
      customer_id: UUID,
      order_date: "2025-03-31",
      source_ref: "PO-LIMIT",
      items: [{ product_id: UUID, quantity: 100_001 }],
    },
  },
  {
    name: "a note longer than 500 characters",
    tool: "create_order",
    args: {
      customer_id: UUID,
      order_date: "2025-03-31",
      source_ref: "PO-LIMIT",
      note: "n".repeat(501),
      items: [{ product_id: UUID, quantity: 1 }],
    },
  },
  {
    name: "a customer id that is not a UUID",
    tool: "create_order",
    args: {
      customer_id: "customer-1",
      order_date: "2025-03-31",
      source_ref: "PO-LIMIT",
      items: [{ product_id: UUID, quantity: 1 }],
    },
  },
  {
    name: "an impossible calendar date",
    tool: "create_order",
    args: {
      customer_id: UUID,
      order_date: "2025-02-30",
      source_ref: "PO-LIMIT",
      items: [{ product_id: UUID, quantity: 1 }],
    },
  },
  {
    name: "the same product twice on one order",
    tool: "create_order",
    args: {
      customer_id: UUID,
      order_date: "2025-03-31",
      source_ref: "PO-LIMIT",
      items: [
        { product_id: UUID, quantity: 1 },
        { product_id: UUID, quantity: 2 },
      ],
    },
  },
  {
    name: "a policy document over 100,000 characters",
    tool: "add_policy_document",
    args: { documentId: "limit-policy", title: "Limit", content: "x".repeat(100_001) },
  },
  {
    name: "more than 1,000 products in one embedding call",
    tool: "embed_products",
    args: { maxProducts: 1001 },
  },
  {
    name: "a policy search over 1,000 characters",
    tool: "search_sales_policy",
    args: { query: "q".repeat(1001) },
  },
  {
    name: "more than 50 product results",
    tool: "find_products",
    args: { query: "box", limit: 51 },
  },
];

describe("oversized or malformed tool input", () => {
  for (const { name, tool, args } of cases) {
    it(`refuses ${name}`, async () => {
      const { status, body, raw } = await callTool(70, tool, args, ALICE);
      expect(status, raw).toBe(200);
      // A validation failure is an error result with the reason and nothing else. No
      // structuredContent means the handler never produced an answer.
      expect(body?.error, raw).toBeUndefined();
      const result = body?.result;
      expect(result?.isError, raw).toBe(true);
      expect(textOf(result), raw).toMatch(/Input validation error/i);
      expect(result?.structuredContent, raw).toBeUndefined();
    }, TIMEOUT);
  }
});
