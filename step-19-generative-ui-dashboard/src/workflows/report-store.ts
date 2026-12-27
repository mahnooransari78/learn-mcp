// Neon reads and writes for the generate_sales_report Workflow.
//
// Every statement goes through forTenant, so row-level security sees the company from the
// Workflow's verified tenant envelope and cannot be bypassed by a payload. No function
// here returns a connection string: step results are stored by Workflows, so a secret must
// never be one of them.
//
// The writes are shaped for retries. A step can run twice after a crash or a retry, so:
//   * the reports row is an upsert keyed by (org_id, report_id);
//   * progress stores absolute values (orders done, pages done), not increments;
//   * the finished summary only lands while the row is still being built.

import type { OrderCursor } from "../sales/cursor";
import { forTenant, type TenantContext } from "../db/tenant";
import type { PageLineRow, PageOrderRow, ReportSummary } from "./report-summary";

// 200 orders per page keeps a page's saved result small (well under the 1 MiB step-result
// limit) and its two queries cheap. 500 pages is the hard stop, so a pathological year
// cannot approach the Workflow step limit.
export const PAGE_SIZE = 200;
export const MAX_PAGES = 500;
export const MAX_ORDERS = PAGE_SIZE * MAX_PAGES;

export type ReportStatus =
  | "queued"
  | "building"
  | "complete"
  | "awaiting_approval"
  | "awaiting_confirmation"
  | "published"
  | "refused"
  | "expired"
  | "failed"
  | "no_data";

export interface ReadPage {
  orders: PageOrderRow[];
  lines: PageLineRow[];
  next_cursor: OrderCursor | null;
}

// The newest year that has orders for this company, or null when it has none. Used when
// the caller did not name a year, so the sample data (which is 2024) still yields a report.
export async function latestSalesYear(ctx: TenantContext): Promise<number | null> {
  return forTenant(ctx, async (client) => {
    const { rows } = await client.query(
      `SELECT EXTRACT(YEAR FROM MAX(order_date))::int AS year
       FROM public.orders
       WHERE org_id = $1`,
      [ctx.orgId],
    );
    const row = rows[0] as { year: number | null } | undefined;
    return row?.year ?? null;
  });
}

export async function countOrders(ctx: TenantContext, year: number): Promise<number> {
  return forTenant(ctx, async (client) => {
    const { rows } = await client.query(
      `SELECT COUNT(*)::int AS orders
       FROM public.orders
       WHERE org_id = $1 AND order_date >= $2::date AND order_date < $3::date`,
      [ctx.orgId, `${year}-01-01`, `${year + 1}-01-01`],
    );
    const row = rows[0] as { orders: number } | undefined;
    return row?.orders ?? 0;
  });
}

// One page of orders, plus the lines that belong to those orders.
//
// Keyset pagination on (order_date, order_id): the next page starts strictly after the
// last row of this one, so pages never skip or repeat an order, even if a new order is
// added while the report runs. Orders are never split across pages.
export async function readOrdersPage(
  ctx: TenantContext,
  year: number,
  cursor: OrderCursor | null,
  limit = PAGE_SIZE,
): Promise<ReadPage> {
  return forTenant(ctx, async (client) => {
    const values: unknown[] = [ctx.orgId, `${year}-01-01`, `${year + 1}-01-01`, limit + 1];
    let keyset = "";
    if (cursor) {
      values.push(cursor.order_date, cursor.order_id);
      keyset = ` AND (o.order_date, o.order_id) > ($${values.length - 1}::date, $${values.length}::uuid)`;
    }

    // Fetch one extra row to learn whether another page exists without a COUNT.
    const orderResult = await client.query(
      `SELECT
         o.order_id::text AS order_id,
         o.order_date::text AS order_date,
         o.customer_id::text AS customer_id,
         c.name AS customer_name,
         c.email AS customer_email
       FROM public.orders o
       JOIN public.customers c ON c.org_id = o.org_id AND c.customer_id = o.customer_id
       WHERE o.org_id = $1
         AND o.order_date >= $2::date AND o.order_date < $3::date${keyset}
       ORDER BY o.order_date ASC, o.order_id ASC
       LIMIT $4::int`,
      values,
    );

    const allOrders = orderResult.rows as PageOrderRow[];
    const hasMore = allOrders.length > limit;
    const orders = hasMore ? allOrders.slice(0, limit) : allOrders;

    if (orders.length === 0) {
      return { orders: [], lines: [], next_cursor: null };
    }

    // line_total is DECIMAL(10,2); multiply before casting so the value is exact cents.
    const lineResult = await client.query(
      `SELECT
         oi.order_id::text AS order_id,
         oi.product_id::text AS product_id,
         p.name AS product_name,
         oi.quantity::int AS quantity,
         (oi.line_total * 100)::bigint::text AS line_total_cents
       FROM public.order_items oi
       JOIN public.products p ON p.org_id = oi.org_id AND p.product_id = oi.product_id
       WHERE oi.org_id = $1 AND oi.order_id = ANY($2::uuid[])`,
      [ctx.orgId, orders.map((order) => order.order_id)],
    );

    const lines: PageLineRow[] = (lineResult.rows as Array<Omit<PageLineRow, "line_total_cents"> & { line_total_cents: string }>).map(
      (line) => ({ ...line, line_total_cents: Number(line.line_total_cents) }),
    );

    const last = orders[orders.length - 1];
    return {
      orders,
      lines,
      // The raw key, not an encoded string: it goes straight back into the next page's
      // query and is a plain, serialisable object for the step result.
      next_cursor: hasMore && last ? { order_date: last.order_date, order_id: last.order_id } : null,
    };
  });
}

