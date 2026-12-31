import { useEffect, useState } from "react";
import { WidgetShell, resultText } from "../app";
import {
  isInputRequired,
  readPendingConfirmation,
  readPurchaseOrder,
  updateModelContextFromWidget,
} from "../calls";
import { formatAmount, formatDate, formatDateTime } from "../format";
import { DataTable, type TableColumn } from "../table";
import { displayText } from "../text";
import type {
  PurchaseOrderCardData,
  PurchaseOrderDetail,
  PurchaseOrderItem,
  ViewerRole,
} from "../types";
import {
  OPEN_PO_STATUSES,
  PO_EVENT_LABELS,
  PoStatusBadge,
  isPurchaseOrderOverdue,
} from "../status";
import {
  WidgetHeader,
  widgetLocale,
  type InteractiveWidgetProps,
} from "../widget";

type PendingAction = {
  tool: string;
  args: Record<string, unknown>;
  label: string;
  summary: string;
  token: string;
};

function remainingFor(item: PurchaseOrderItem): number {
  return Math.max(item.quantity - item.received_quantity, 0);
}

function defaultReceipts(po: PurchaseOrderDetail): Record<string, string> {
  const receipts: Record<string, string> = {};
  if (po.status !== "sent" && po.status !== "partially_received") return receipts;
  for (const item of po.items) {
    const remaining = remainingFor(item);
    if (remaining > 0) receipts[String(item.line_no)] = String(remaining);
  }
  return receipts;
}

function parseReceipt(raw: string | undefined): number | null {
  if (raw === undefined || raw.trim() === "") return 0;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 0) return null;
  return value;
}

/**
 * The purchase-order card widget, opened by get_purchase_order.
 *
 * Shows the full order with its timeline and offers only the actions that make sense for
 * the order's status and the viewer's role. The server checks the role again on every
 * action, so hiding a button here is a convenience, never the security boundary.
 */
