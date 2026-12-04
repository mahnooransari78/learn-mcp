import { neon } from '@neondatabase/serverless';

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

export class SalesStore {
  private sql: ReturnType<typeof neon>;
  private orgId: string;

  constructor(databaseUrl: string, orgId: string) {
    this.sql = neon(databaseUrl);
    this.orgId = orgId;
  }

  async answerBusinessQuestion(question: BusinessQuestion, params: QueryParams = {}) {
    const limit = Math.min(params.limit || 10, 1000); // Hard cap at 1000

    switch (question) {
      case 'monthly_revenue':
        return this.sql`
          SELECT
            TO_CHAR(o.order_date, 'YYYY-MM') as month,
            COUNT(DISTINCT o.order_id) as order_count,
            SUM(oi.line_total) as revenue
          FROM public.orders o
          JOIN public.order_items oi ON o.org_id = oi.org_id AND o.order_id = oi.order_id
          WHERE o.org_id = ${this.orgId}
          GROUP BY TO_CHAR(o.order_date, 'YYYY-MM')
          ORDER BY month DESC
          LIMIT ${limit}
        `;

      case 'top_products':
        return this.sql`
          SELECT
            p.name,
            COUNT(*) as order_count,
            SUM(oi.quantity) as total_quantity,
            SUM(oi.line_total) as total_revenue
          FROM public.order_items oi
          JOIN public.products p ON oi.org_id = p.org_id AND oi.product_id = p.product_id
          WHERE oi.org_id = ${this.orgId}
          GROUP BY p.product_id, p.name
          ORDER BY total_revenue DESC
          LIMIT ${limit}
        `;

      case 'best_customers':
        return this.sql`
          SELECT
            c.name,
            c.email,
            COUNT(DISTINCT o.order_id) as order_count,
            SUM(oi.line_total) as total_spent
          FROM public.customers c
          JOIN public.orders o ON c.org_id = o.org_id AND c.customer_id = o.customer_id
          JOIN public.order_items oi ON o.org_id = oi.org_id AND o.order_id = oi.order_id
          WHERE c.org_id = ${this.orgId}
          GROUP BY c.customer_id, c.name, c.email
          ORDER BY total_spent DESC
          LIMIT ${limit}
        `;

      case 'category_breakdown':
        return this.sql`
          SELECT
            cat.name as category,
            COUNT(DISTINCT oi.order_id) as order_count,
            SUM(oi.quantity) as items_sold,
            SUM(oi.line_total) as revenue
          FROM public.order_items oi
          JOIN public.products p ON oi.org_id = p.org_id AND oi.product_id = p.product_id
          JOIN public.categories cat ON p.org_id = cat.org_id AND p.category_id = cat.category_id
          WHERE oi.org_id = ${this.orgId}
          GROUP BY cat.category_id, cat.name
          ORDER BY revenue DESC
          LIMIT ${limit}
        `;

      case 'recent_orders':
        return this.sql`
          SELECT
            o.order_date,
            o.source_ref,
            c.name as customer_name,
            COUNT(*) as line_count,
            SUM(oi.line_total) as total
          FROM public.orders o
          JOIN public.customers c ON o.org_id = c.org_id AND o.customer_id = c.customer_id
          JOIN public.order_items oi ON o.org_id = oi.org_id AND o.order_id = oi.order_id
          WHERE o.org_id = ${this.orgId}
          GROUP BY o.order_id, o.order_date, o.source_ref, c.name
          ORDER BY o.order_date DESC
          LIMIT ${limit}
        `;

      case 'customer_purchase_history':
        return this.sql`
          SELECT
            c.name,
            c.email,
            o.order_date,
            o.source_ref,
            SUM(oi.line_total) as order_total
          FROM public.customers c
          JOIN public.orders o ON c.org_id = o.org_id AND c.customer_id = o.customer_id
          JOIN public.order_items oi ON o.org_id = oi.org_id AND o.order_id = oi.order_id
          WHERE c.org_id = ${this.orgId}
          GROUP BY c.customer_id, c.name, c.email, o.order_id, o.order_date, o.source_ref
          ORDER BY o.order_date DESC
          LIMIT ${limit}
        `;

      case 'avg_order_value':
        return this.sql`
          SELECT
            COUNT(DISTINCT o.order_id) as order_count,
            SUM(oi.line_total) as total_revenue,
            AVG(order_totals.order_total) as avg_order_value
          FROM public.orders o
          JOIN public.order_items oi ON o.org_id = oi.org_id AND o.order_id = oi.order_id
          JOIN (
            SELECT org_id, order_id, SUM(line_total) as order_total
            FROM public.order_items
            WHERE org_id = ${this.orgId}
            GROUP BY org_id, order_id
          ) order_totals ON o.org_id = order_totals.org_id AND o.order_id = order_totals.order_id
          WHERE o.org_id = ${this.orgId}
        `;

      case 'product_sales_count':
        return this.sql`
          SELECT
            p.name,
            cat.name as category,
            COUNT(DISTINCT oi.order_id) as times_ordered,
            SUM(oi.quantity) as total_quantity
          FROM public.products p
          JOIN public.categories cat ON p.org_id = cat.org_id AND p.category_id = cat.category_id
          LEFT JOIN public.order_items oi ON p.org_id = oi.org_id AND p.product_id = oi.product_id
          WHERE p.org_id = ${this.orgId}
          GROUP BY p.product_id, p.name, cat.name
          ORDER BY times_ordered DESC
          LIMIT ${limit}
        `;

      case 'orders_by_month':
        return this.sql`
          SELECT
            TO_CHAR(order_date, 'YYYY-MM') as month,
            COUNT(*) as order_count
          FROM public.orders
          WHERE org_id = ${this.orgId}
          GROUP BY TO_CHAR(order_date, 'YYYY-MM')
          ORDER BY month DESC
          LIMIT ${limit}
        `;

      case 'customer_count':
        return this.sql`
          SELECT COUNT(*) as customer_count
          FROM public.customers
          WHERE org_id = ${this.orgId}
        `;

      default:
        throw new Error(`Unknown question: ${question}`);
    }
  }

