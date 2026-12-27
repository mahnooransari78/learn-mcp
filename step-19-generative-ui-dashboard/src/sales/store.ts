import type { Client } from 'pg';
import { forTenant, type TenantContext } from '../db/tenant';
import { decodeOrderCursor, encodeOrderCursor } from './cursor';

export type BusinessQuestion =
  | 'monthly_revenue'
  | 'top_products'
  | 'best_customers'
  | 'category_breakdown'
  | 'recent_orders'
  | 'customer_purchase_history'
  | 'avg_order_value'
  | 'product_sales_count'
  | 'orders_by_month'
  | 'customer_count';

export type DesignComparison =
  | 'customer_city_consistency'
  | 'product_category_consistency'
  | 'price_consistency';

export interface QueryParams {
  start_date?: string;
  end_date?: string;
  limit?: number;
}

export interface OrderFilters {
  start_date?: string;
  end_date?: string;
  customer_id?: string;
  product_id?: string;
}

export interface ListOrdersParams extends OrderFilters {
  cursor?: string;
  limit?: number;
}

export type OrderSummaryRow = {
  order_id: string;
  order_date: string;
  source_ref: string;
  customer_id: string;
  customer_name: string;
  // Free text as stored. Untrusted: the tool quotes it, the widget shows it as text.
  note: string | null;
  line_count: number;
  total: string;
};

export type OrderPage = {
  orders: OrderSummaryRow[];
  next_cursor: string | null;
  has_more: boolean;
};

export type SummaryGroupBy = 'month' | 'product' | 'customer';

export type MonthlyRevenueRow = {
  month: string;
  order_count: number;
  revenue: string;
};

export type ProductRevenueRow = {
  product_id: string;
  name: string;
  order_count: number;
  total_quantity: number;
  total_revenue: string;
};

export type CustomerRevenueRow = {
  customer_id: string;
  name: string;
  email: string;
  order_count: number;
  total_spent: string;
};

export type SalesKpis = {
  revenue: string;
  order_count: number;
  avg_order_value: string;
  units_sold: number;
  customer_count: number;
  product_count: number;
  top_product: ProductRevenueRow | null;
  top_customer: CustomerRevenueRow | null;
};

export type SalesSummary =
  | { by: 'month'; rows: MonthlyRevenueRow[] }
  | { by: 'product'; rows: ProductRevenueRow[] }
  | { by: 'customer'; rows: CustomerRevenueRow[] };

export interface NewOrderItem {
  product_id: string;
  quantity: number;
}

export interface CreateOrderParams {
  customer_id: string;
  order_date: string;
  source_ref: string;
  // Free text supplied by a person or an import. Stored as data and returned as untrusted
  // text; the server never interprets it.
  note?: string | null;
  items: NewOrderItem[];
}

export type CreatedOrderItem = {
  line_number: number;
  product_id: string;
  product_name: string;
  quantity: number;
  unit_price: string;
  line_total: string;
};

export type CreatedOrder = {
  order_id: string;
  order_date: string;
  source_ref: string;
  customer_id: string;
  customer_name: string;
  note: string | null;
  items: CreatedOrderItem[];
  total: string;
};

// What the order tools need to decide whether this order is also a threshold crossing.
// Kept out of CreatedOrder so the tool's output schema and the widget's view of an order
// stay unchanged: this is internal bookkeeping, not something the model asked for.
export interface CreatedOrderReport {
  order: CreatedOrder;
  // From company_settings, read in the same transaction as the order.
  currency: string;
  salesThreshold: string;
  // The month the order contributes to, and that month's total before and after the
  // insert. All three are exact decimal strings.
  month: string;
  monthTotalBefore: string;
  monthTotal: string;
}

export type OrderFormCustomer = {
  customer_id: string;
  name: string;
  email: string;
  city: string;
};

export type OrderFormProduct = {
  product_id: string;
  name: string;
  current_price: string;
};

// What the new-order form needs to render: the choices, and today's date from the
// database so the form and the server agree on the day.
export type OrderFormOptions = {
  customers: OrderFormCustomer[];
  products: OrderFormProduct[];
  today: string;
};

// What add_to_draft needs from Neon: the products it named, and whether the optional
// customer belongs to this company (plus the name for the preview).
export type DraftAddLookup = {
  products: OrderFormProduct[];
  customer_exists: boolean;
  customer_name: string | null;
};