export function PurchaseOrderCardView({
  data,
  app,
  hostContext,
}: InteractiveWidgetProps<PurchaseOrderCardData>) {
  const initialRole: ViewerRole = data.viewer_role ?? "staff";
  const [po, setPo] = useState<PurchaseOrderDetail>(data.purchase_order);
  const [viewerRole, setViewerRole] = useState<ViewerRole>(initialRole);
  const [receipts, setReceipts] = useState<Record<string, string>>(() =>
    defaultReceipts(data.purchase_order),
  );
  const [submitting, setSubmitting] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingAction | null>(null);

  // A new get_purchase_order result (another order, or a fresh read) replaces local state.
  useEffect(() => {
    setPo(data.purchase_order);
    setViewerRole(data.viewer_role ?? "staff");
    setReceipts(defaultReceipts(data.purchase_order));
    setPending(null);
    setActionError(null);
  }, [data]);

  const locale = widgetLocale(hostContext);
  const overdue = isPurchaseOrderOverdue(po.status, po.expected_delivery_date);
  const isManager = viewerRole === "manager";
  const canSubmit = po.status === "draft";
  const canApprove = po.status === "pending_approval" && isManager;
  const canReceive = po.status === "sent" || po.status === "partially_received";
  const canCancel = OPEN_PO_STATUSES.has(po.status) && isManager;
  const hasActions = canSubmit || canApprove || canReceive || canCancel;

  const itemColumns: Array<TableColumn<PurchaseOrderItem>> = [
    {
      key: "line",
      label: "Line",
      render: (item) => String(item.line_no),
    },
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
      key: "received",
      label: "Received",
      align: "right",
      render: (item) => `${item.received_quantity} / ${item.quantity}`,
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

  const events = [...po.events].sort((a, b) => a.seq - b.seq);

  function setReceipt(lineNo: number, value: string) {
    setReceipts((current) => ({ ...current, [String(lineNo)]: value }));
    setPending(null);
    setActionError(null);
  }

  async function runAction(tool: string, args: Record<string, unknown>, label: string) {
    if (submitting) return;
    setSubmitting(true);
    setActionError(null);

    try {
      const result = await app.callServerTool({ name: tool, arguments: args });

      if (result.isError) {
        setPending(null);
        setActionError(resultText(result));
        return;
      }

      const waiting = readPendingConfirmation(result);
      if (waiting) {
        setPending({
          tool,
          args,
          label,
          summary: waiting.summary,
          token: waiting.confirmation_token,
        });
        return;
      }

      const updated = readPurchaseOrder(result);
      if (!updated) {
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
      setPo(updated);
      setReceipts(defaultReceipts(updated));
      await updateModelContextFromWidget(
        app,
        `${label} purchase order ${JSON.stringify(updated.po_number)} for ` +
          `${JSON.stringify(updated.supplier.name)}; status is now ${updated.status}.`,
        {
          purchase_order_id: updated.id,
          po_number: updated.po_number,
          status: updated.status,
          total: updated.total,
        },
      );
    } catch (cause) {
      setActionError(
        cause instanceof Error
          ? cause.message
          : "Could not reach the server. Nothing was changed.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  function submitForApproval() {
    void runAction("submit_purchase_order", { po_id: po.id }, "Submitted");
  }

  function approve() {
    void runAction("approve_purchase_order", { po_id: po.id }, "Approved");
  }

  function cancelOrder() {
    void runAction("cancel_purchase_order", { po_id: po.id }, "Cancelled");
  }

  function receiveDelivery() {
    const openLines = po.items.filter((item) => remainingFor(item) > 0);
    const lines: Array<{ line_no: number; quantity: number }> = [];

    for (const item of openLines) {
      const raw = receipts[String(item.line_no)];
      const quantity = parseReceipt(raw);
      if (quantity === null) {
        setActionError(
          `Line ${item.line_no} must be a whole number from 0 to ${remainingFor(item)}.`,
        );
        return;
      }
      if (quantity > remainingFor(item)) {
        setActionError(
          `Line ${item.line_no} cannot receive more than the ${remainingFor(item)} still open.`,
        );
        return;
      }
      if (quantity > 0) lines.push({ line_no: item.line_no, quantity });
    }

    if (lines.length === 0) {
      setActionError("Enter a received quantity of at least 1 for one line.");
      return;
    }

    void runAction(
      "receive_purchase_order",
      { po_id: po.id, receipts: lines },
      "Recorded a delivery for",
    );
  }

  function confirmPending() {
    if (!pending || submitting) return;
    void runAction(
      pending.tool,
      { ...pending.args, confirmation_token: pending.token },
      pending.label,
    );
  }

  return (
    <WidgetShell hostContext={hostContext}>
      <WidgetHeader
        title={po.po_number}
        subtitle={`${po.supplier.name} · requested by ${po.requested_by}`}
        actions={
          <>
            <PoStatusBadge status={po.status} />
            {overdue ? <span className="badge badge-overdue">Overdue</span> : null}
          </>
        }
      />

      <div className="detail-grid">
        <div className="detail-item">
          <span className="kpi-label">Supplier</span>
          <span className="detail-value">{displayText(po.supplier.name)}</span>
          <span className="detail-note">
            {po.supplier.contact_email ? displayText(po.supplier.contact_email) : "No email"}
            {" · "}
            {po.supplier.contact_phone
              ? displayText(po.supplier.contact_phone)
              : "No phone"}
          </span>
          <span className="detail-note">
            Lead time {po.supplier.lead_time_days} day
            {po.supplier.lead_time_days === 1 ? "" : "s"} · Terms:{" "}
            {po.supplier.payment_terms
              ? displayText(po.supplier.payment_terms)
              : "not set"}
          </span>
        </div>

        <div className="detail-item">
          <span className="kpi-label">Expected delivery</span>
          <span className={overdue ? "detail-value overdue-value" : "detail-value"}>
            {po.expected_delivery_date
              ? formatDate(po.expected_delivery_date, locale)
              : "Not set"}
          </span>
          {overdue ? <span className="detail-note overdue-value">Past due</span> : null}
        </div>

        <div className="detail-item">
          <span className="kpi-label">Requested by</span>
          <span className="detail-value">{displayText(po.requested_by)}</span>
          <span className="detail-note">
            Created {formatDateTime(po.created_at, locale)}
          </span>
        </div>

        <div className="detail-item">
          <span className="kpi-label">Approved by</span>
          <span className="detail-value">
            {po.approved_by ? displayText(po.approved_by) : "Not yet approved"}
          </span>
          {po.approved_at ? (
            <span className="detail-note">
              {formatDateTime(po.approved_at, locale)}
            </span>
          ) : null}
        </div>

        {po.sent_at ? (
          <div className="detail-item">
            <span className="kpi-label">Sent to supplier</span>
            <span className="detail-value">{formatDateTime(po.sent_at, locale)}</span>
          </div>
        ) : null}
      </div>

      {po.notes ? (
        <div className="detail-item">
          <span className="kpi-label">Notes</span>
          <p className="detail-note">{displayText(po.notes)}</p>
        </div>
      ) : null}

      <section aria-label="Line items">
        <h3 className="section-title">Line items</h3>
        <DataTable
          columns={itemColumns}
          rows={po.items}
          rowKey={(item) => String(item.line_no)}
        />
        <div className="total-row">
          <span>
            Total ({po.total_quantity} unit{po.total_quantity === 1 ? "" : "s"},{" "}
            {po.total_received_quantity} received)
          </span>
          <span className="num">{formatAmount(po.total.toFixed(2), locale)}</span>
        </div>
      </section>

      <section aria-label="Order timeline">
        <h3 className="section-title">Timeline and reminders</h3>
        {events.length === 0 ? (
          <p className="widget-muted">No timeline events yet.</p>
        ) : (
          <ol className="timeline">
            {events.map((event) => (
              <li
                className={`timeline-item timeline-${event.type}`}
                key={event.seq}
              >
                <span className="timeline-head">
                  <span className="timeline-type">
                    {PO_EVENT_LABELS[event.type] ?? event.type}
                  </span>
                  <span className="timeline-time">
                    {formatDateTime(event.created_at, locale)}
                  </span>
                </span>
                {event.detail ? (
                  <span className="detail-note">{displayText(event.detail)}</span>
                ) : null}
              </li>
            ))}
          </ol>
        )}
      </section>

      {pending ? (
        <div className="notice notice-warning" role="status" aria-live="polite">
          <strong>Confirmation needed</strong>
          <p className="notice-summary">{displayText(pending.summary)}</p>
          <span className="form-hint">
            Nothing has been changed yet. Confirm to retry the same action with the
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
              {submitting ? "Working…" : "Confirm"}
            </button>
          </div>
        </div>
      ) : null}

      {actionError ? (
        <p className="widget-error" role="alert">
          {actionError}
        </p>
      ) : null}

      {canReceive ? (
        <section className="card" aria-label="Record a delivery">
          <h3 className="group-title">Record a delivery</h3>
          <span className="form-hint">
            Enter the quantity received for each line on this delivery. Leave a line at 0
            if it did not arrive.
          </span>
          <div className="receipt-section">
            {po.items
              .filter((item) => remainingFor(item) > 0)
              .map((item) => {
                const inputId = `receipt-line-${item.line_no}`;
                return (
                  <div className="receipt-row" key={item.line_no}>
                    <div className="reorder-product">
                      <span className="name">{displayText(item.product_name)}</span>
                      <span className="meta">
                        Line {item.line_no} · {displayText(item.sku)} ·{" "}
                        {remainingFor(item)} of {item.quantity} still open
                      </span>
                    </div>
                    <div className="field">
                      <label htmlFor={inputId}>Received now</label>
                      <input
                        id={inputId}
                        type="number"
                        inputMode="numeric"
                        min={0}
                        max={remainingFor(item)}
                        step={1}
                        aria-label={`Quantity received now for line ${item.line_no}, ${displayText(item.product_name)}`}
                        value={receipts[String(item.line_no)] ?? ""}
                        onChange={(event) => setReceipt(item.line_no, event.target.value)}
                        disabled={submitting}
                      />
                    </div>
                  </div>
                );
              })}
          </div>
          <div className="action-row">
            <button
              type="button"
              className="primary"
              onClick={receiveDelivery}
              disabled={submitting}
            >
              {submitting ? "Working…" : "Record delivery"}
            </button>
          </div>
        </section>
      ) : null}

      {hasActions || po.status === "pending_approval" ? (
        <div className="action-row">
          {canSubmit ? (
            <button
              type="button"
              className="primary"
              onClick={submitForApproval}
              disabled={submitting}
            >
              {submitting ? "Working…" : "Submit for approval"}
            </button>
          ) : null}

          {canApprove ? (
            <button
              type="button"
              className="primary"
              onClick={approve}
              disabled={submitting}
            >
              {submitting ? "Working…" : "Approve purchase order"}
            </button>
          ) : null}

          {po.status === "pending_approval" && !isManager ? (
            <span className="form-hint">Waiting for a manager to approve this order.</span>
          ) : null}

          {po.status === "approved" ? (
            <span className="form-hint">Approved; waiting to be sent to the supplier.</span>
          ) : null}

          {canCancel ? (
            <button
              type="button"
              className="link danger"
              onClick={cancelOrder}
              disabled={submitting}
            >
              Cancel purchase order
            </button>
          ) : null}
        </div>
      ) : null}

      {po.status === "received" || po.status === "cancelled" ? (
        <p className="widget-muted">
          {po.status === "received"
            ? "This purchase order is fully received. No further actions."
            : "This purchase order is cancelled. No further actions."}
        </p>
      ) : null}
    </WidgetShell>
  );
}
