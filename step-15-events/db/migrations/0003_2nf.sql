-- Migration 0003: Second Normal Form (2NF)
-- Separate order headers from line items

CREATE TABLE staging.orders_2nf (
  org_id TEXT NOT NULL,
  order_id UUID NOT NULL DEFAULT gen_random_uuid(),
  order_ref TEXT NOT NULL,
  order_date DATE NOT NULL,
  customer_name TEXT NOT NULL,
  customer_email TEXT NOT NULL,
  customer_city TEXT NOT NULL,
  PRIMARY KEY (org_id, order_id),
  UNIQUE (org_id, order_ref)
);

CREATE INDEX ON staging.orders_2nf(org_id);

CREATE TABLE staging.order_lines_2nf (
  org_id TEXT NOT NULL,
  order_id UUID NOT NULL,
  line_number INTEGER NOT NULL,
  product_name TEXT NOT NULL,
  category TEXT NOT NULL,
  unit_price DECIMAL(10,2) NOT NULL,
  quantity INTEGER NOT NULL,
  line_total DECIMAL(10,2) NOT NULL,
  PRIMARY KEY (org_id, order_id, line_number),
  FOREIGN KEY (org_id, order_id) REFERENCES staging.orders_2nf(org_id, order_id)
);

CREATE INDEX ON staging.order_lines_2nf(org_id);

DO $$
DECLARE
  demo_org_id TEXT := '00000000000000000000000000000001';
  expected_line_count INTEGER;
  expected_sum DECIMAL(10,2);
  actual_line_count INTEGER;
  actual_sum DECIMAL(10,2);
BEGIN
  -- Get expected values from flat_sales_1nf
  SELECT COUNT(*), COALESCE(SUM(line_total), 0)
  INTO expected_line_count, expected_sum
  FROM staging.flat_sales_1nf
  WHERE org_id = demo_org_id;

  RAISE NOTICE 'Expected lines: %, sum: %', expected_line_count, expected_sum;

  -- Group by (org_id, order_ref) to create orders
  -- Note: seed data ensures one order_ref never has different customer details
  INSERT INTO staging.orders_2nf (org_id, order_ref, order_date, customer_name, customer_email, customer_city)
  SELECT DISTINCT org_id, order_ref, order_date, customer_name, customer_email, customer_city
  FROM staging.flat_sales_1nf
  WHERE org_id = demo_org_id
  ORDER BY org_id, order_ref;

  -- Insert order lines with line numbers
  -- Join on order_ref to link back to orders
  INSERT INTO staging.order_lines_2nf (
    org_id, order_id, line_number, product_name, category, unit_price, quantity, line_total
  )
  SELECT
    o.org_id,
    o.order_id,
    ROW_NUMBER() OVER (PARTITION BY o.org_id, o.order_id ORDER BY f.id) AS line_number,
    f.product_name,
    f.category,
    f.unit_price,
    f.quantity,
    f.line_total
  FROM staging.flat_sales_1nf f
  JOIN staging.orders_2nf o ON f.org_id = o.org_id AND f.order_ref = o.order_ref
  WHERE f.org_id = demo_org_id;

  -- Verification: Check row count
  SELECT COUNT(*) INTO actual_line_count
  FROM staging.order_lines_2nf
  WHERE org_id = demo_org_id;

  IF actual_line_count != expected_line_count THEN
    RAISE EXCEPTION '2NF row count verification failed: expected %, got %',
      expected_line_count, actual_line_count;
  END IF;

  -- Verification: Check SUM(line_total)
  SELECT COALESCE(SUM(line_total), 0) INTO actual_sum
  FROM staging.order_lines_2nf
  WHERE org_id = demo_org_id;

  IF ABS(actual_sum - expected_sum) > 0.01 THEN
    RAISE EXCEPTION '2NF sum verification failed: expected %, got %', expected_sum, actual_sum;
  END IF;

  RAISE NOTICE '✅ Migration 0003 complete: % order lines, sum: %', actual_line_count, actual_sum;
END $$;