type CreatedOrderRow = {
  order_id: string;
  order_date: string;
  source_ref: string;
  customer_id: string;
  customer_name: string;
  note: string | null;
  line_number: number;
  product_id: string;
  product_name: string;
  quantity: number;
  unit_price: string;
  line_total: string;
  order_total: string;
};

// The order was rejected by a check we can explain to the caller: a missing customer or
// product, a duplicate reference, or a uniqueness race. The tool turns this into a
// recoverable error instead of a generic failure, so the model can fix the arguments.
//
// The messages deliberately do not say whether an id exists in another company. A missing
// id and another company's id get exactly the same reply (book lesson 19.10).
export class OrderValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'OrderValidationError';
  }
}

export class SalesStore {
  private readonly ctx: TenantContext;

  constructor(databaseUrl: string, orgId: string) {
    this.ctx = { connectionString: databaseUrl, orgId };
  }

  // Every database call in this class goes through here. The company comes from the
  // verified token (the constructor argument), never from a tool argument.
  private forTenant<T>(fn: (client: Client) => Promise<T>): Promise<T> {
    return forTenant(this.ctx, fn);
  }

  private get orgId(): string {
    return this.ctx.orgId;
  }

  async answerBusinessQuestion(question: BusinessQuestion, params: QueryParams = {}) {
    const limit = Math.min(params.limit || 10, 1000); // Hard cap at 1000

    return this.forTenant(async (client) => {
      switch (question) {
        // These three share their queries with get_sales_summary, so the tool and the
        // summary report can never drift apart.
        case 'monthly_revenue':
          return this.monthlyRevenue(client, params, limit);

        case 'top_products':
          return this.topProducts(client, params, limit);

        case 'best_customers':
          return this.bestCustomers(client, params, limit);

        case 'category_breakdown': {
          const values: unknown[] = [this.orgId];
          const filters = this.dateFilters('o', params, values);
          values.push(limit);
          const { rows } = await client.query(
            `SELECT
               cat.name as category,
               COUNT(DISTINCT oi.order_id) as order_count,
               SUM(oi.quantity) as items_sold,
               SUM(oi.line_total) as revenue
             FROM public.order_items oi
             JOIN public.products p ON oi.org_id = p.org_id AND oi.product_id = p.product_id
             JOIN public.categories cat ON p.org_id = cat.org_id AND p.category_id = cat.category_id
             JOIN public.orders o ON oi.org_id = o.org_id AND oi.order_id = o.order_id
             WHERE oi.org_id = $1${filters}
             GROUP BY cat.category_id, cat.name
             ORDER BY revenue DESC
             LIMIT $${values.length}`,
            values,
          );
          return rows;
        }

        case 'recent_orders': {
          const values: unknown[] = [this.orgId];
          const filters = this.dateFilters('o', params, values);
          values.push(limit);
          const { rows } = await client.query(
            `SELECT
               o.order_date::text AS order_date,
               o.source_ref,
               c.name as customer_name,
               COUNT(*) as line_count,
               SUM(oi.line_total) as total
             FROM public.orders o
             JOIN public.customers c ON o.org_id = c.org_id AND o.customer_id = c.customer_id
             JOIN public.order_items oi ON o.org_id = oi.org_id AND o.order_id = oi.order_id
             WHERE o.org_id = $1${filters}
             GROUP BY o.order_id, o.order_date, o.source_ref, c.name
             ORDER BY o.order_date DESC
             LIMIT $${values.length}`,
            values,
          );
          return rows;
        }

        case 'customer_purchase_history': {
          const values: unknown[] = [this.orgId];
          const filters = this.dateFilters('o', params, values);
          values.push(limit);
          const { rows } = await client.query(
            `SELECT
               c.name,
               c.email,
               o.order_date::text AS order_date,
               o.source_ref,
               SUM(oi.line_total) as order_total
             FROM public.customers c
             JOIN public.orders o ON c.org_id = o.org_id AND c.customer_id = o.customer_id
             JOIN public.order_items oi ON o.org_id = oi.org_id AND o.order_id = oi.order_id
             WHERE c.org_id = $1${filters}
             GROUP BY c.customer_id, c.name, c.email, o.order_id, o.order_date, o.source_ref
             ORDER BY o.order_date DESC
             LIMIT $${values.length}`,
            values,
          );
          return rows;
        }

        case 'avg_order_value': {
          const values: unknown[] = [this.orgId];
          const filters = this.dateFilters('o', params, values);
          const { rows } = await client.query(
            `WITH order_totals AS (
               SELECT o.order_id, SUM(oi.line_total) as order_total
               FROM public.orders o
               JOIN public.order_items oi ON o.org_id = oi.org_id AND o.order_id = oi.order_id
               WHERE o.org_id = $1${filters}
               GROUP BY o.order_id
             )
             SELECT
               COUNT(*) as order_count,
               SUM(order_total) as total_revenue,
               AVG(order_total) as avg_order_value
             FROM order_totals`,
            values,
          );
          return rows;
        }

        case 'product_sales_count': {
          const { rows } = await client.query(
            `SELECT
               p.name,
               cat.name as category,
               COUNT(DISTINCT oi.order_id) as times_ordered,
               SUM(oi.quantity) as total_quantity
             FROM public.products p
             JOIN public.categories cat ON p.org_id = cat.org_id AND p.category_id = cat.category_id
             LEFT JOIN public.order_items oi ON p.org_id = oi.org_id AND p.product_id = oi.product_id
             WHERE p.org_id = $1
             GROUP BY p.product_id, p.name, cat.name
             ORDER BY times_ordered DESC
             LIMIT $2`,
            [this.orgId, limit],
          );
          return rows;
        }

        case 'orders_by_month': {
          const { rows } = await client.query(
            `SELECT
               TO_CHAR(order_date, 'YYYY-MM') as month,
               COUNT(*) as order_count
             FROM public.orders
             WHERE org_id = $1
             GROUP BY TO_CHAR(order_date, 'YYYY-MM')
             ORDER BY month DESC
             LIMIT $2`,
            [this.orgId, limit],
          );
          return rows;
        }

        case 'customer_count': {
          const { rows } = await client.query(
            `SELECT COUNT(*) as customer_count
             FROM public.customers
             WHERE org_id = $1`,
            [this.orgId],
          );
          return rows;
        }

        default:
          throw new Error(`Unknown question: ${question}`);
      }
    });
  }