export interface UpsertReportInput {
  reportId: string;
  userId: string;
  year: number;
  ordersTotal: number;
}

// Records (or re-records) the run as building. A report that already finished is left
// alone, so restarting an instance cannot wipe a finished report.
export async function upsertReport(ctx: TenantContext, input: UpsertReportInput): Promise<void> {
  await forTenant(ctx, async (client) => {
    await client.query(
      `INSERT INTO public.reports (org_id, report_id, user_id, year, status, progress_step, orders_total)
       VALUES ($1, $2::uuid, $3, $4::int, 'building', 'reading orders', $5::int)
       ON CONFLICT (org_id, report_id) DO UPDATE
         SET year = EXCLUDED.year,
             status = 'building',
             progress_step = EXCLUDED.progress_step,
             orders_total = EXCLUDED.orders_total,
             orders_done = 0,
             pages_done = 0,
             summary = NULL,
             reason = NULL,
             finished_at = NULL,
             updated_at = NOW()
         WHERE public.reports.status NOT IN ('complete', 'awaiting_approval', 'published')`,
      [ctx.orgId, input.reportId, input.userId, input.year, input.ordersTotal],
    );
  });
}

// Marks a report as awaiting confirmation for a large order count. Only a report still
// being built can move to awaiting_confirmation; a finished report is left alone.
// Returns true when the row was updated, false when it was already in a terminal state.
//
// userId and year are bound as $3/$4 and MUST appear in the statement: an unused parameter
// makes Postgres reject the query with "could not determine data type of parameter $3"
// (42P18), which would break the Workflow's confirmation gate at runtime. The guard keeps
// the update on the starter's own row, and the COALESCE only fills a year the row does not
// have yet, so the resolved year of the run becomes visible to tasks/get.
export async function markReportAwaitingConfirmation(
  ctx: TenantContext,
  input: {
    reportId: string;
    userId: string;
    year: number | null;
    ordersTotal: number;
  },
): Promise<boolean> {
  const result = await forTenant(ctx, async (client) => {
    const r = await client.query(
      `UPDATE public.reports
       SET status = 'awaiting_confirmation',
           progress_step = $5,
           orders_total = $6::int,
           year = COALESCE(public.reports.year, $4::int),
           reason = NULL,
           updated_at = NOW()
       WHERE org_id = $1 AND report_id = $2::uuid
         AND user_id = $3
         AND status NOT IN ('complete', 'published', 'awaiting_approval')`,
      [
        ctx.orgId,
        input.reportId,
        input.userId,
        input.year,
        `Awaiting confirmation: ${input.ordersTotal} orders exceed the ${MAX_ORDERS}-order limit for one report.`,
        input.ordersTotal,
      ],
    );
    return (r.rowCount ?? 0) > 0;
  });
  return result;
}

export interface ProgressInput {
  ordersDone: number;
  pagesDone: number;
  step: string;
}

// Absolute counts, not increments: running this twice with the same numbers has the same
// result as running it once. Only a report still being built is updated.
export async function saveProgress(
  ctx: TenantContext,
  reportId: string,
  input: ProgressInput,
): Promise<void> {
  await forTenant(ctx, async (client) => {
    await client.query(
      `UPDATE public.reports
       SET orders_done = $3::int,
           pages_done = $4::int,
           progress_step = $5,
           updated_at = NOW()
       WHERE org_id = $1 AND report_id = $2::uuid AND status = 'building'`,
      [ctx.orgId, reportId, input.ordersDone, input.pagesDone, input.step],
    );
  });
}

// Saves the finished report and parks the run until an admin approves it.
//
// The WHERE clause makes a repeat harmless: the second run finds no row in 'queued' or
// 'building' and changes nothing. Returns false in that case, which is not an error: the
// report is already saved. finished_at stays NULL because the run is not finished yet.
export async function saveReportForApproval(
  ctx: TenantContext,
  reportId: string,
  summary: ReportSummary,
): Promise<boolean> {
  return forTenant(ctx, async (client) => {
    const result = await client.query(
      `UPDATE public.reports
       SET status = 'awaiting_approval',
           summary = $3::jsonb,
           orders_done = $4::int,
           pages_done = $5::int,
           progress_step = 'waiting for approval',
           reason = NULL,
           updated_at = NOW()
       WHERE org_id = $1 AND report_id = $2::uuid
         AND status IN ('queued', 'building')`,
      [ctx.orgId, reportId, JSON.stringify(summary), summary.orders, summary.pages],
    );
    return (result.rowCount ?? 0) > 0;
  });
}

