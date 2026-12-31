// The instructions shown to the client once, before any tool call. They map each user
// intent to the tool and approved widget that answers it, so the model does not have to
// infer the routing from the tool descriptions alone.
export function buildServerInstructions(): string {
  return (
    "Stockroom Inventory. Choose the tool by what the user wants to see, and let the tool " +
    "open its approved widget; never write HTML yourself. " +
    "Intent routing: stock levels, low stock or a supplier's products -> get_stock_levels " +
    "(stock-table widget); what to reorder or ordering more stock -> suggest_reorder " +
    "(reorder-form widget); show a purchase order or where an order is -> " +
    "get_purchase_order (purchase-order-card widget); how inventory is doing or the stock " +
    "overview -> get_inventory_kpis (kpi-dashboard widget). Use search_products, " +
    "get_product, list_suppliers and list_purchase_orders for lookups that need no screen. " +
    "All data is scoped to the signed-in company; never ask the user for a company or user " +
    "id. Read tools are rate limited per user per minute; if a call is rate limited, say " +
    "when it can be retried rather than retrying in a loop."
  );
}