  // One summary row per order, newest first. Cursors are keyset-based: the next call
  // starts strictly after the last (order_date, order_id), so it cannot skip or repeat
  // a row. Fetching limit + 1 tells us whether another page exists without a COUNT.
  async listOrders(params: ListOrdersParams = {}): Promise<OrderPage> {
    const limit = Math.min(Math.max(params.limit ?? 20, 1), 100);

    return this.forTenant(async (client) => {
      const values: unknown[] = [this.orgId];
      const conditions: string[] = [];

      if (params.start_date) {
        values.push(params.start_date);
        conditions.push(`o.order_date >= $${values.length}::date`);
      }
      if (params.end_date) {
        values.push(params.end_date);
        conditions.push(`o.order_date <= $${values.length}::date`);
      }
      if (params.customer_id) {
        values.push(params.customer_id);
        conditions.push(`o.customer_id = $${values.length}::uuid`);
      }
      if (params.product_id) {
        values.push(params.product_id);
        conditions.push(
          `EXISTS (
             SELECT 1 FROM public.order_items f
             WHERE f.org_id = o.org_id AND f.order_id = o.order_id
               AND f.product_id = $${values.length}::uuid
           )`,
        );
      }
      if (params.cursor) {
        const cursor = decodeOrderCursor(params.cursor);
        values.push(cursor.order_date);
        const dateParam = `$${values.length}::date`;
        values.push(cursor.order_id);
        const idParam = `$${values.length}::uuid`;
        conditions.push(`(o.order_date, o.order_id) < (${dateParam}, ${idParam})`);
      }
      values.push(limit + 1);

      const filters = conditions.length > 0 ? ` AND ${conditions.join(' AND ')}` : '';
      const { rows } = await client.query(
        `SELECT
           o.order_id::text AS order_id,
           o.order_date::text AS order_date,
           o.source_ref,
           o.customer_id::text AS customer_id,
           c.name AS customer_name,
           o.note,
           COUNT(oi.line_number)::int AS line_count,
           COALESCE(SUM(oi.line_total), 0)::text AS total
         FROM public.orders o
         JOIN public.customers c ON c.org_id = o.org_id AND c.customer_id = o.customer_id
         LEFT JOIN public.order_items oi ON oi.org_id = o.org_id AND oi.order_id = o.order_id
         WHERE o.org_id = $1${filters}
         GROUP BY o.order_id, o.order_date, o.source_ref, o.customer_id, c.name, o.note
         ORDER BY o.order_date DESC, o.order_id DESC
         LIMIT $${values.length}::int`,
        values,
      );
      const typedRows = rows as OrderSummaryRow[];

      const has_more = typedRows.length > limit;
      const orders = has_more ? typedRows.slice(0, limit) : typedRows;
      const last = orders[orders.length - 1];

      return {
        orders,
        next_cursor:
          has_more && last
            ? encodeOrderCursor({ order_date: last.order_date, order_id: last.order_id })
            : null,
        has_more,
      };
    });
  }

