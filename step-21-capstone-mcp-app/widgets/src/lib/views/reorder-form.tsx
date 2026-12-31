import { useEffect, useState } from "react";
import { WidgetShell, readStructuredContent, resultText } from "../app";
import {
  isInputRequired,
  readPendingConfirmation,
  readPurchaseOrder,
  updateModelContextFromWidget,
} from "../calls";
import { formatAmount, formatDate } from "../format";
import { DataTable, type TableColumn } from "../table";
import { displayText } from "../text";
import type {
  ConfirmationPending,
  PurchaseOrderDetail,
  PurchaseOrderItem,
  ReorderItem,
  ReorderPage,
} from "../types";
import { PoStatusBadge } from "../status";
import {
  WidgetHeader,
  widgetLocale,
  type InteractiveWidgetProps,
} from "../widget";

type SupplierGroup = {
  supplier_id: string;
  supplier_name: string;
  lead_time_days: number;
  payment_terms: string | null;
  items: ReorderItem[];
};

type PendingCreate = ConfirmationPending & {
  supplierId: string;
  args: Record<string, unknown>;
  productIds: string[];
};

type CreatedNotice = {
  id: string;
  po_number: string;
  supplier_name: string;
  total: number;
};

function defaultQuantities(items: ReorderItem[]): Record<string, string> {
  const quantities: Record<string, string> = {};
  for (const item of items) {
    quantities[item.product_id] = String(item.suggested_quantity);
  }
  return quantities;
}

function parseQuantity(raw: string | undefined): number | null {
  if (raw === undefined || raw.trim() === "") return null;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 0 || value > 1_000_000) return null;
  return value;
}

function groupBySupplier(items: ReorderItem[]): SupplierGroup[] {
  const groups: SupplierGroup[] = [];
  const byId = new Map<string, SupplierGroup>();
  for (const item of items) {
    let group = byId.get(item.supplier_id);
    if (!group) {
      group = {
        supplier_id: item.supplier_id,
        supplier_name: item.supplier_name,
        lead_time_days: item.supplier_lead_time_days,
        payment_terms: item.supplier_payment_terms,
        items: [],
      };
      byId.set(item.supplier_id, group);
      groups.push(group);
    }
    group.items.push(item);
  }
  return groups;
}

function CreatedPurchaseOrder({
  purchaseOrder,
  onBack,
  hasMoreSuggestions,
  hostContext,
}: {
  purchaseOrder: PurchaseOrderDetail;
  onBack: () => void;
  hasMoreSuggestions: boolean;
  hostContext?: InteractiveWidgetProps<unknown>["hostContext"];
}) {
  const locale = widgetLocale(hostContext);
  const columns: Array<TableColumn<PurchaseOrderItem>> = [
    {
      key: "product",
      label: "Product",
      render: (item) => (
        <>
          <span className="wrap-cell">{displayText(item.product_name)}</span>
          <span className="ref-note ref">{displayText(item.sku)}</span>
        </>
      ),
    },
    {
      key: "quantity",
      label: "Qty",
      align: "right",
      render: (item) => item.quantity,
    },
    {
      key: "unit-cost",
      label: "Unit cost",
      align: "right",
      render: (item) => formatAmount(item.unit_cost.toFixed(2), locale),
    },
    {
      key: "line-total",
      label: "Line total",
      align: "right",
      render: (item) => formatAmount(item.line_total.toFixed(2), locale),
    },
  ];

  return (
    <>
      <WidgetHeader
        title="Draft purchase order created"
        subtitle={`${displayText(purchaseOrder.po_number)} · ${displayText(purchaseOrder.supplier.name)}`}
        actions={<PoStatusBadge status={purchaseOrder.status} />}
      />

      <div className="detail-grid">
        <div className="detail-item">
          <span className="kpi-label">Expected delivery</span>
          <span className="detail-value">
            {purchaseOrder.expected_delivery_date
              ? formatDate(purchaseOrder.expected_delivery_date, locale)
              : "Not set"}
          </span>
        </div>
        <div className="detail-item">
          <span className="kpi-label">Requested by</span>
          <span className="detail-value">{displayText(purchaseOrder.requested_by)}</span>
        </div>
      </div>

      <DataTable
        columns={columns}
        rows={purchaseOrder.items}
        rowKey={(item) => String(item.line_no)}
      />

      <div className="total-row">
        <span>Total</span>
        <span className="num">{formatAmount(purchaseOrder.total.toFixed(2), locale)}</span>
      </div>

      <div className="action-row">
        <span className="form-hint">
          Saved as a draft. Ask for this purchase order to submit it for manager approval.
        </span>
        <button type="button" className="primary" onClick={onBack}>
          {hasMoreSuggestions ? "Back to reorder suggestions" : "Done"}
        </button>
      </div>
    </>
  );
}

