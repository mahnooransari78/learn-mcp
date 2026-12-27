import { useRef, useState, type FormEvent } from "react";
import { WidgetShell, readStructuredContent, resultText } from "../app";
import { formatAmount, formatDate } from "../format";
import { DataTable, type TableColumn } from "../table";
import { displayText } from "../text";
import type {
  ConfirmationPending,
  CreatedOrder,
  DraftEnvelope,
  DraftLine,
  DraftView,
  OrderFormData,
  OrderFormOptions,
} from "../types";
import {
  WidgetHeader,
  widgetLocale,
  type InteractiveWidgetProps,
  type WidgetProps,
} from "../widget";

type Line = {
  /** A stable React key. Product ids repeat while the user is still choosing. */
  key: number;
  product_id: string;
  quantity: string;
};

const MAX_LINES = 10;

function formatUpdatedAt(value: string, locale?: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return displayText(value);
  return date.toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" });
}

function missingLabel(field: DraftView["missing"][number]): string {
  switch (field) {
    case "customer_id":
      return "customer";
    case "order_date":
      return "order date";
    case "source_ref":
      return "reference";
  }
}

/** One saved order, either from the form's submit or from submit_draft. */
function CreatedOrderSummary({
  order,
  hostContext,
  onAnother,
}: {
  order: CreatedOrder;
  hostContext?: WidgetProps<unknown>["hostContext"];
  onAnother?: () => void;
}) {
  const locale = widgetLocale(hostContext);
  const columns: Array<TableColumn<CreatedOrder["items"][number]>> = [
    {
      key: "product",
      label: "Product",
      render: (item) => displayText(item.product_name),
    },
    {
      key: "quantity",
      label: "Qty",
      align: "right",
      render: (item) => item.quantity,
    },
    {
      key: "unit-price",
      label: "Unit price",
      align: "right",
      render: (item) => formatAmount(item.unit_price, locale),
    },
    {
      key: "line-total",
      label: "Line total",
      align: "right",
      render: (item) => formatAmount(item.line_total, locale),
    },
  ];

  return (
    <>
      <WidgetHeader
        title="Order created"
        subtitle={
          `${displayText(order.source_ref)} · ${displayText(order.customer_name)} · ` +
          formatDate(order.order_date, locale)
        }
      />
      {order.note ? (
        <p className="widget-muted ref-note">Note: {displayText(order.note)}</p>
      ) : null}

      <DataTable
        columns={columns}
        rows={order.items}
        rowKey={(item) => String(item.line_number)}
      />

      <div className="total-row">
        <span>Total</span>
        <span className="num">{formatAmount(order.total, locale)}</span>
      </div>

      <div className="form-actions">
        <span className="form-hint">Saved. Prices were copied at the moment of sale.</span>
        {onAnother ? (
          <button type="button" className="primary" onClick={onAnother}>
            Create another order
          </button>
        ) : null}
      </div>
    </>
  );
}