  // Headline figures for a KPI card, grouped over the same order filters as the
  // summary and business-question queries. One transaction keeps the headline and the
  // top product/customer consistent with each other.
  async getSalesKpis(params: QueryParams = {}): Promise<SalesKpis> {
    return this.forTenant(async (client) => {
      const values: unknown[] = [this.orgId];
      const filters = this.dateFilters('o', params, values);
      const totals = await client.query(
        `WITH matching AS (
           SELECT
             o.order_id,
             o.customer_id,
             oi.product_id,
             oi.line_total,
             oi.quantity
           FROM public.orders o
           LEFT JOIN public.order_items oi
             ON oi.org_id = o.org_id AND oi.order_id = o.order_id
           WHERE o.org_id = $1${filters}
         ),
         order_totals AS (
           SELECT order_id, customer_id, COALESCE(SUM(line_total), 0) AS order_total
           FROM matching
           GROUP BY order_id, customer_id
         )
         SELECT
           (SELECT COALESCE(SUM(order_total), 0)::numeric(18,2)::text FROM order_totals) AS revenue,
           (SELECT COUNT(*)::int FROM order_totals) AS order_count,
           (SELECT COALESCE(AVG(order_total), 0)::numeric(18,2)::text FROM order_totals) AS avg_order_value,
           (SELECT COALESCE(SUM(quantity), 0)::int FROM matching) AS units_sold,
           (SELECT COUNT(DISTINCT customer_id)::int FROM matching) AS customer_count,
           (SELECT COUNT(DISTINCT product_id)::int FROM matching) AS product_count`,
        values,
      );
      const row = totals.rows[0] as
        | Omit<SalesKpis, 'top_product' | 'top_customer'>
        | undefined;
      if (!row) throw new Error('KPI totals query returned no row');

      const topProducts = await this.topProducts(client, params, 1);
      const topCustomers = await this.bestCustomers(client, params, 1);

      return {
        ...row,
        top_product: topProducts[0] ?? null,
        top_customer: topCustomers[0] ?? null,
      };
    });
  }

  // Totals by month, product or customer. It reuses the same three queries as
  // answer_business_question, adding the ids callers need to filter list_orders.
  async getSalesSummary(by: SummaryGroupBy, params: QueryParams = {}): Promise<SalesSummary> {
    const limit = Math.min(Math.max(params.limit ?? 12, 1), 50);

    return this.forTenant(async (client) => {
      switch (by) {
        case 'month':
          return { by, rows: await this.monthlyRevenue(client, params, limit) };
        case 'product':
          return { by, rows: await this.topProducts(client, params, limit) };
        case 'customer':
          return { by, rows: await this.bestCustomers(client, params, limit) };
        default:
          throw new Error(`Unknown summary grouping: ${by}`);
      }
    });
  }

  // Options for the new-order form widget: the company's customers and products, plus
  // today's date. Both lists are capped so a large catalog cannot bloat the widget
  // payload (or the model's context when the tool result reaches it).
  async getOrderFormOptions(): Promise<OrderFormOptions> {
    const limit = 50;

    return this.forTenant(async (client) => {
      const customers = await client.query(
        `SELECT
           customer_id::text AS customer_id,
           name,
           email,
           city
         FROM public.customers
         WHERE org_id = $1
         ORDER BY name, customer_id
         LIMIT $2::int`,
        [this.orgId, limit],
      );

      const products = await client.query(
        `SELECT
           product_id::text AS product_id,
           name,
           current_price::text AS current_price
         FROM public.products
         WHERE org_id = $1
         ORDER BY name, product_id
         LIMIT $2::int`,
        [this.orgId, limit],
      );

      const today = await client.query(`SELECT CURRENT_DATE::text AS today`);
      const todayRow = today.rows[0] as { today: string } | undefined;
      if (!todayRow) {
        throw new Error('CURRENT_DATE returned no row');
      }

      return {
        customers: customers.rows as OrderFormCustomer[],
        products: products.rows as OrderFormProduct[],
        today: todayRow.today,
      };
    });
  }

