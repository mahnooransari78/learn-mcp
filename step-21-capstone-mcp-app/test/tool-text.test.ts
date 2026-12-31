import assert from "node:assert/strict";
import { test } from "node:test";
import type { ProductSummary, StockRow } from "../src/inventory/schemas.js";
import {
  formatCreatedProductText,
  formatProductDetailText,
  formatSearchProductsText,
  formatUpdatedProductText,
  formatUpdatedReorderRulesText,
} from "../src/tools/products.js";
import {
  formatAdjustedStockText,
  formatReorderSuggestionsText,
  formatStockLevelsText,
} from "../src/tools/stock.js";
import { purchaseOrderText } from "../src/tools/purchase-orders.js";

// The text block is what a model reads when a client does not render structured content,
// and it is often what the model quotes back as arguments to the next tool. Every entity
// the next tool needs by id must therefore appear in the text, not only in structuredContent.

const PRODUCT: ProductSummary = {
  id: "prod_abc123",
  sku: "BL-100",
  name: "Blue widget",
  description: "A widget",
  unit: "each",
  unit_cost: 12.5,
  reorder_point: 5,
  reorder_quantity: 20,
  supplier_id: "sup_brightline",
  supplier_name: "Brightline Supply",
  active: true,
  on_hand: 3,
  low_stock: true,
};

const STOCK_ROW: StockRow = {
  product_id: "prod_abc123",
  sku: "BL-100",
  name: "Blue widget",
  supplier_id: "sup_brightline",
  supplier_name: "Brightline Supply",
  unit: "each",
  on_hand: 3,
  reorder_point: 5,
  reorder_quantity: 20,
  low_stock: true,
  stock_status: "low",
  active: true,
};

function assertProductIds(text: string, label: string) {
  assert.match(text, /prod_abc123/, `${label} text must include the product id`);
  assert.match(text, /sup_brightline/, `${label} text must include the supplier id`);
}

test("product tool text includes product and supplier ids", () => {
  assertProductIds(formatSearchProductsText([PRODUCT], null), "search_products");
  const detail = formatProductDetailText(PRODUCT, [
    {
      id: "mv_1",
      created_at: "2026-01-01T00:00:00.000Z",
      quantity_delta: -2,
      reason: "sale",
      purchase_order_id: null,
      po_number: null,
      note: null,
      created_by: "user_alice",
    },
  ]);
  assertProductIds(detail, "get_product");
  assertProductIds(formatCreatedProductText(PRODUCT), "create_product");
  assertProductIds(formatUpdatedProductText(PRODUCT), "update_product");
  assert.match(
    formatUpdatedReorderRulesText(PRODUCT),
    /prod_abc123/,
    "update_reorder_rules text must include the product id",
  );
});

test("stock tool text includes product and supplier ids", () => {
  assertProductIds(formatStockLevelsText([STOCK_ROW], null), "get_stock_levels");
  const reorder = formatReorderSuggestionsText(
    [
      {
        supplier_id: PRODUCT.supplier_id,
        supplier_name: PRODUCT.supplier_name,
        supplier_lead_time_days: 4,
        supplier_payment_terms: null,
        product_id: PRODUCT.id,
        sku: PRODUCT.sku,
        name: PRODUCT.name,
        unit: PRODUCT.unit,
        unit_cost: PRODUCT.unit_cost,
        on_hand: PRODUCT.on_hand,
        reorder_point: PRODUCT.reorder_point,
        reorder_quantity: PRODUCT.reorder_quantity,
        suggested_quantity: 20,
        estimated_cost: 250,
      },
    ],
    null,
  );
  assertProductIds(reorder, "suggest_reorder");
  const adjusted = formatAdjustedStockText({
    movement: {
      id: "mv_2",
      product_id: PRODUCT.id,
      sku: PRODUCT.sku,
      product_name: PRODUCT.name,
      quantity_delta: 2,
      reason: "adjustment",
      note: null,
      created_at: "2026-01-02T00:00:00.000Z",
    },
    previous_on_hand: 3,
    on_hand: 5,
    low_stock: false,
  });
  assert.match(adjusted, /prod_abc123/, "adjust_stock text must include the product id");
});

test("purchase order text includes purchase order, supplier and line product ids", () => {
  const text = purchaseOrderText({
    id: "po_abc123",
    po_number: "PO-0042",
    status: "draft",
    supplier: {
      id: "sup_brightline",
      name: "Brightline Supply",
      contact_email: null,
      contact_phone: null,
      lead_time_days: 4,
      payment_terms: null,
    },
    requested_by: "user_alice",
    approved_by: null,
    approved_at: null,
    sent_at: null,
    workflow_instance_id: null,
    expected_delivery_date: null,
    notes: null,
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T00:00:00.000Z",
    items: [
      {
        line_no: 1,
        product_id: "prod_abc123",
        sku: "BL-100",
        product_name: "Blue widget",
        quantity: 20,
        unit_cost: 12.5,
        received_quantity: 0,
        line_total: 250,
      },
    ],
    total_quantity: 20,
    total_received_quantity: 0,
    total: 250,
    events: [],
  });
  assert.match(text, /po_abc123/);
  assert.match(text, /sup_brightline/);
  assert.match(text, /prod_abc123/);
});
