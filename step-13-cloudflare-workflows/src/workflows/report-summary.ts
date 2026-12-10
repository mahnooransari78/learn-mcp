// The maths behind a sales report, kept free of databases and Workers APIs.
//
// Each page of orders is turned into a compact PageTotals object inside one Workflow step,
// and the pages are merged by a later step. Both functions are pure: the same rows always
// produce the same totals, in the same order, which is what makes the steps that call them
// safe to retry and to replay after a crash.
//
// Money is carried as integer cents. Postgres returns DECIMAL values as strings, and
// adding strings (or floating point pounds) loses pennies; adding whole cents cannot.

export interface PageOrderRow {
  order_id: string;
  order_date: string; // YYYY-MM-DD
  customer_id: string;
  customer_name: string;
  customer_email: string;
}

export interface PageLineRow {
  order_id: string;
  product_id: string;
  product_name: string;
  quantity: number;
  line_total_cents: number;
}

export interface MonthTotal {
  month: string; // YYYY-MM
  orders: number;
  revenue_cents: number;
}

export interface ProductTotal {
  product_id: string;
  name: string;
  orders: number;
  quantity: number;
  revenue_cents: number;
}

export interface CustomerTotal {
  customer_id: string;
  name: string;
  email: string;
  orders: number;
  revenue_cents: number;
}

// What one page step returns and saves. It is small: counts and per-group totals, never
// the order rows themselves.
export interface PageTotals {
  orders_done: number;
  months: MonthTotal[];
  products: ProductTotal[];
  customers: CustomerTotal[];
}

// What the model reads when the report is ready. Money is formatted once, here, so the
// stored summary and the tool output never disagree about rounding.
export interface ReportSummary {
  year: number;
  pages: number;
  orders: number;
  revenue: string;
  months: { month: string; orders: number; revenue: string }[];
  top_products: { product_id: string; name: string; orders: number; quantity: number; revenue: string }[];
  top_customers: { customer_id: string; name: string; email: string; orders: number; revenue: string }[];
  product_count: number;
  customer_count: number;
}

export const TOP_N = 25;

// Groups one page of orders and their lines by month, product and customer.
//
// An order with no lines still counts as an order for its customer and its month, with
// zero revenue, because a gap in a report is a fact worth showing rather than hiding.
export function aggregatePage(orders: PageOrderRow[], lines: PageLineRow[]): PageTotals {
  const ordersOnPage = new Map<string, PageOrderRow>();
  for (const order of orders) ordersOnPage.set(order.order_id, order);

  const centsByOrder = new Map<string, number>();
  const ordersByProduct = new Map<string, Set<string>>();
  const products = new Map<string, ProductTotal>();

  for (const line of lines) {
    // A line whose order is not on this page cannot happen with the page query, but a
    // stray one must be ignored rather than inventing a month or a customer for it.
    if (!ordersOnPage.has(line.order_id)) continue;

    centsByOrder.set(line.order_id, (centsByOrder.get(line.order_id) ?? 0) + line.line_total_cents);

    const product = products.get(line.product_id) ?? {
      product_id: line.product_id,
      name: line.product_name,
      orders: 0,
      quantity: 0,
      revenue_cents: 0,
    };
    product.quantity += line.quantity;
    product.revenue_cents += line.line_total_cents;
    products.set(line.product_id, product);

    const orderIds = ordersByProduct.get(line.product_id) ?? new Set<string>();
    orderIds.add(line.order_id);
    ordersByProduct.set(line.product_id, orderIds);
  }

  for (const [productId, product] of products) {
    product.orders = ordersByProduct.get(productId)?.size ?? 0;
  }

  const months = new Map<string, MonthTotal>();
  const customers = new Map<string, CustomerTotal>();

  for (const order of orders) {
    const cents = centsByOrder.get(order.order_id) ?? 0;

    const monthKey = order.order_date.slice(0, 7);
    const month = months.get(monthKey) ?? { month: monthKey, orders: 0, revenue_cents: 0 };
    month.orders += 1;
    month.revenue_cents += cents;
    months.set(monthKey, month);

    const customer = customers.get(order.customer_id) ?? {
      customer_id: order.customer_id,
      name: order.customer_name,
      email: order.customer_email,
      orders: 0,
      revenue_cents: 0,
    };
    customer.orders += 1;
    customer.revenue_cents += cents;
    customers.set(order.customer_id, customer);
  }

  return {
    orders_done: orders.length,
    months: [...months.values()].sort((a, b) => compareText(a.month, b.month)),
    products: sortByRevenue([...products.values()], (product) => product.product_id),
    customers: sortByRevenue([...customers.values()], (customer) => customer.customer_id),
  };
}