/**
 * The reorder form widget, opened by suggest_reorder.
 *
 * Suggested lines are grouped by supplier because create_purchase_order is one supplier per
 * purchase order. Quantities start at the suggestion and are editable (0 skips a line). The
 * estimated total updates as quantities change, and creating a draft calls
 * create_purchase_order through the host with its confirmation step.
 */
export function ReorderFormView({
  data,
  input,
  app,
  hostContext,
}: InteractiveWidgetProps<ReorderPage> & { input: Record<string, unknown> | null }) {
  const [items, setItems] = useState<ReorderItem[]>(data.items);
  const [quantities, setQuantities] = useState<Record<string, string>>(() =>
    defaultQuantities(data.items),
  );
  const [nextCursor, setNextCursor] = useState<string | null | undefined>(undefined);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingCreate | null>(null);
  const [created, setCreated] = useState<PurchaseOrderDetail | null>(null);
  const [createdNotices, setCreatedNotices] = useState<CreatedNotice[]>([]);

  // A new suggest_reorder result starts from its own first page and clears form state.
  useEffect(() => {
    setItems(data.items);
    setQuantities(defaultQuantities(data.items));
    setNextCursor(undefined);
    setLoadError(null);
    setActionError(null);
    setPending(null);
    setCreated(null);
    setCreatedNotices([]);
  }, [data]);

  const locale = widgetLocale(hostContext);
  const cursor = nextCursor === undefined ? data.next_cursor : nextCursor;
  const groups = groupBySupplier(items);

  function setQuantity(productId: string, value: string) {
    setQuantities((current) => ({ ...current, [productId]: value }));
    // A pending confirmation is bound to the quantities it showed; editing starts over.
    setPending(null);
    setActionError(null);
  }

  async function runCreate(
    args: Record<string, unknown>,
    supplierId: string,
    productIds: string[],
    confirmationToken?: string,
  ) {
    setSubmitting(true);
    setActionError(null);

    try {
      const result = await app.callServerTool({
        name: "create_purchase_order",
        arguments: confirmationToken
          ? { ...args, confirmation_token: confirmationToken }
          : args,
      });

      if (result.isError) {
        setPending(null);
        setActionError(resultText(result));
        return;
      }

      const waiting = readPendingConfirmation(result);
      if (waiting) {
        setPending({ ...waiting, supplierId, args, productIds });
        return;
      }

      const po = readPurchaseOrder(result);
      if (!po) {
        if (isInputRequired(result)) {
          setActionError(
            "Your client is asking for confirmation. Approve it there, then try again.",
          );
        } else {
          setActionError("The server returned a reply this widget could not read.");
        }
        return;
      }

      setPending(null);
      setCreated(po);
      setItems((current) => current.filter((item) => !productIds.includes(item.product_id)));
      setQuantities((current) => {
        const next = { ...current };
        for (const id of productIds) delete next[id];
        return next;
      });
      setCreatedNotices((current) => [
        ...current,
        {
          id: po.id,
          po_number: po.po_number,
          supplier_name: po.supplier.name,
          total: po.total,
        },
      ]);

      await updateModelContextFromWidget(
        app,
        `Created draft purchase order ${JSON.stringify(po.po_number)} for ` +
          `${JSON.stringify(po.supplier.name)} with ${po.items.length} ` +
          `line${po.items.length === 1 ? "" : "s"}, total $${po.total.toFixed(2)}.`,
        {
          purchase_order_id: po.id,
          po_number: po.po_number,
          status: po.status,
          total: po.total,
        },
      );
    } catch (cause) {
      setActionError(
        cause instanceof Error
          ? cause.message
          : "Could not reach the server. Nothing was created.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  function submitGroup(group: SupplierGroup) {
    const lines = group.items.map((item) => ({
      item,
      quantity: parseQuantity(quantities[item.product_id]),
    }));
    if (lines.some((line) => line.quantity === null)) {
      setActionError(
        "Each quantity must be a whole number from 0 to 1,000,000. Use 0 to skip a line.",
      );
      return;
    }

    const chosen = lines.filter(
      (line): line is { item: ReorderItem; quantity: number } =>
        (line.quantity ?? 0) > 0,
    );
    if (chosen.length === 0) {
      setActionError("Enter a quantity of at least 1 for one line in this supplier group.");
      return;
    }

    const args: Record<string, unknown> = {
      supplier_id: group.supplier_id,
      items: chosen.map((line) => ({
        product_id: line.item.product_id,
        quantity: line.quantity,
      })),
    };
    void runCreate(
      args,
      group.supplier_id,
      chosen.map((line) => line.item.product_id),
    );
  }

  function confirmPending() {
    if (!pending || submitting) return;
    void runCreate(
      pending.args,
      pending.supplierId,
      pending.productIds,
      pending.confirmation_token,
    );
  }

  async function loadMore() {
    if (!cursor) return;

    setLoadingMore(true);
    setLoadError(null);

    try {
      const result = await app.callServerTool({
        name: "suggest_reorder",
        arguments: { ...(input ?? {}), cursor },
      });

      if (result.isError) {
        setLoadError(resultText(result));
        return;
      }

      const page = readStructuredContent<ReorderPage>(result);
      if (!page) {
        setLoadError("The server returned a result this widget could not read.");
        return;
      }

      setItems((current) => [...current, ...page.items]);
      setQuantities((current) => {
        const next = { ...current };
        for (const item of page.items) {
          if (!(item.product_id in next)) {
            next[item.product_id] = String(item.suggested_quantity);
          }
        }
        return next;
      });
      setNextCursor(page.next_cursor);
    } catch (cause) {
      setLoadError(cause instanceof Error ? cause.message : "Could not load more suggestions.");
    } finally {
      setLoadingMore(false);
    }
  }

  if (created) {
    return (
      <WidgetShell hostContext={hostContext}>
        <CreatedPurchaseOrder
          purchaseOrder={created}
          onBack={() => {
            setCreated(null);
            setActionError(null);
            setPending(null);
          }}
          hasMoreSuggestions={items.length > 0}
          hostContext={hostContext}
        />
      </WidgetShell>
    );
  }

  return (
    <WidgetShell hostContext={hostContext}>
      <WidgetHeader
        title="Reorder suggestions"
        subtitle={
          items.length === 0
            ? "No active products are at or below their reorder point."
            : `${items.length} low-stock product${items.length === 1 ? "" : "s"} across ` +
              `${groups.length} supplier${groups.length === 1 ? "" : "s"}. ` +
              "Edit quantities (0 skips a line), then create one draft purchase order per supplier."
        }
      />

      {createdNotices.length > 0 ? (
        <div className="notice" role="status">
          <strong>Created in this session</strong>
          {createdNotices.map((notice) => (
            <span key={notice.id} className="notice-summary">
              {displayText(notice.po_number)} · {displayText(notice.supplier_name)} ·{" "}
              {formatAmount(notice.total.toFixed(2), locale)}
            </span>
          ))}
        </div>
      ) : null}

      {pending ? (
        <div className="notice notice-warning" role="status" aria-live="polite">
          <strong>Confirmation needed</strong>
          <p className="notice-summary">{displayText(pending.summary)}</p>
          <span className="form-hint">
            Nothing has been created yet. Confirm to send the same order again with the
            confirmation token, or cancel.
          </span>
          <div className="action-row">
            <button type="button" onClick={() => setPending(null)} disabled={submitting}>
              Cancel
            </button>
            <button
              type="button"
              className="primary"
              onClick={confirmPending}
              disabled={submitting}
            >
              {submitting ? "Creating…" : "Confirm and create draft PO"}
            </button>
          </div>
        </div>
      ) : null}

      {actionError ? (
        <p className="widget-error" role="alert">
          {actionError}
        </p>
      ) : null}

      {groups.length === 0 ? (
        <p className="widget-muted">
          Stock levels look healthy: no active product needs reordering right now.
        </p>
      ) : (
        groups.map((group) => {
          const lines = group.items.map((item) => {
            const raw = quantities[item.product_id] ?? "";
            const quantity = parseQuantity(raw);
            const lineCents =
              quantity === null ? null : Math.round(item.unit_cost * 100) * quantity;
            return { item, raw, quantity, lineCents };
          });
          const chosen = lines.filter(
            (line): line is typeof line & { quantity: number; lineCents: number } =>
              line.quantity !== null && line.quantity > 0 && line.lineCents !== null,
          );
          const totalCents = chosen.reduce((sum, line) => sum + line.lineCents, 0);
          const headingId = `supplier-${group.supplier_id}`;

          return (
            <section className="card" key={group.supplier_id} aria-labelledby={headingId}>
              <div className="group-header">
                <div className="group-heading">
                  <h3 className="group-title" id={headingId}>
                    {displayText(group.supplier_name)}
                  </h3>
                  <span className="widget-muted">
                    Lead time {group.lead_time_days} day
                    {group.lead_time_days === 1 ? "" : "s"} · Terms{" "}
                    {group.payment_terms
                      ? displayText(group.payment_terms)
                      : "not set"}
                  </span>
                </div>
              </div>

              {lines.map(({ item, raw, quantity, lineCents }) => {
                const inputId = `reorder-qty-${item.product_id}`;
                return (
                  <div className="reorder-line" key={item.product_id}>
                    <div className="reorder-product">
                      <span className="name">{displayText(item.name)}</span>
                      <span className="meta">
                        <span className="ref">{displayText(item.sku)}</span> · on hand{" "}
                        {item.on_hand} / reorder at {item.reorder_point} ·{" "}
                        {formatAmount(item.unit_cost.toFixed(2), locale)} per{" "}
                        {displayText(item.unit)}
                      </span>
                    </div>

                    <div className="field">
                      <label htmlFor={inputId}>Qty</label>
                      <input
                        id={inputId}
                        type="number"
                        inputMode="numeric"
                        min={0}
                        max={1_000_000}
                        step={1}
                        aria-label={`Quantity for ${displayText(item.name)}`}
                        value={raw}
                        onChange={(event) =>
                          setQuantity(item.product_id, event.target.value)
                        }
                      />
                    </div>

                    <span className="reorder-total">
                      {lineCents === null
                        ? "—"
                        : formatAmount((lineCents / 100).toFixed(2), locale)}
                    </span>
                  </div>
                );
              })}

              <div className="total-row">
                <span>
                  Estimated total ({chosen.length} line
                  {chosen.length === 1 ? "" : "s"})
                </span>
                <span className="num">
                  {formatAmount((totalCents / 100).toFixed(2), locale)}
                </span>
              </div>

              <div className="action-row">
                <span className="form-hint">Creates one draft PO for this supplier.</span>
                <button
                  type="button"
                  className="primary"
                  onClick={() => submitGroup(group)}
                  disabled={submitting || chosen.length === 0}
                >
                  {submitting ? "Creating…" : "Create draft purchase order"}
                </button>
              </div>
            </section>
          );
        })
      )}

      {loadError ? (
        <p className="widget-error" role="alert">
          {loadError}
        </p>
      ) : null}

      <div className="widget-footer">
        <span>
          Showing {items.length} suggestion{items.length === 1 ? "" : "s"}
        </span>
        {cursor && input ? (
          <button type="button" onClick={loadMore} disabled={loadingMore || submitting}>
            {loadingMore ? "Loading…" : "Load more"}
          </button>
        ) : cursor ? (
          <span>More suggestions available. Ask for the next page.</span>
        ) : null}
      </div>
    </WidgetShell>
  );
}