  // Looks up the products and optional customer an add_to_draft call names, scoped to
  // this company. The tool gets one answer to check, and a product or customer from
  // another company looks exactly like one that does not exist.
  async resolveDraftAdd(productIds: string[], customerId?: string): Promise<DraftAddLookup> {
    return this.forTenant(async (client) => {
      const products = await client.query(
        `SELECT
           product_id::text AS product_id,
           name,
           current_price::text AS current_price
         FROM public.products
         WHERE org_id = $1 AND product_id = ANY($2::uuid[])
         ORDER BY name, product_id`,
        [this.orgId, productIds],
      );

      let customerName: string | null = null;
      if (customerId) {
        const customer = await client.query(
          `SELECT name
           FROM public.customers
           WHERE org_id = $1 AND customer_id = $2::uuid`,
          [this.orgId, customerId],
        );
        const row = customer.rows[0] as { name: string } | undefined;
        customerName = row?.name ?? null;
      }

      return {
        products: products.rows as OrderFormProduct[],
        customer_exists: !customerId || customerName !== null,
        customer_name: customerName,
      };
    });
  }

  // Adds the optional date range to a query. Values are always bound parameters. $1 is
  // always the company, so these filters start at $2.
  private dateFilters(alias: string, params: QueryParams, values: unknown[]): string {
    const conditions: string[] = [];
    if (params.start_date) {
      values.push(params.start_date);
      conditions.push(`${alias}.order_date >= $${values.length}::date`);
    }
    if (params.end_date) {
      values.push(params.end_date);
      conditions.push(`${alias}.order_date <= $${values.length}::date`);
    }
    return conditions.length > 0 ? ` AND ${conditions.join(' AND ')}` : '';
  }

  private async monthlyRevenue(
    client: Client,
    params: QueryParams,
    limit: number,
  ): Promise<MonthlyRevenueRow[]> {
    const values: unknown[] = [this.orgId];
    const filters = this.dateFilters('o', params, values);
    values.push(limit);

    const { rows } = await client.query(
      `SELECT
         TO_CHAR(o.order_date, 'YYYY-MM') AS month,
         COUNT(DISTINCT o.order_id)::int AS order_count,
         SUM(oi.line_total)::text AS revenue
       FROM public.orders o
       JOIN public.order_items oi ON oi.org_id = o.org_id AND oi.order_id = o.order_id
       WHERE o.org_id = $1${filters}
       GROUP BY 1
       ORDER BY 1 DESC
       LIMIT $${values.length}::int`,
      values,
    );
    return rows as MonthlyRevenueRow[];
  }

  private async topProducts(
    client: Client,
    params: QueryParams,
    limit: number,
  ): Promise<ProductRevenueRow[]> {
    const values: unknown[] = [this.orgId];
    const filters = this.dateFilters('o', params, values);
    values.push(limit);

    const { rows } = await client.query(
      `SELECT
         p.product_id::text AS product_id,
         p.name,
         COUNT(DISTINCT oi.order_id)::int AS order_count,
         SUM(oi.quantity)::int AS total_quantity,
         SUM(oi.line_total)::text AS total_revenue
       FROM public.order_items oi
       JOIN public.products p ON oi.org_id = p.org_id AND oi.product_id = p.product_id
       JOIN public.orders o ON oi.org_id = o.org_id AND oi.order_id = o.order_id
       WHERE oi.org_id = $1${filters}
       GROUP BY p.product_id, p.name
       ORDER BY SUM(oi.line_total) DESC, p.name ASC
       LIMIT $${values.length}::int`,
      values,
    );
    return rows as ProductRevenueRow[];
  }