// Adds the page totals together. The year's twelve months are seeded, so a month with no
// orders still appears in the report instead of vanishing.
export function mergePages(pages: PageTotals[], year: number): ReportSummary {
  const months = new Map<string, MonthTotal>();
  for (let month = 1; month <= 12; month += 1) {
    const key = `${year}-${String(month).padStart(2, "0")}`;
    months.set(key, { month: key, orders: 0, revenue_cents: 0 });
  }

  const products = new Map<string, ProductTotal>();
  const customers = new Map<string, CustomerTotal>();
  let orders = 0;

  for (const page of pages) {
    orders += page.orders_done;

    for (const month of page.months) {
      const bucket = months.get(month.month);
      // The page query only reads the requested year. If a page ever reported another
      // month, dropping it is safer than quietly widening the report's year.
      if (!bucket) continue;
      bucket.orders += month.orders;
      bucket.revenue_cents += month.revenue_cents;
    }

    for (const product of page.products) {
      const existing = products.get(product.product_id);
      if (existing) {
        existing.orders += product.orders;
        existing.quantity += product.quantity;
        existing.revenue_cents += product.revenue_cents;
      } else {
        products.set(product.product_id, { ...product });
      }
    }

    for (const customer of page.customers) {
      const existing = customers.get(customer.customer_id);
      if (existing) {
        existing.orders += customer.orders;
        existing.revenue_cents += customer.revenue_cents;
      } else {
        customers.set(customer.customer_id, { ...customer });
      }
    }
  }

  const revenueCents = [...months.values()].reduce((sum, month) => sum + month.revenue_cents, 0);

  const topProducts = sortByRevenue([...products.values()], (product) => product.product_id).slice(0, TOP_N);
  const topCustomers = sortByRevenue([...customers.values()], (customer) => customer.customer_id).slice(0, TOP_N);

  return {
    year,
    pages: pages.length,
    orders,
    revenue: formatCents(revenueCents),
    months: [...months.values()]
      .sort((a, b) => compareText(a.month, b.month))
      .map((month) => ({
        month: month.month,
        orders: month.orders,
        revenue: formatCents(month.revenue_cents),
      })),
    top_products: topProducts.map((product) => ({
      product_id: product.product_id,
      name: product.name,
      orders: product.orders,
      quantity: product.quantity,
      revenue: formatCents(product.revenue_cents),
    })),
    top_customers: topCustomers.map((customer) => ({
      customer_id: customer.customer_id,
      name: customer.name,
      email: customer.email,
      orders: customer.orders,
      revenue: formatCents(customer.revenue_cents),
    })),
    product_count: products.size,
    customer_count: customers.size,
  };
}

// Highest revenue first, then name, then id. The extra keys make the order stable when two
// groups have the same revenue, so a retried step produces exactly the same list.
function sortByRevenue<T extends { revenue_cents: number; name: string }>(
  rows: T[],
  idOf: (row: T) => string,
): T[] {
  return rows.sort((a, b) => {
    if (a.revenue_cents !== b.revenue_cents) return b.revenue_cents - a.revenue_cents;
    const byName = compareText(a.name, b.name);
    if (byName !== 0) return byName;
    return compareText(idOf(a), idOf(b));
  });
}

// Plain code-unit comparison rather than localeCompare, so Node and workerd sort alike.
function compareText(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

export function formatCents(cents: number): string {
  return (cents / 100).toFixed(2);
}
