import type {
  PurchaseOrderEventType,
  PurchaseOrderStatus,
  StockStatus,
} from "./types";

export function StockStatusBadge({ status }: { status: StockStatus }) {
  const label = status === "out" ? "Out" : status === "low" ? "Low" : "OK";
  return <span className={`badge badge-${status}`}>{label}</span>;
}

export const PO_STATUS_LABELS: Record<PurchaseOrderStatus, string> = {
  draft: "Draft",
  pending_approval: "Pending approval",
  approved: "Approved",
  sent: "Sent to supplier",
  partially_received: "Partially received",
  received: "Received",
  cancelled: "Cancelled",
};

export function PoStatusBadge({ status }: { status: PurchaseOrderStatus }) {
  return (
    <span className={`badge badge-${status}`}>
      {PO_STATUS_LABELS[status] ?? status}
    </span>
  );
}

export const PO_EVENT_LABELS: Record<PurchaseOrderEventType, string> = {
  submitted: "Submitted for approval",
  approved: "Approved",
  sent: "Sent to supplier",
  reminder: "Delivery reminder",
  delivery_received: "Delivery received",
  cancelled: "Cancelled",
};

/** True when a sent/partially received PO is past its expected delivery date. */
export function isPurchaseOrderOverdue(
  status: PurchaseOrderStatus,
  expectedDeliveryDate: string | null,
): boolean {
  if (!expectedDeliveryDate) return false;
  if (status !== "sent" && status !== "partially_received") return false;
  const today = new Date().toISOString().slice(0, 10);
  return expectedDeliveryDate < today;
}

export const OPEN_PO_STATUSES: ReadonlySet<PurchaseOrderStatus> = new Set([
  "draft",
  "pending_approval",
  "approved",
  "sent",
  "partially_received",
]);
