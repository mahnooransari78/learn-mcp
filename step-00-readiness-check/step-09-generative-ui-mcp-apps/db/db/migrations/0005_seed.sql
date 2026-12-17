-- Migration 0005: Seed second demo organization for tenant isolation testing
-- Org 2 must follow the same transformation path as Org 1: flat_sales → 1NF → 2NF → public

DO $$
DECLARE
  demo_org_2 TEXT := '00000000000000000000000000000002';
  expected_flat_rows INTEGER := 25;
  expected_1nf_rows INTEGER := 30; -- 20 normal + 10 from splitting 5 multi-product rows (2 items each)
  expected_orders INTEGER := 25; -- 20 normal orders + 5 multi-product orders
  expected_items INTEGER := 30; -- 20 + 10
  expected_sum DECIMAL(10,2) := 5499.55;
  actual_flat_rows INTEGER;
  actual_1nf_rows INTEGER;
  actual_orders INTEGER;
  actual_items INTEGER;
  actual_sum DECIMAL(10,2);
BEGIN
  -- Insert into staging.flat_sales for second org
  INSERT INTO staging.flat_sales (org_id, order_ref, order_date, customer_name, customer_email, customer_city, product_name, category, unit_price, quantity, line_total) VALUES
  -- Frank's orders
  (demo_org_2, '2024-Q2-001', '2024-04-01', 'Frank Miller', 'frank@demo.com', 'Austin', 'Laptop', 'Electronics', 1099.99, 1, 1099.99),
  (demo_org_2, '2024-Q2-002', '2024-04-05', 'Frank Miller', 'frank@demo.com', 'Austin', 'Mouse', 'Electronics', 24.99, 2, 49.98),
  (demo_org_2, '2024-Q2-003', '2024-04-10', 'Frank Miller', 'frank@demo.com', 'Austin', 'Keyboard', 'Electronics', 69.99, 1, 69.99),
  -- Grace's orders
  (demo_org_2, '2024-Q2-004', '2024-04-12', 'Grace Lee', 'grace@demo.com', 'Miami', 'Desk Chair', 'Office', 349.99, 1, 349.99),
  (demo_org_2, '2024-Q2-005', '2024-04-15', 'Grace Lee', 'grace@demo.com', 'Miami', 'Desk Lamp', 'Office', 59.99, 1, 59.99),
  (demo_org_2, '2024-Q2-006', '2024-04-20', 'Grace Lee', 'grace@demo.com', 'Miami', 'Notebook', 'Office', 9.99, 10, 99.90),
  -- Henry's orders
  (demo_org_2, '2024-Q2-007', '2024-04-22', 'Henry Wong', 'henry@demo.com', 'Phoenix', 'Coffee Maker', 'Home', 79.99, 1, 79.99),
  (demo_org_2, '2024-Q2-008', '2024-04-25', 'Henry Wong', 'henry@demo.com', 'Phoenix', 'Blender', 'Home', 49.99, 1, 49.99),
  (demo_org_2, '2024-Q2-009', '2024-04-28', 'Henry Wong', 'henry@demo.com', 'Phoenix', 'Toaster', 'Home', 34.99, 1, 34.99),
  -- Iris's orders
  (demo_org_2, '2024-Q2-010', '2024-05-01', 'Iris Chen', 'iris@demo.com', 'Dallas', 'Monitor', 'Electronics', 299.99, 1, 299.99),
  (demo_org_2, '2024-Q2-011', '2024-05-05', 'Iris Chen', 'iris@demo.com', 'Dallas', 'Webcam', 'Electronics', 99.99, 1, 99.99),
  (demo_org_2, '2024-Q2-012', '2024-05-10', 'Iris Chen', 'iris@demo.com', 'Dallas', 'Headphones', 'Electronics', 149.99, 1, 149.99),
  -- Jack's orders
  (demo_org_2, '2024-Q2-013', '2024-05-12', 'Jack Brown', 'jack@demo.com', 'Atlanta', 'Stapler', 'Office', 12.99, 3, 38.97),
  (demo_org_2, '2024-Q2-014', '2024-05-15', 'Jack Brown', 'jack@demo.com', 'Atlanta', 'Pen Set', 'Office', 15.99, 2, 31.98),
  (demo_org_2, '2024-Q2-015', '2024-05-18', 'Jack Brown', 'jack@demo.com', 'Atlanta', 'Whiteboard', 'Office', 79.99, 1, 79.99),
  (demo_org_2, '2024-Q2-016', '2024-05-20', 'Frank Miller', 'frank@demo.com', 'Austin', 'USB Hub', 'Electronics', 19.99, 2, 39.98),
  (demo_org_2, '2024-Q2-017', '2024-05-22', 'Grace Lee', 'grace@demo.com', 'Miami', 'File Cabinet', 'Office', 189.99, 1, 189.99),
  (demo_org_2, '2024-Q2-018', '2024-05-25', 'Henry Wong', 'henry@demo.com', 'Phoenix', 'Microwave', 'Home', 139.99, 1, 139.99),
  (demo_org_2, '2024-Q2-019', '2024-05-28', 'Iris Chen', 'iris@demo.com', 'Dallas', 'Tablet', 'Electronics', 399.99, 1, 399.99),
  (demo_org_2, '2024-Q2-020', '2024-06-01', 'Jack Brown', 'jack@demo.com', 'Atlanta', 'Calculator', 'Office', 19.99, 2, 39.98),
  -- Multi-product rows (5 rows, 2 items each = 10 items, totaling 2093.90)
  (demo_org_2, '2024-Q2-021', '2024-06-05', 'Frank Miller', 'frank@demo.com', 'Austin', 'Laptop:1:1099.99:Electronics, Mouse:1:24.99:Electronics', NULL, NULL, NULL, NULL),
  (demo_org_2, '2024-Q2-022', '2024-06-10', 'Grace Lee', 'grace@demo.com', 'Miami', 'Desk Chair:1:349.99:Office, Desk Lamp:1:59.99:Office', NULL, NULL, NULL, NULL),
  (demo_org_2, '2024-Q2-023', '2024-06-15', 'Henry Wong', 'henry@demo.com', 'Phoenix', 'Coffee Maker:1:79.99:Home, Blender:1:49.99:Home', NULL, NULL, NULL, NULL),
  (demo_org_2, '2024-Q2-024', '2024-06-20', 'Iris Chen', 'iris@demo.com', 'Dallas', 'Monitor:1:299.99:Electronics, Webcam:1:99.99:Electronics', NULL, NULL, NULL, NULL),
  (demo_org_2, '2024-Q2-025', '2024-06-25', 'Jack Brown', 'jack@demo.com', 'Atlanta', 'Stapler:1:12.99:Office, Pen Set:1:15.99:Office', NULL, NULL, NULL, NULL);

  -- Verify staging.flat_sales row count
  SELECT COUNT(*) INTO actual_flat_rows FROM staging.flat_sales WHERE org_id = demo_org_2;
  IF actual_flat_rows != expected_flat_rows THEN
    RAISE EXCEPTION 'Org 2 flat_sales failed: expected % rows, got %', expected_flat_rows, actual_flat_rows;
  END IF;

  -- Process through 1NF (copy normal rows)
  INSERT INTO staging.flat_sales_1nf (
    id, org_id, order_ref, order_date, customer_name, customer_email, customer_city,
    product_name, category, unit_price, quantity, line_total
  )
  SELECT
    id, org_id, order_ref, order_date, customer_name, customer_email, customer_city,
    product_name, category, unit_price, quantity, line_total
  FROM staging.flat_sales
  WHERE org_id = demo_org_2 AND category IS NOT NULL;

  -- Split multi-product rows
  INSERT INTO staging.flat_sales_1nf (
    org_id, order_ref, order_date, customer_name, customer_email, customer_city,
    product_name, category, unit_price, quantity, line_total
  )
  SELECT
    org_id, order_ref, order_date, customer_name, customer_email, customer_city,
    split_part(trim(product_part), ':', 1) AS product_name,
    split_part(trim(product_part), ':', 4) AS category,
    split_part(trim(product_part), ':', 3)::DECIMAL(10,2) AS unit_price,
    split_part(trim(product_part), ':', 2)::INTEGER AS quantity,
    (split_part(trim(product_part), ':', 2)::INTEGER * split_part(trim(product_part), ':', 3)::DECIMAL(10,2)) AS line_total
  FROM staging.flat_sales,
  LATERAL unnest(string_to_array(product_name, ',')) AS product_part
  WHERE org_id = demo_org_2 AND category IS NULL;

  SELECT COUNT(*) INTO actual_1nf_rows FROM staging.flat_sales_1nf WHERE org_id = demo_org_2;
  IF actual_1nf_rows != expected_1nf_rows THEN
    RAISE EXCEPTION 'Org 2 1NF failed: expected % rows, got %', expected_1nf_rows, actual_1nf_rows;
  END IF;

  -- Process through 2NF
  INSERT INTO staging.orders_2nf (org_id, order_ref, order_date, customer_name, customer_email, customer_city)
  SELECT DISTINCT org_id, order_ref, order_date, customer_name, customer_email, customer_city
  FROM staging.flat_sales_1nf
  WHERE org_id = demo_org_2
  ORDER BY org_id, order_ref;

  INSERT INTO staging.order_lines_2nf (
    org_id, order_id, line_number, product_name, category, unit_price, quantity, line_total
  )
  SELECT
    o.org_id, o.order_id,
    ROW_NUMBER() OVER (PARTITION BY o.org_id, o.order_id ORDER BY f.id) AS line_number,
    f.product_name, f.category, f.unit_price, f.quantity, f.line_total
  FROM staging.flat_sales_1nf f
  JOIN staging.orders_2nf o ON f.org_id = o.org_id AND f.order_ref = o.order_ref
  WHERE f.org_id = demo_org_2;

  -- Process into public tables (3NF)
  INSERT INTO public.categories (org_id, name)
  SELECT DISTINCT org_id, category
  FROM staging.order_lines_2nf
  WHERE org_id = demo_org_2
  ORDER BY org_id, category
  ON CONFLICT (org_id, name) DO NOTHING;

  INSERT INTO public.customers (org_id, name, email, city)
  SELECT DISTINCT ON (org_id, customer_email)
    org_id, customer_name, customer_email, customer_city
  FROM staging.orders_2nf
  WHERE org_id = demo_org_2
  ORDER BY org_id, customer_email, order_date DESC
  ON CONFLICT (org_id, email) DO NOTHING;

  INSERT INTO public.products (org_id, category_id, name, current_price)
  SELECT DISTINCT ON (l.org_id, l.product_name)
    l.org_id, c.category_id, l.product_name, l.unit_price
  FROM staging.order_lines_2nf l
  JOIN staging.orders_2nf o ON l.org_id = o.org_id AND l.order_id = o.order_id
  JOIN public.categories c ON l.org_id = c.org_id AND l.category = c.name
  WHERE l.org_id = demo_org_2
  ORDER BY l.org_id, l.product_name, o.order_date DESC
  ON CONFLICT (org_id, name) DO NOTHING;

  INSERT INTO public.orders (org_id, customer_id, order_date, source_ref)
  SELECT o.org_id, c.customer_id, o.order_date, o.order_ref AS source_ref
  FROM staging.orders_2nf o
  JOIN public.customers c ON o.org_id = c.org_id AND o.customer_email = c.email
  WHERE o.org_id = demo_org_2
  ON CONFLICT (org_id, source_ref) DO NOTHING;

  INSERT INTO public.order_items (org_id, order_id, line_number, product_id, quantity, unit_price)
  SELECT
    l.org_id, po.order_id,
    ROW_NUMBER() OVER (PARTITION BY l.org_id, po.order_id ORDER BY l.line_number) AS line_number,
    p.product_id, l.quantity, l.unit_price
  FROM staging.order_lines_2nf l
  JOIN staging.orders_2nf so ON l.org_id = so.org_id AND l.order_id = so.order_id
  JOIN public.orders po ON so.org_id = po.org_id AND so.order_ref = po.source_ref
  JOIN public.products p ON l.org_id = p.org_id AND l.product_name = p.name
  WHERE l.org_id = demo_org_2;

  -- Final verification
  SELECT COUNT(*) INTO actual_orders FROM public.orders WHERE org_id = demo_org_2;
  IF actual_orders != expected_orders THEN
    RAISE EXCEPTION 'Org 2 orders failed: expected %, got %', expected_orders, actual_orders;
  END IF;

  SELECT COUNT(*) INTO actual_items FROM public.order_items WHERE org_id = demo_org_2;
  IF actual_items != expected_items THEN
    RAISE EXCEPTION 'Org 2 order_items failed: expected %, got %', expected_items, actual_items;
  END IF;

  SELECT COALESCE(SUM(line_total), 0) INTO actual_sum FROM public.order_items WHERE org_id = demo_org_2;
  IF ABS(actual_sum - expected_sum) > 0.01 THEN
    RAISE EXCEPTION 'Org 2 sum failed: expected %, got %', expected_sum, actual_sum;
  END IF;

  RAISE NOTICE '✅ Migration 0005: Org 2 with % orders, % items, sum: %', actual_orders, actual_items, actual_sum;
END $$;