  private async bestCustomers(
    client: Client,
    params: QueryParams,
    limit: number,
  ): Promise<CustomerRevenueRow[]> {
    const values: unknown[] = [this.orgId];
    const filters = this.dateFilters('o', params, values);
    values.push(limit);

    const { rows } = await client.query(
      `SELECT
         c.customer_id::text AS customer_id,
         c.name,
         c.email,
         COUNT(DISTINCT o.order_id)::int AS order_count,
         SUM(oi.line_total)::text AS total_spent
       FROM public.customers c
       JOIN public.orders o ON c.org_id = o.org_id AND c.customer_id = o.customer_id
       JOIN public.order_items oi ON o.org_id = oi.org_id AND o.order_id = oi.order_id
       WHERE c.org_id = $1${filters}
       GROUP BY c.customer_id, c.name, c.email
       ORDER BY SUM(oi.line_total) DESC, c.name ASC
       LIMIT $${values.length}::int`,
      values,
    );
    return rows as CustomerRevenueRow[];
  }

  // Creates an order and its lines in one transaction. unit_price is copied from the
  // product's current_price at insert time, so a later catalog price change never rewrites
  // what the customer was charged (step 5's "a copy on purpose").
  //
  // The older callers and the cross-tenant tests only need the saved order, so this keeps
  // returning it. The tools call createOrderWithThreshold() below when they also need the
  // month total that decides whether the target was crossed.
  async createOrder(params: CreateOrderParams): Promise<CreatedOrder> {
    return (await this.createOrderWithThreshold(params)).order;
  }

