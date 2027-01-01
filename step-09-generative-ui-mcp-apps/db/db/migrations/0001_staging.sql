-- Migration 0001: Create staging schema and flat_sales table with seed data
-- This table intentionally has anomalies to demonstrate normalization

CREATE SCHEMA IF NOT EXISTS staging;

CREATE TABLE staging.flat_sales (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id TEXT NOT NULL,
  order_ref TEXT NOT NULL,
  order_date DATE NOT NULL,
  customer_name TEXT NOT NULL,
  customer_email TEXT NOT NULL,
  customer_city TEXT NOT NULL,
  product_name TEXT NOT NULL,
  category TEXT,
  unit_price DECIMAL(10,2),
  quantity INTEGER,
  line_total DECIMAL(10,2)
);

CREATE INDEX ON staging.flat_sales(org_id);

-- Demo org ID (32-character string matching Better Auth format)
DO $$
DECLARE
  demo_org_id TEXT := '00000000000000000000000000000001';
  expected_rows INTEGER := 260;
  actual_rows INTEGER;
  day_num INTEGER;
  customer_idx INTEGER;
  product_idx INTEGER;
  customers TEXT[] := ARRAY[
    'Alice Johnson:alice@example.com:Boston',
    'Bob Smith:bob@example.com:Chicago',
    'Carol Davis:carol@example.com:Seattle',
    'David Wilson:david@example.com:Portland',
    'Eve Martinez:eve@example.com:Denver'
  ];
  products TEXT[] := ARRAY[
    'Laptop:Electronics:999.99',
    'Mouse:Electronics:29.99',
    'Keyboard:Electronics:79.99',
    'Monitor:Electronics:349.99',
    'Webcam:Electronics:129.99',
    'Desk Chair:Office:299.99',
    'Desk Lamp:Office:49.99',
    'Notebook:Office:12.99',
    'Pen Set:Office:19.99',
    'Stapler:Office:14.99',
    'Coffee Maker:Home:89.99',
    'Blender:Home:59.99',
    'Toaster:Home:39.99',
    'Microwave:Home:149.99',
    'Vacuum:Home:249.99'
  ];
  cust_parts TEXT[];
  prod_parts TEXT[];
  customer_name TEXT;
  customer_email TEXT;
  customer_city TEXT;
  product_name TEXT;
  product_category TEXT;
  product_price DECIMAL(10,2);
  qty INTEGER;
BEGIN
  -- Generate ~250 normal rows over 12 months
  FOR day_num IN 1..250 LOOP
    customer_idx := (day_num % 5) + 1;
    product_idx := (day_num % 15) + 1;

    cust_parts := string_to_array(customers[customer_idx], ':');
    customer_name := cust_parts[1];
    customer_email := cust_parts[2];
    customer_city := cust_parts[3];

    -- Alice moves from Boston to Cambridge after day 100
    IF customer_name = 'Alice Johnson' AND day_num > 100 THEN
      customer_city := 'Cambridge';
    END IF;

    prod_parts := string_to_array(products[product_idx], ':');
    product_name := prod_parts[1];
    product_category := prod_parts[2];
    product_price := prod_parts[3]::DECIMAL(10,2);

    qty := ((day_num % 3) + 1);

    INSERT INTO staging.flat_sales (
      org_id, order_ref, order_date, customer_name, customer_email, customer_city,
      product_name, category, unit_price, quantity, line_total
    ) VALUES (
      demo_org_id,
      '2024-' || LPAD((day_num % 12 + 1)::TEXT, 2, '0') || '-' || LPAD(((day_num / 12)::INTEGER + 1)::TEXT, 3, '0'),
      '2024-01-01'::DATE + (day_num || ' days')::INTERVAL,
      customer_name,
      customer_email,
      customer_city,
      product_name,
      product_category,
      product_price,
      qty,
      product_price * qty
    );
  END LOOP;

  -- Insert 10 multi-product rows (category, unit_price, quantity, line_total are NULL)
  -- Format: "ProductName:qty:price:Category, ProductName:qty:price:Category"
  INSERT INTO staging.flat_sales (org_id, order_ref, order_date, customer_name, customer_email, customer_city, product_name, category, unit_price, quantity, line_total) VALUES
  (demo_org_id, '2024-01-01-999', '2024-01-15', 'Alice Johnson', 'alice@example.com', 'Boston', 'Laptop:1:999.99:Electronics, Mouse:2:29.99:Electronics', NULL, NULL, NULL, NULL),
  (demo_org_id, '2024-02-01-999', '2024-02-20', 'Bob Smith', 'bob@example.com', 'Chicago', 'Keyboard:1:79.99:Electronics, USB Hub:1:29.99:Electronics', NULL, NULL, NULL, NULL),
  (demo_org_id, '2024-03-01-999', '2024-03-18', 'Carol Davis', 'carol@example.com', 'Seattle', 'Coffee Maker:1:89.99:Home, Toaster:1:39.99:Home', NULL, NULL, NULL, NULL),
  (demo_org_id, '2024-04-01-999', '2024-04-22', 'David Wilson', 'david@example.com', 'Portland', 'Monitor:1:349.99:Electronics, Webcam:1:129.99:Electronics, Mouse:1:29.99:Electronics', NULL, NULL, NULL, NULL),
  (demo_org_id, '2024-05-01-999', '2024-05-10', 'Eve Martinez', 'eve@example.com', 'Denver', 'Desk Chair:1:299.99:Office, Desk Lamp:2:49.99:Office', NULL, NULL, NULL, NULL),
  (demo_org_id, '2024-06-01-999', '2024-06-15', 'Alice Johnson', 'alice@example.com', 'Cambridge', 'Tablet:1:499.99:Electronics, Headphones:1:199.99:Electronics', NULL, NULL, NULL, NULL),
  (demo_org_id, '2024-07-01-999', '2024-07-20', 'Bob Smith', 'bob@example.com', 'Chicago', 'Notebook:5:12.99:Office, Pen Set:2:19.99:Office, Stapler:1:14.99:Office', NULL, NULL, NULL, NULL),
  (demo_org_id, '2024-08-01-999', '2024-08-25', 'Carol Davis', 'carol@example.com', 'Seattle', 'Blender:1:59.99:Home, Microwave:1:149.99:Home', NULL, NULL, NULL, NULL),
  (demo_org_id, '2024-09-01-999', '2024-09-12', 'David Wilson', 'david@example.com', 'Portland', 'Vacuum:1:249.99:Home, Air Fryer:1:129.99:Home', NULL, NULL, NULL, NULL),
  (demo_org_id, '2024-10-01-999', '2024-10-30', 'Eve Martinez', 'eve@example.com', 'Denver', 'Whiteboard:1:89.99:Office, Calculator:2:24.99:Office', NULL, NULL, NULL, NULL);

  -- Verification: Check expected row count
  SELECT COUNT(*) INTO actual_rows FROM staging.flat_sales WHERE org_id = demo_org_id;

  IF actual_rows != expected_rows THEN
    RAISE EXCEPTION 'Seed data verification failed: expected % rows, got %', expected_rows, actual_rows;
  END IF;

  RAISE NOTICE '✅ Migration 0001 complete: % rows inserted for demo org', actual_rows;
END $$;
