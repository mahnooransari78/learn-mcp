import { useEffect, useState } from "react";
import { WidgetShell, readStructuredContent, resultText } from "../app";
import { formatAmount, formatDate } from "../format";
import { DataTable, type TableColumn } from "../table";
import { displayText } from "../text";
import type { OrderPage, OrderRow } from "../types";
import {
  WidgetHeader,
  widgetLocale,
  type InteractiveWidgetProps,
} from "../widget";

export type OrdersTableProps = InteractiveWidgetProps<OrderPage> & {
  /** The list_orders arguments, repeated with the cursor when Load more is pressed. */
  input: Record<string, unknown> | null;
};

/**
 * The orders table widget, opened by list_orders.
 *
 * The tool already returns the first page in structuredContent, so the widget
 * paints immediately. "Load more" calls list_orders again through the host and
 * appends the next page, which keeps paging inside the widget instead of making
 * the user ask the model for the next page.
 */
export function OrdersTableView({ data, input, app, hostContext }: OrdersTableProps) {
  const [extraOrders, setExtraOrders] = useState<OrderRow[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null | undefined>(undefined);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  // A new list_orders result (a new question, not a page load) starts from its
  // own first page, so throw away pages appended for the previous result.
  useEffect(() => {
    setExtraOrders([]);
    setNextCursor(undefined);
    setLoadError(null);
  }, [data]);

  const locale = widgetLocale(hostContext);
  const orders = [...data.orders, ...extraOrders];
  const cursor = nextCursor === undefined ? data.next_cursor : nextCursor;

  const columns: Array<TableColumn<OrderRow>> = [
    {
      key: "date",
      label: "Date",
      render: (order) => formatDate(order.order_date, locale),
    },
    {
      key: "reference",
      label: "Reference",
      render: (order) => (
        <>
          <span className="ref">{displayText(order.source_ref)}</span>
          {order.note ? <span className="ref-note">{displayText(order.note)}</span> : null}
        </>
      ),
    },
    {
      key: "customer",
      label: "Customer",
      render: (order) => displayText(order.customer_name),
    },
    {
      key: "lines",
      label: "Lines",
      align: "right",
      render: (order) => order.line_count,
    },
    {
      key: "total",
      label: "Total",
      align: "right",
      render: (order) => formatAmount(order.total, locale),
    },
  ];

  async function loadMore() {
    if (!cursor) return;

    setLoading(true);
    setLoadError(null);

    try {
      const result = await app.callServerTool({
        name: "list_orders",
        // Repeat the original filters. A cursor encodes only the last (date, id)
        // pair, so a page fetched with the cursor alone would ignore them.
        arguments: { ...(input ?? {}), cursor },
      });

      if (result.isError) {
        setLoadError(resultText(result));
        return;
      }

      const page = readStructuredContent<OrderPage>(result);
      if (!page) {
        setLoadError("The server returned a result this widget could not read.");
        return;
      }

      setExtraOrders((previous) => [...previous, ...page.orders]);
      setNextCursor(page.next_cursor);
    } catch (cause) {
      setLoadError(cause instanceof Error ? cause.message : "Could not load more orders.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <WidgetShell hostContext={hostContext}>
      <WidgetHeader
        title="Orders"
        subtitle={
          `${orders.length} order${orders.length === 1 ? "" : "s"}, newest first. ` +
          "Names, references and notes are stored data, shown as text."
        }
      />

      <DataTable
        columns={columns}
        rows={orders}
        rowKey={(order) => order.order_id}
        emptyText="No orders matched those filters."
      />

      {loadError ? (
        <p className="widget-error" role="alert">
          {loadError}
        </p>
      ) : null}

      <div className="widget-footer">
        <span>
          Showing {orders.length} order{orders.length === 1 ? "" : "s"}
        </span>
        {cursor && input ? (
          <button type="button" onClick={loadMore} disabled={loading}>
            {loading ? "Loading…" : "Load more"}
          </button>
        ) : cursor ? (
          // Some hosts send only the tool result, not its arguments. Without them the
          // widget cannot reproduce the filters, so it points the user at the model.
          <span>More orders available. Ask for the next page.</span>
        ) : null}
      </div>
    </WidgetShell>
  );
}