export interface PublishInput {
  reportId: string;
  // The user whose approval event released the report, re-checked as an admin first.
  approvedBy: string;
}

// Publishes the report, once. Only a run that is awaiting approval can move to published,
// so a retried step cannot publish twice, and an approval that arrives after a refusal (or
// after the window expired) cannot resurrect the report. Returns false when there was
// nothing to publish, which the caller reports as "already saved".
export async function publishReport(ctx: TenantContext, input: PublishInput): Promise<boolean> {
  return forTenant(ctx, async (client) => {
    const result = await client.query(
      `UPDATE public.reports
       SET status = 'published',
           approved_by = $3,
           published_at = NOW(),
           finished_at = COALESCE(public.reports.finished_at, NOW()),
           progress_step = 'published',
           reason = NULL,
           updated_at = NOW()
       WHERE org_id = $1 AND report_id = $2::uuid AND status = 'awaiting_approval'`,
      [ctx.orgId, input.reportId, input.approvedBy],
    );
    return (result.rowCount ?? 0) > 0;
  });
}

export interface QueuedReportInput {
  reportId: string;
  userId: string;
  year: number | null;
}

// The row a tool writes BEFORE it creates the Workflow instance. Recording the run first
// means the report ID exists even if creating the instance fails, so the tool can mark it
// failed instead of leaving the user with an ID that resolves to nothing.
//
// ON CONFLICT DO NOTHING: a retried tool call must not reset a report that is already
// building, waiting for approval or published.
export async function createQueuedReport(ctx: TenantContext, input: QueuedReportInput): Promise<void> {
  await forTenant(ctx, async (client) => {
    await client.query(
      `INSERT INTO public.reports (org_id, report_id, user_id, year, status, progress_step)
       VALUES ($1, $2::uuid, $3, $4::int, 'queued', 'queued')
       ON CONFLICT (org_id, report_id) DO NOTHING`,
      [ctx.orgId, input.reportId, input.userId, input.year],
    );
  });
}

// The columns get_report_status reads. created_at and friends arrive as Date objects
// because node-postgres parses TIMESTAMPTZ; the tool turns them into ISO strings.
export interface ReportRow {
  report_id: string;
  user_id: string;
  year: number | null;
  status: ReportStatus;
  progress_step: string;
  orders_total: number;
  orders_done: number;
  pages_done: number;
  summary: ReportSummary | null;
  reason: string | null;
  approved_by: string | null;
  created_at: Date;
  updated_at: Date;
  finished_at: Date | null;
  published_at: Date | null;
}

// One report, always inside the caller's company because forTenant sets app.tenant_id.
//
// userId = null means "any run in this company" and is only passed for an admin, after the
// role was checked in the tool. A plain member passes their own id, so another user's run is
// indistinguishable from a run that does not exist: no cross-user probe, and RLS makes
// another company's row invisible whatever the filter says.
export async function getReport(
  ctx: TenantContext,
  options: { reportId: string; userId: string | null },
): Promise<ReportRow | null> {
  return forTenant(ctx, async (client) => {
    const values: unknown[] = [ctx.orgId, options.reportId];
    let userFilter = "";
    if (options.userId !== null) {
      values.push(options.userId);
      userFilter = " AND user_id = $3";
    }

    const { rows } = await client.query(
      `SELECT
         report_id::text AS report_id,
         user_id,
         year,
         status,
         progress_step,
         orders_total,
         orders_done,
         pages_done,
         summary,
         reason,
         approved_by,
         created_at,
         updated_at,
         finished_at,
         published_at
       FROM public.reports
       WHERE org_id = $1 AND report_id = $2::uuid${userFilter}`,
      values,
    );

    return (rows[0] as ReportRow | undefined) ?? null;
  });
}

export interface StopInput {
  reportId: string;
  userId: string;
  year: number | null;
  status: Extract<ReportStatus, "refused" | "failed" | "expired" | "no_data">;
  reason: string;
}

// Records a deliberate ending for the run. An upsert so a run started from the CLI (with
// no row yet) still leaves something to read. A published or completed report is never
// overwritten, but a report waiting for approval can still be refused (the approval gate
// re-checks rights and can refuse at that point).
export async function markReportStopped(ctx: TenantContext, input: StopInput): Promise<void> {
  await forTenant(ctx, async (client) => {
    await client.query(
      `INSERT INTO public.reports (org_id, report_id, user_id, year, status, progress_step, reason, finished_at)
       VALUES ($1, $2::uuid, $3, $4::int, $5, 'stopped', $6, NOW())
       ON CONFLICT (org_id, report_id) DO UPDATE
         SET status = EXCLUDED.status,
             progress_step = 'stopped',
             reason = EXCLUDED.reason,
             finished_at = COALESCE(public.reports.finished_at, NOW()),
             updated_at = NOW()
         WHERE public.reports.status NOT IN ('complete', 'published')`,
      [ctx.orgId, input.reportId, input.userId, input.year, input.status, input.reason.slice(0, 500)],
    );
  });
}