  // Same transaction as createOrder, plus the month's sales total before and after this
  // order. Reading both inside the transaction keeps the two numbers consistent with the
  // insert this session can see. Two orders racing at the boundary can both report a
  // crossing under READ COMMITTED; that is harmless, because both mint the same eventId for
  // the month and the event log's unique (org_id, event_id) keeps one copy.
  async createOrderWithThreshold(params: CreateOrderParams): Promise<CreatedOrderReport> {
    const sourceRef = params.source_ref.trim();
    // A whitespace-only note is the same as no note. The 500-character limit is checked
    // here as well as in the tool schema and the table, so every caller (including the
    // draft and import paths) is covered by the database's own constraint.
    const note = params.note?.trim() ? params.note.trim() : null;
    if (note !== null && note.length > 500) {
      throw new OrderValidationError("An order note can be at most 500 characters.");
    }
    // The tool schema also rejects duplicates; repeating it here keeps the store safe for
    // any other caller, since the table's primary key would happily allow two lines.
    if (new Set(params.items.map((item) => item.product_id)).size !== params.items.length) {
      throw new OrderValidationError(
        'Each product may appear only once in an order. Combine duplicate lines into one quantity.',
      );
    }
    const items = params.items.map((item, index) => ({
      line_number: index + 1,
      product_id: item.product_id,
      quantity: item.quantity,
    }));
    const itemsJson = JSON.stringify(items);

    return this.forTenant(async (client) => {
      // Check the business rules first, so the caller gets a specific, fixable message.
      // The inserts below still enforce them through foreign keys and constraints, which
      // covers a row changing between this check and the insert.
      const validationResult = await client.query(
        `SELECT
           EXISTS (
             SELECT 1 FROM public.customers c
             WHERE c.org_id = $1 AND c.customer_id = $2::uuid
           ) AS customer_exists,
           COALESCE(
             (
               SELECT array_agg(x.product_id::text ORDER BY x.line_number)
               FROM jsonb_to_recordset($3::jsonb) AS x(line_number int, product_id uuid, quantity int)
               WHERE NOT EXISTS (
                 SELECT 1 FROM public.products p
                 WHERE p.org_id = $1 AND p.product_id = x.product_id
               )
             ),
             ARRAY[]::text[]
           ) AS missing_products,
           EXISTS (
             SELECT 1 FROM public.orders o
             WHERE o.org_id = $1 AND o.source_ref = $4
           ) AS source_ref_taken`,
        [this.orgId, params.customer_id, itemsJson, sourceRef],
      );

      const validation = validationResult.rows[0] as
        | {
            customer_exists: boolean;
            missing_products: string[];
            source_ref_taken: boolean;
          }
        | undefined;

      if (!validation) {
        throw new Error('Order validation query returned no row');
      }
      if (!validation.customer_exists) {
        throw new OrderValidationError(
          'That customer_id is not a customer of this company. ' +
            'Call get_sales_summary by customer to find a valid id.',
        );
      }
      if (validation.missing_products.length > 0) {
        throw new OrderValidationError(
          'One or more product_id values are not products of this company. ' +
            'Call get_sales_summary by product to find valid ids.',
        );
      }
      if (validation.source_ref_taken) {
        throw new OrderValidationError(
          `source_ref "${sourceRef}" is already used by another order in this company. ` +
            'Choose a different reference.',
        );
      }

      // The month's total before this order, and the company's target. Both are read in
      // this transaction, so a concurrent order cannot change them between the check and
      // the insert. A missing settings row means the schema defaults: USD and no target.
      const beforeResult = await client.query(
        `SELECT COALESCE(SUM(oi.line_total), 0)::numeric(18,2)::text AS total
         FROM public.orders o
         JOIN public.order_items oi ON oi.org_id = o.org_id AND oi.order_id = o.order_id
         WHERE o.org_id = $1
           AND o.order_date >= date_trunc('month', $2::date)::date
           AND o.order_date < (date_trunc('month', $2::date) + interval '1 month')::date`,
        [this.orgId, params.order_date],
      );
      const settingsResult = await client.query(
        `SELECT currency, sales_threshold::text AS sales_threshold
         FROM public.company_settings
         WHERE org_id = $1
         LIMIT 1`,
        [this.orgId],
      );

      const monthTotalBefore = (beforeResult.rows[0] as { total: string }).total;
      const settings = settingsResult.rows[0] as
        | { currency: string; sales_threshold: string }
        | undefined;
      const currency = settings?.currency ?? 'USD';
      const salesThreshold = settings?.sales_threshold ?? '0.00';

      // Generated here so the order and its lines share the id. Both inserts are in this
      // same transaction: if a line is rejected, the order is not saved either.
      const orderId = crypto.randomUUID();

      try {
        await client.query(
          `INSERT INTO public.orders (org_id, order_id, customer_id, order_date, source_ref, note)
           VALUES ($1, $2::uuid, $3::uuid, $4::date, $5, $6)`,
          [this.orgId, orderId, params.customer_id, params.order_date, sourceRef, note],
        );

        // The scalar subquery copies current_price. If a product vanished after the check,
        // unit_price comes back NULL and the NOT NULL constraint rolls back the whole order.
        await client.query(
          `INSERT INTO public.order_items (org_id, order_id, line_number, product_id, quantity, unit_price)
           SELECT $1, $2::uuid, x.line_number, x.product_id, x.quantity,
                  (SELECT p.current_price FROM public.products p
                   WHERE p.org_id = $1 AND p.product_id = x.product_id)
           FROM jsonb_to_recordset($3::jsonb) AS x(line_number int, product_id uuid, quantity int)`,
          [this.orgId, orderId, itemsJson],
        );

        // Read the order back inside the same transaction, so the response shows exactly
        // what committed, including the generated line_total and the copied price.
        const readBack = await client.query(
          `SELECT
             o.order_id::text AS order_id,
             o.order_date::text AS order_date,
             o.source_ref,
             o.customer_id::text AS customer_id,
             c.name AS customer_name,
             o.note,
             oi.line_number,
             oi.product_id::text AS product_id,
             p.name AS product_name,
             oi.quantity,
             oi.unit_price::text AS unit_price,
             oi.line_total::text AS line_total,
             SUM(oi.line_total) OVER ()::text AS order_total
           FROM public.orders o
           JOIN public.customers c ON c.org_id = o.org_id AND c.customer_id = o.customer_id
           JOIN public.order_items oi ON oi.org_id = o.org_id AND oi.order_id = o.order_id
           JOIN public.products p ON p.org_id = oi.org_id AND p.product_id = oi.product_id
           WHERE o.org_id = $1 AND o.order_id = $2::uuid
           ORDER BY oi.line_number`,
          [this.orgId, orderId],
        );

        const rows = readBack.rows as CreatedOrderRow[];
        const first = rows[0];
        if (!first) {
          throw new Error('Created order could not be read back');
        }

        const order: CreatedOrder = {
          order_id: first.order_id,
          order_date: first.order_date,
          source_ref: first.source_ref,
          customer_id: first.customer_id,
          customer_name: first.customer_name,
          note: first.note,
          items: rows.map((row) => ({
            line_number: row.line_number,
            product_id: row.product_id,
            product_name: row.product_name,
            quantity: row.quantity,
            unit_price: row.unit_price,
            line_total: row.line_total,
          })),
          total: first.order_total,
        };

        // The same month query, now inside the transaction that has just inserted the
        // order. It includes the new order because the insert is visible to this session.
        const afterResult = await client.query(
          `SELECT COALESCE(SUM(oi.line_total), 0)::numeric(18,2)::text AS total
           FROM public.orders o
           JOIN public.order_items oi ON oi.org_id = o.org_id AND oi.order_id = o.order_id
           WHERE o.org_id = $1
             AND o.order_date >= date_trunc('month', $2::date)::date
             AND o.order_date < (date_trunc('month', $2::date) + interval '1 month')::date`,
          [this.orgId, params.order_date],
        );
        const monthTotal = (afterResult.rows[0] as { total: string }).total;

        return {
          order,
          currency,
          salesThreshold,
          month: params.order_date.slice(0, 7),
          monthTotalBefore,
          monthTotal,
        };
      } catch (error) {
        if (error instanceof OrderValidationError) throw error;
        const dbError = error as { code?: string; constraint?: string; column?: string };
        if (dbError.code === '23505' && dbError.constraint === 'orders_org_id_source_ref_key') {
          throw new OrderValidationError(
            `source_ref "${sourceRef}" is already used by another order in this company. ` +
              'Choose a different reference.',
          );
        }
        if (dbError.code === '23503' || (dbError.code === '23502' && dbError.column === 'unit_price')) {
          throw new OrderValidationError(
            'A customer or product in this order no longer exists in this company. ' +
              'Re-check the ids with get_sales_summary and try again.',
          );
        }
        if (dbError.code === '23514' && dbError.constraint === 'orders_note_length') {
          throw new OrderValidationError('An order note can be at most 500 characters.');
        }
        throw error;
      }
    });
  }