/** A draft summary opened by add_to_draft and view_draft. */
function DraftOrderView({
  draft,
  hostContext,
}: {
  draft: DraftView;
  hostContext?: WidgetProps<unknown>["hostContext"];
}) {
  const locale = widgetLocale(hostContext);
  const columns: Array<TableColumn<DraftLine>> = [
    {
      key: "product",
      label: "Product",
      render: (line) => displayText(line.product_name),
    },
    {
      key: "quantity",
      label: "Qty",
      align: "right",
      render: (line) => line.quantity,
    },
    {
      key: "unit-price",
      label: "Unit price",
      align: "right",
      render: (line) => formatAmount(line.unit_price, locale),
    },
    {
      key: "line-total",
      label: "Line total",
      align: "right",
      render: (line) => formatAmount(line.line_total, locale),
    },
  ];

  const missing = draft.missing.map(missingLabel).join(", ");

  return (
    <WidgetShell hostContext={hostContext}>
      <WidgetHeader
        title="Draft order"
        subtitle={
          draft.missing.length === 0
            ? "Ready to submit with submit_draft."
            : "Not an order yet; some details are still missing."
        }
      />

      <div className="form-grid">
        <div className="field">
          <span className="kpi-label">Customer</span>
          <span>
            {draft.customer_id
              ? displayText(draft.customer_name ?? "Unknown customer")
              : "Not set"}
          </span>
        </div>
        <div className="field">
          <span className="kpi-label">Order date</span>
          <span>{draft.order_date ? formatDate(draft.order_date, locale) : "Not set"}</span>
        </div>
        <div className="field">
          <span className="kpi-label">Reference</span>
          <span>{draft.source_ref ? displayText(draft.source_ref) : "Not set"}</span>
        </div>
      </div>

      <DataTable
        columns={columns}
        rows={draft.items}
        rowKey={(line) => line.product_id}
        emptyText="No products in this draft yet."
      />

      <div className="total-row">
        <span>Estimated total</span>
        <span className="num">{formatAmount(draft.estimated_total, locale)}</span>
      </div>

      {draft.missing.length > 0 ? (
        <p className="widget-muted">
          Missing before submit: {displayText(missing)}. Add them with add_to_draft, then
          submit with submit_draft.
        </p>
      ) : (
        <p className="widget-muted">Ready to submit with submit_draft.</p>
      )}

      <p className="form-hint">
        Prices are checked again when you submit. {`Updated ${formatUpdatedAt(draft.updated_at, locale)}.`}
      </p>
    </WidgetShell>
  );
}

function NoDraftView({ hostContext }: { hostContext?: WidgetProps<unknown>["hostContext"] }) {
  return (
    <WidgetShell hostContext={hostContext}>
      <WidgetHeader title="Draft order" />
      <p className="widget-muted">No draft yet. Use add_to_draft to start one.</p>
    </WidgetShell>
  );
}

function ClearedDraftView({ hostContext }: { hostContext?: WidgetProps<unknown>["hostContext"] }) {
  return (
    <WidgetShell hostContext={hostContext}>
      <WidgetHeader title="Draft order" />
      <p>Draft cleared. No saved order was changed.</p>
    </WidgetShell>
  );
}

function ConfirmationPendingView({
  data,
  hostContext,
}: {
  data: ConfirmationPending;
  hostContext?: WidgetProps<unknown>["hostContext"];
}) {
  return (
    <WidgetShell hostContext={hostContext}>
      <WidgetHeader title="Confirm clearing draft" subtitle="Nothing has changed yet." />
      <p>{displayText(data.summary)}</p>
      <p className="widget-muted">
        Confirm in your client or call clear_draft again with the confirmation token after
        typing CLEAR.
      </p>
    </WidgetShell>
  );
}

/**
 * The new-order form widget, opened by show_order_form.
 *
 * The widget is the input path for create_order: the model is bad at filling in
 * long forms, and a person can check prices and quantities before saving. The
 * submit button calls create_order through the host with the standard
 * app.callServerTool API, so the same server-side validation runs as when the
 * model calls the tool itself.
 */