  async describeSchema() {
    return this.sql`
      SELECT
        table_schema,
        table_name,
        column_name,
        data_type,
        is_nullable
      FROM information_schema.columns
      WHERE table_schema IN ('public', 'staging')
        AND table_name != '_migrations'
      ORDER BY table_schema, table_name, ordinal_position
    `;
  }

  async compareDesigns(comparison: DesignComparison) {
    switch (comparison) {
      case 'customer_city_consistency':
        // Show customers with multiple cities in flat data vs normalized (one city per customer)
        return {
          flat_data: await this.sql`
            SELECT DISTINCT customer_name, customer_email, customer_city
            FROM staging.flat_sales
            WHERE org_id = ${this.orgId}
            ORDER BY customer_email, customer_city
          `,
          normalized_data: await this.sql`
            SELECT name, email, city
            FROM public.customers
            WHERE org_id = ${this.orgId}
            ORDER BY email
          `,
          explanation: 'Flat data may show the same customer with different cities across orders. Normalized data enforces one city per customer (the most recent).'
        };

      case 'product_category_consistency':
        // Show products with multiple categories in flat data vs normalized (one category per product)
        return {
          flat_data: await this.sql`
            SELECT DISTINCT product_name, category
            FROM staging.flat_sales
            WHERE org_id = ${this.orgId} AND category IS NOT NULL
            ORDER BY product_name, category
          `,
          normalized_data: await this.sql`
            SELECT p.name, c.name as category
            FROM public.products p
            JOIN public.categories c ON p.org_id = c.org_id AND p.category_id = c.category_id
            WHERE p.org_id = ${this.orgId}
            ORDER BY p.name
          `,
          explanation: 'Flat data may show the same product in different categories. Normalized data enforces one category per product.'
        };

      case 'price_consistency':
        // Show products with varying prices in order items vs current price in normalized
        return {
          historical_prices: await this.sql`
            SELECT DISTINCT l.product_name, l.unit_price
            FROM staging.order_lines_2nf l
            WHERE l.org_id = ${this.orgId}
            ORDER BY l.product_name, l.unit_price
          `,
          current_prices: await this.sql`
            SELECT name, current_price
            FROM public.products
            WHERE org_id = ${this.orgId}
            ORDER BY name
          `,
          explanation: 'Order items preserve historical prices (what was charged at order time). Product table stores current price. This is intentional: unit_price on order_items is a copy for historical accuracy.'
        };

      default:
        throw new Error(`Unknown comparison: ${comparison}`);
    }
  }
}