  async describeSchema() {
    return this.forTenant(async (client) => {
      const { rows } = await client.query(
        `SELECT
           table_schema,
           table_name,
           column_name,
           data_type,
           is_nullable
         FROM information_schema.columns
         WHERE table_schema IN ('public', 'staging')
           AND table_name != '_migrations'
         ORDER BY table_schema, table_name, ordinal_position`,
      );
      return rows;
    });
  }

  async compareDesigns(comparison: DesignComparison) {
    return this.forTenant(async (client) => {
      switch (comparison) {
        case 'customer_city_consistency': {
          // Show customers with multiple cities in flat data vs normalized (one city per customer)
          const flat = await client.query(
            `SELECT DISTINCT customer_name, customer_email, customer_city
             FROM staging.flat_sales
             WHERE org_id = $1
             ORDER BY customer_email, customer_city`,
            [this.orgId],
          );
          const normalized = await client.query(
            `SELECT name, email, city
             FROM public.customers
             WHERE org_id = $1
             ORDER BY email`,
            [this.orgId],
          );
          return {
            flat_data: flat.rows,
            normalized_data: normalized.rows,
            explanation:
              'Flat data may show the same customer with different cities across orders. Normalized data enforces one city per customer (the most recent).',
          };
        }

        case 'product_category_consistency': {
          // Show products with multiple categories in flat data vs normalized (one category per product)
          const flat = await client.query(
            `SELECT DISTINCT product_name, category
             FROM staging.flat_sales
             WHERE org_id = $1 AND category IS NOT NULL
             ORDER BY product_name, category`,
            [this.orgId],
          );
          const normalized = await client.query(
            `SELECT p.name, c.name as category
             FROM public.products p
             JOIN public.categories c ON p.org_id = c.org_id AND p.category_id = c.category_id
             WHERE p.org_id = $1
             ORDER BY p.name`,
            [this.orgId],
          );
          return {
            flat_data: flat.rows,
            normalized_data: normalized.rows,
            explanation:
              'Flat data may show the same product in different categories. Normalized data enforces one category per product.',
          };
        }

        case 'price_consistency': {
          // Show products with varying prices in order items vs current price in normalized
          const historical = await client.query(
            `SELECT DISTINCT l.product_name, l.unit_price
             FROM staging.order_lines_2nf l
             WHERE l.org_id = $1
             ORDER BY l.product_name, l.unit_price`,
            [this.orgId],
          );
          const current = await client.query(
            `SELECT name, current_price
             FROM public.products
             WHERE org_id = $1
             ORDER BY name`,
            [this.orgId],
          );
          return {
            historical_prices: historical.rows,
            current_prices: current.rows,
            explanation:
              'Order items preserve historical prices (what was charged at order time). Product table stores current price. This is intentional: unit_price on order_items is a copy for historical accuracy.',
          };
        }

        default:
          throw new Error(`Unknown comparison: ${comparison}`);
      }
    });
  }
}
