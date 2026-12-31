import { useEffect, useState } from "react";
import { WidgetShell, readStructuredContent, resultText } from "../app";
import { DataTable, type TableColumn } from "../table";
import { displayText } from "../text";
import type { StockPage, StockRow } from "../types";
import { StockStatusBadge } from "../status";
import {
  WidgetHeader,
  widgetLocale,
  type InteractiveWidgetProps,
} from "../widget";

export type StockTableProps = InteractiveWidgetProps<StockPage> & {
  /** The get_stock_levels arguments, repeated with the cursor when Load more is pressed. */
  input: Record<string, unknown> | null;
};

/**
 * The stock table widget, opened by get_stock_levels.
 *
 * The tool returns the first page in structuredContent, so the widget paints immediately.
 * "Load more" calls get_stock_levels again with the same filters and the next cursor,
 * keeping paging inside the widget instead of making the user ask the model for a page.
 */
export function StockTableView({ data, input, app, hostContext }: StockTableProps) {
  const [extraRows, setExtraRows] = useState<StockRow[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null | undefined>(undefined);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  // A new get_stock_levels result (a new question) starts from its own first page.
  useEffect(() => {
    setExtraRows([]);
    setNextCursor(undefined);
    setLoadError(null);
  }, [data]);

  const locale = widgetLocale(hostContext);
  const rows = [...data.rows, ...extraRows];
  const cursor = nextCursor === undefined ? data.next_cursor : nextCursor;

  const filters: string[] = [];
  if (typeof input?.query === "string" && input.query.trim()) {
    filters.push(`search "${displayText(input.query.trim())}"`);
  }
  if (input?.low_stock === true) filters.push("low stock only");
  if (input?.include_inactive === true) filters.push("including inactive");
  const filterText = filters.length > 0 ? ` · Filter: ${filters.join(", ")}` : "";

  const columns: Array<TableColumn<StockRow>> = [
    {
      key: "product",
      label: "Product",
      render: (row) => (
        <>
          <span className="wrap-cell">{displayText(row.name)}</span>
          <span className="ref-note">
            <span className="ref">{displayText(row.sku)}</span>
            {row.active ? null : " · inactive"}
          </span>
        </>
      ),
    },
    {
      key: "supplier",
      label: "Supplier",
      render: (row) => displayText(row.supplier_name),
    },
    {
      key: "on-hand",
      label: "On hand",
      align: "right",
      render: (row) => `${row.on_hand} ${displayText(row.unit)}`,
    },
    {
      key: "reorder-point",
      label: "Reorder at",
      align: "right",
      render: (row) => row.reorder_point,
    },
    {
      key: "status",
      label: "Status",
      render: (row) => <StockStatusBadge status={row.stock_status} />,
    },
  ];

  async function loadMore() {
    if (!cursor) return;

    setLoading(true);
    setLoadError(null);

    try {
      const result = await app.callServerTool({
        name: "get_stock_levels",
        // Repeat the original filters. The cursor encodes only the last (sku, id) pair,
        // so a page fetched with the cursor alone would ignore the filters.
        arguments: { ...(input ?? {}), cursor },
      });

      if (result.isError) {
        setLoadError(resultText(result));
        return;
      }

      const page = readStructuredContent<StockPage>(result);
      if (!page) {
        setLoadError("The server returned a result this widget could not read.");
        return;
      }

      setExtraRows((previous) => [...previous, ...page.rows]);
      setNextCursor(page.next_cursor);
    } catch (cause) {
      setLoadError(cause instanceof Error ? cause.message : "Could not load more stock rows.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <WidgetShell hostContext={hostContext}>
      <WidgetHeader
        title="Stock levels"
        subtitle={
          `${rows.length} product${rows.length === 1 ? "" : "s"} shown${filterText}. ` +
          "On-hand comes from the stock ledger; status compares it with the reorder point."
        }
      />

      <DataTable
        columns={columns}
        rows={rows}
        rowKey={(row) => row.product_id}
        emptyText="No stock rows matched those filters."
      />

      {loadError ? (
        <p className="widget-error" role="alert">
          {loadError}
        </p>
      ) : null}

      <div className="widget-footer">
        <span>
          Showing {rows.length} product{rows.length === 1 ? "" : "s"}
        </span>
        {cursor && input ? (
          <button type="button" onClick={loadMore} disabled={loading}>
            {loading ? "Loading…" : "Load more"}
          </button>
        ) : cursor ? (
          <span>More products available. Ask for the next page.</span>
        ) : null}
      </div>
    </WidgetShell>
  );
}
