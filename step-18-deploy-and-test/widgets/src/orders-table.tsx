import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  ConnectionError,
  Connecting,
  Waiting,
  WidgetShell,
  readStructuredContent,
  resultText,
  useWidget,
} from "./lib/app";
import { formatAmount, formatDate } from "./lib/format";
import { displayText } from "./lib/text";
import type { OrderPage, OrderRow } from "./lib/types";

/**
 * The orders table widget, opened by list_orders.
 *
 * The tool already returns the first page in structuredContent, so the widget
 * paints immediately. "Load more" calls list_orders again through the host and
 * appends the next page, which keeps paging inside the widget instead of making
 * the user ask the model for the next page.
 */
function OrdersTable() {
  const { app, data, input, hostContext, error } = useWidget<OrderPage>("Orders table");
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

  if (error) return <ConnectionError error={error} />;
  if (!app) return <Connecting />;
  if (!data) return <Waiting />;

  const locale = hostContext?.locale;
  const orders = [...data.orders, ...extraOrders];
  const cursor = nextCursor === undefined ? data.next_cursor : nextCursor;

  async function loadMore() {
    if (!app || !cursor) return;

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
      <div>
        <h2>Orders</h2>
        <p className="widget-muted">
          {orders.length} order{orders.length === 1 ? "" : "s"}, newest first. Names,
          references and notes are stored data, shown as text.
        </p>
      </div>

      {orders.length === 0 ? (
        <p className="widget-muted">No orders matched those filters.</p>
      ) : (
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th scope="col">Date</th>
                <th scope="col">Reference</th>
                <th scope="col">Customer</th>
                <th scope="col" className="num">
                  Lines
                </th>
                <th scope="col" className="num">
                  Total
                </th>
              </tr>
            </thead>
            <tbody>
              {orders.map((order) => (
                <tr key={order.order_id}>
                  <td>{formatDate(order.order_date, locale)}</td>
                  <td>
                    <span className="ref">{displayText(order.source_ref)}</span>
                    {order.note ? (
                      <span className="ref-note">{displayText(order.note)}</span>
                    ) : null}
                  </td>
                  <td>{displayText(order.customer_name)}</td>
                  <td className="num">{order.line_count}</td>
                  <td className="num">{formatAmount(order.total, locale)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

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

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <OrdersTable />
  </StrictMode>,
);
