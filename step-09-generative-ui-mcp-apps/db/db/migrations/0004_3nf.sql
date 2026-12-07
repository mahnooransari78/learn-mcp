-- Migration 0004: Third Normal Form (3NF)
-- Create normalized public schema tables

CREATE TABLE public.categories (
  org_id TEXT NOT NULL,
  category_id UUID NOT NULL DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (org_id, category_id),
  UNIQUE (org_id, name)
);
CREATE INDEX ON public.categories(org_id);

CREATE TABLE public.customers (
  org_id TEXT NOT NULL,
  customer_id UUID NOT NULL DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  city TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (org_id, customer_id),
  UNIQUE (org_id, email)
);
CREATE INDEX ON public.customers(org_id);

CREATE TABLE public.products (
  org_id TEXT NOT NULL,
  product_id UUID NOT NULL DEFAULT gen_random_uuid(),
  category_id UUID NOT NULL,
  name TEXT NOT NULL,
  current_price DECIMAL(10,2) NOT NULL CHECK (current_price >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (org_id, product_id),
  FOREIGN KEY (org_id, category_id) REFERENCES public.categories(org_id, category_id),
  UNIQUE (org_id, name)
);
CREATE INDEX ON public.products(org_id);
CREATE INDEX ON public.products(org_id, category_id);

CREATE TABLE public.orders (
  org_id TEXT NOT NULL,
  order_id UUID NOT NULL DEFAULT gen_random_uuid(),
  customer_id UUID NOT NULL,
  order_date DATE NOT NULL,
  source_ref TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (org_id, order_id),
  FOREIGN KEY (org_id, customer_id) REFERENCES public.customers(org_id, customer_id),
  UNIQUE (org_id, source_ref)
);
CREATE INDEX ON public.orders(org_id);
CREATE INDEX ON public.orders(org_id, customer_id);
CREATE INDEX ON public.orders(org_id, order_date);

CREATE TABLE public.order_items (
  org_id TEXT NOT NULL,
  order_id UUID NOT NULL,
  line_number INTEGER NOT NULL,
  product_id UUID NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  unit_price DECIMAL(10,2) NOT NULL CHECK (unit_price >= 0),
  line_total DECIMAL(10,2) GENERATED ALWAYS AS (quantity * unit_price) STORED,
  PRIMARY KEY (org_id, order_id, line_number),
  FOREIGN KEY (org_id, order_id) REFERENCES public.orders(org_id, order_id) ON DELETE CASCADE,
  FOREIGN KEY (org_id, product_id) REFERENCES public.products(org_id, product_id)
);
CREATE INDEX ON public.order_items(org_id);
CREATE INDEX ON public.order_items(org_id, order_id);
CREATE INDEX ON public.order_items(org_id, product_id);

DO $$
DECLARE
  demo_org_id TEXT := '00000000000000000000000000000001';
  expected_order_items_count INTEGER := 272;
  expected_orders_count INTEGER := 260;
  expected_sum DECIMAL(10,2) := 76471.70;
  expected_customers_count INTEGER;
  actual_order_items_count INTEGER;
  actual_orders_count INTEGER;
  actual_customers_count INTEGER;
  actual_sum DECIMAL(10,2);
BEGIN
  -- Count distinct customers in flat_sales
  SELECT COUNT(DISTINCT customer_email) INTO expected_customers_count
  FROM staging.flat_sales
  WHERE org_id = demo_org_id;

  RAISE NOTICE 'Expected: % customers, % orders, % order items',
    expected_customers_count, expected_orders_count, expected_order_items_count;

  -- 1. Extract distinct categories
  INSERT INTO public.categories (org_id, name)
  SELECT DISTINCT org_id, category
  FROM staging.order_lines_2nf
  WHERE org_id = demo_org_id
  ORDER BY org_id, category
  ON CONFLICT (org_id, name) DO NOTHING;

  -- 2. Extract distinct customers, resolving city conflicts by latest order_date
  INSERT INTO public.customers (org_id, name, email, city)
  SELECT DISTINCT ON (org_id, customer_email)
    org_id, customer_name, customer_email, customer_city
  FROM staging.orders_2nf
  WHERE org_id = demo_org_id
  ORDER BY org_id, customer_email, order_date DESC
  ON CONFLICT (org_id, email) DO NOTHING;

  -- 3. Extract distinct products, resolving price/category conflicts by latest order
  INSERT INTO public.products (org_id, category_id, name, current_price)
  SELECT DISTINCT ON (l.org_id, l.product_name)
    l.org_id,
    c.category_id,
    l.product_name,
    l.unit_price
  FROM staging.order_lines_2nf l
  JOIN staging.orders_2nf o ON l.org_id = o.org_id AND l.order_id = o.order_id
  JOIN public.categories c ON l.org_id = c.org_id AND l.category = c.name
  WHERE l.org_id = demo_org_id
  ORDER BY l.org_id, l.product_name, o.order_date DESC
  ON CONFLICT (org_id, name) DO NOTHING;

  -- 4. Convert staging orders to public orders (source_ref = order_ref)
  INSERT INTO public.orders (org_id, customer_id, order_date, source_ref)
  SELECT
    o.org_id,
    c.customer_id,
    o.order_date,
    o.order_ref AS source_ref
  FROM staging.orders_2nf o
  JOIN public.customers c ON o.org_id = c.org_id AND o.customer_email = c.email
  WHERE o.org_id = demo_org_id
  ON CONFLICT (org_id, source_ref) DO NOTHING;

  -- 5. Convert staging order lines to public order_items
  -- line_number from ROW_NUMBER() per (org_id, order_id)
  INSERT INTO public.order_items (org_id, order_id, line_number, product_id, quantity, unit_price)
  SELECT
    l.org_id,
    po.order_id,
    ROW_NUMBER() OVER (PARTITION BY l.org_id, po.order_id ORDER BY l.line_number) AS line_number,
    p.product_id,
    l.quantity,
    l.unit_price
  FROM staging.order_lines_2nf l
  JOIN staging.orders_2nf so ON l.org_id = so.org_id AND l.order_id = so.order_id
  JOIN public.orders po ON so.org_id = po.org_id AND so.order_ref = po.source_ref
  JOIN public.products p ON l.org_id = p.org_id AND l.product_name = p.name
  WHERE l.org_id = demo_org_id;

  -- Verification: Check customers count
  SELECT COUNT(*) INTO actual_customers_count
  FROM public.customers
  WHERE org_id = demo_org_id;

  IF actual_customers_count != expected_customers_count THEN
    RAISE EXCEPTION '3NF customers count verification failed: expected %, got %',
      expected_customers_count, actual_customers_count;
  END IF;

  -- Verification: Check orders count
  SELECT COUNT(*) INTO actual_orders_count
  FROM public.orders
  WHERE org_id = demo_org_id;

  IF actual_orders_count != expected_orders_count THEN
    RAISE EXCEPTION '3NF orders count verification failed: expected %, got %',
      expected_orders_count, actual_orders_count;
  END IF;

  -- Verification: Check order_items count
  SELECT COUNT(*) INTO actual_order_items_count
  FROM public.order_items
  WHERE org_id = demo_org_id;

  IF actual_order_items_count != expected_order_items_count THEN
    RAISE EXCEPTION '3NF order_items count verification failed: expected %, got %',
      expected_order_items_count, actual_order_items_count;
  END IF;

  -- Verification: Check SUM(line_total)
  SELECT COALESCE(SUM(line_total), 0) INTO actual_sum
  FROM public.order_items
  WHERE org_id = demo_org_id;

  IF ABS(actual_sum - expected_sum) > 0.01 THEN
    RAISE EXCEPTION '3NF sum verification failed: expected %, got %', expected_sum, actual_sum;
  END IF;

  RAISE NOTICE '✅ Migration 0004 complete: % customers, % orders, % items, sum: %',
    actual_customers_count, actual_orders_count, actual_order_items_count, actual_sum;
END $$;