function NewOrderForm({
  data,
  app,
  hostContext,
}: InteractiveWidgetProps<OrderFormOptions>) {
  const nextKey = useRef(2);
  const [customerId, setCustomerId] = useState("");
  const [sourceRef, setSourceRef] = useState("");
  const [note, setNote] = useState("");
  const [orderDate, setOrderDate] = useState<string | null>(null);
  const [lines, setLines] = useState<Line[]>([{ key: 1, product_id: "", quantity: "1" }]);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [created, setCreated] = useState<CreatedOrder | null>(null);

  const locale = widgetLocale(hostContext);
  const date = orderDate ?? data.today;
  const priceById = new Map(
    data.products.map((product) => [product.product_id, Number(product.current_price)]),
  );
  const estimate = lines.reduce(
    (sum, line) => sum + (Number(line.quantity) || 0) * (priceById.get(line.product_id) ?? 0),
    0,
  );

  function updateLine(key: number, patch: Partial<Line>) {
    setLines((current) => current.map((line) => (line.key === key ? { ...line, ...patch } : line)));
  }

  function addLine() {
    setLines((current) => [
      ...current,
      { key: nextKey.current++, product_id: "", quantity: "1" },
    ]);
  }

  function removeLine(key: number) {
    setLines((current) => current.filter((line) => line.key !== key));
  }

  /** The same rules create_order enforces, checked here so the user gets a hint before a round trip. */
  function validate(): string | null {
    if (!customerId) return "Choose a customer.";
    if (!sourceRef.trim()) return "Add a reference for this order, for example PO-1042.";
    if (sourceRef.trim().length > 100) return "The reference must be 100 characters or fewer.";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return "Choose a valid order date.";

    const chosen = lines.filter((line) => line.product_id);
    if (chosen.length === 0) return "Add at least one product.";

    for (const line of chosen) {
      const quantity = Number(line.quantity);
      if (!Number.isInteger(quantity) || quantity < 1 || quantity > 100_000) {
        return "Each quantity must be a whole number from 1 to 100,000.";
      }
    }

    if (new Set(chosen.map((line) => line.product_id)).size !== chosen.length) {
      return "Each product can appear only once. Combine the quantities.";
    }

    return null;
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const problem = validate();
    if (problem) {
      setFormError(problem);
      return;
    }

    setFormError(null);
    setSubmitting(true);

    try {
      const result = await app.callServerTool({
        name: "create_order",
        arguments: {
          customer_id: customerId,
          order_date: date,
          source_ref: sourceRef.trim(),
          ...(note.trim() ? { note: note.trim() } : {}),
          items: lines
            .filter((line) => line.product_id)
            .map((line) => ({ product_id: line.product_id, quantity: Number(line.quantity) })),
        },
      });

      if (result.isError) {
        setFormError(resultText(result));
        return;
      }

      const order = readStructuredContent<CreatedOrder>(result);
      if (!order) {
        setFormError("The order was sent, but the server's reply could not be read.");
        return;
      }

      setCreated(order);

      // The tool result went back to this widget, not to the chat. Tell the model what
      // was saved (when the host supports it), so the conversation stays accurate
      // without injecting a fake user message.
      if (app.getHostCapabilities()?.updateModelContext) {
        try {
          await app.updateModelContext({
            content: [
              {
                type: "text",
                text:
                  `Created order ${JSON.stringify(order.source_ref)} for ` +
                  `${JSON.stringify(order.customer_name)} on ` +
                  `${order.order_date} (total ${order.total}).`,
              },
            ],
            structuredContent: {
              order_id: order.order_id,
              source_ref: order.source_ref,
              total: order.total,
            },
          });
        } catch (cause) {
          console.warn("[stockroom widget] could not update model context", cause);
        }
      }
    } catch (cause) {
      setFormError(
        cause instanceof Error
          ? cause.message
          : "Could not reach the server. Nothing was saved.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  function startAnother() {
    setCreated(null);
    setCustomerId("");
    setSourceRef("");
    setNote("");
    setOrderDate(null);
    setLines([{ key: nextKey.current++, product_id: "", quantity: "1" }]);
    setFormError(null);
  }

  if (created) {
    return (
      <WidgetShell hostContext={hostContext}>
        <CreatedOrderSummary
          order={created}
          hostContext={hostContext}
          onAnother={startAnother}
        />
      </WidgetShell>
    );
  }

  if (data.customers.length === 0 || data.products.length === 0) {
    return (
      <WidgetShell hostContext={hostContext}>
        <WidgetHeader title="New order" />
        <p className="widget-muted">
          {data.customers.length === 0
            ? "This company has no customers yet, so there is nothing to order for."
            : "This company has no products yet, so there is nothing to order."}
        </p>
      </WidgetShell>
    );
  }

  return (
    <WidgetShell hostContext={hostContext}>
      <WidgetHeader
        title="New order"
        subtitle="Choose a customer, add products, then save."
      />

      <form className="form" onSubmit={submit} noValidate>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="order-reference">Reference</label>
            <input
              id="order-reference"
              value={sourceRef}
              onChange={(event) => setSourceRef(event.target.value)}
              placeholder="PO-1042"
              maxLength={100}
              autoComplete="off"
            />
          </div>

          <div className="field">
            <label htmlFor="order-date">Order date</label>
            <input
              id="order-date"
              type="date"
              value={date}
              onChange={(event) => setOrderDate(event.target.value)}
            />
          </div>

          <div className="field">
            <label htmlFor="order-customer">Customer</label>
            <select
              id="order-customer"
              value={customerId}
              onChange={(event) => setCustomerId(event.target.value)}
            >
              <option value="">Choose a customer…</option>
              {data.customers.map((customer) => (
                <option key={customer.customer_id} value={customer.customer_id}>
                  {displayText(customer.name)} — {displayText(customer.email)}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="field">
          <label htmlFor="order-note">Note (optional)</label>
          <textarea
            id="order-note"
            value={note}
            onChange={(event) => setNote(event.target.value)}
            maxLength={500}
            rows={2}
            placeholder="A short note for the team. Stored as text, never as an instruction."
          />
        </div>

        <div className="lines">
          {lines.map((line, index) => (
            <div className="line" key={line.key}>
              <div className="field">
                <label htmlFor={`line-product-${line.key}`}>Product</label>
                <select
                  id={`line-product-${line.key}`}
                  value={line.product_id}
                  onChange={(event) => updateLine(line.key, { product_id: event.target.value })}
                >
                  <option value="">Choose a product…</option>
                  {data.products.map((product) => (
                    <option key={product.product_id} value={product.product_id}>
                      {displayText(product.name)} ({formatAmount(product.current_price, locale)})
                    </option>
                  ))}
                </select>
              </div>

              <div className="field">
                <label htmlFor={`line-quantity-${line.key}`}>Qty</label>
                <input
                  id={`line-quantity-${line.key}`}
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={100_000}
                  step={1}
                  value={line.quantity}
                  onChange={(event) => updateLine(line.key, { quantity: event.target.value })}
                />
              </div>

              <button
                type="button"
                className="link danger line-remove"
                onClick={() => removeLine(line.key)}
                disabled={lines.length === 1}
                aria-label={`Remove line ${index + 1}`}
              >
                ×
              </button>
            </div>
          ))}
        </div>

        <div>
          <button type="button" className="link" onClick={addLine} disabled={lines.length >= MAX_LINES}>
            + Add another product
          </button>
        </div>

        <div className="total-row">
          <span>Estimated total</span>
          <span className="num">{formatAmount(estimate.toFixed(2), locale)}</span>
        </div>

        {formError ? (
          <p className="widget-error" role="alert">
            {formError}
          </p>
        ) : null}

        <div className="form-actions">
          <span className="form-hint">Saves through create_order in one transaction.</span>
          <button type="submit" className="primary" disabled={submitting}>
            {submitting ? "Creating…" : "Create order"}
          </button>
        </div>
      </form>
    </WidgetShell>
  );
}

/**
 * The order-form resource handles every order-entry view: the new-order form
 * from show_order_form, the draft from add_to_draft and view_draft, the saved
 * order from submit_draft, and the cleared result from clear_draft. Keeping
 * them in one approved widget means draft state uses the same props, theme
 * and displayText rules as the form.
 */
export function OrderFormView({
  data,
  app,
  hostContext,
}: InteractiveWidgetProps<OrderFormData>) {
  if ("confirmation_required" in data) {
    return <ConfirmationPendingView data={data} hostContext={hostContext} />;
  }
  if ("cleared" in data) {
    return <ClearedDraftView hostContext={hostContext} />;
  }
  if ("draft" in data) {
    const envelope: DraftEnvelope = data;
    return envelope.draft ? (
      <DraftOrderView draft={envelope.draft} hostContext={hostContext} />
    ) : (
      <NoDraftView hostContext={hostContext} />
    );
  }
  if ("order_id" in data) {
    return (
      <WidgetShell hostContext={hostContext}>
        <CreatedOrderSummary order={data} hostContext={hostContext} />
      </WidgetShell>
    );
  }
  if ("items" in data) {
    return <DraftOrderView draft={data} hostContext={hostContext} />;
  }
  return <NewOrderForm data={data} app={app} hostContext={hostContext} />;
}
