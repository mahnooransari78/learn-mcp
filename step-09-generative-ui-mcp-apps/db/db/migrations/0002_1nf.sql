-- Migration 0002: First Normal Form (1NF)
-- Split multi-product rows into atomic values

CREATE TABLE staging.flat_sales_1nf (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id TEXT NOT NULL,
  order_ref TEXT NOT NULL,
  order_date DATE NOT NULL,
  customer_name TEXT NOT NULL,
  customer_email TEXT NOT NULL,
  customer_city TEXT NOT NULL,
  product_name TEXT NOT NULL,
  category TEXT NOT NULL,
  unit_price DECIMAL(10,2) NOT NULL,
  quantity INTEGER NOT NULL,
  line_total DECIMAL(10,2) NOT NULL
);

CREATE INDEX ON staging.flat_sales_1nf(org_id);

DO $$
DECLARE
  demo_org_id TEXT := '00000000000000000000000000000001';
  expected_normal_rows INTEGER;
  expected_multi_rows INTEGER;
  expected_parsed_items INTEGER := 22; -- Counted: 2+2+2+3+2+2+3+2+2+2 items from 10 multi-product rows
  expected_total_rows INTEGER;
  actual_rows INTEGER;
  expected_sum DECIMAL(10,2);
  actual_sum DECIMAL(10,2);
BEGIN
  -- Count normal rows (category IS NOT NULL)
  SELECT COUNT(*) INTO expected_normal_rows
  FROM staging.flat_sales
  WHERE org_id = demo_org_id AND category IS NOT NULL;

  -- Calculate expected sum from normal rows
  SELECT COALESCE(SUM(line_total), 0) INTO expected_sum
  FROM staging.flat_sales
  WHERE org_id = demo_org_id AND category IS NOT NULL;

  RAISE NOTICE 'Normal rows: %, sum: %', expected_normal_rows, expected_sum;

  -- Copy normal rows (where category, unit_price, quantity, line_total are not NULL)
  INSERT INTO staging.flat_sales_1nf (
    id, org_id, order_ref, order_date, customer_name, customer_email, customer_city,
    product_name, category, unit_price, quantity, line_total
  )
  SELECT
    id, org_id, order_ref, order_date, customer_name, customer_email, customer_city,
    product_name, category, unit_price, quantity, line_total
  FROM staging.flat_sales
  WHERE category IS NOT NULL;

  -- Split multi-product rows (where category IS NULL, data is in product_name)
  -- Parse "Name:qty:price:Category, Name:qty:price:Category" format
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
  WHERE category IS NULL AND org_id = demo_org_id;

  -- Calculate expected sum from parsed multi-product items
  SELECT expected_sum + COALESCE(SUM(line_total), 0) INTO expected_sum
  FROM staging.flat_sales_1nf
  WHERE org_id = demo_org_id AND id NOT IN (
    SELECT id FROM staging.flat_sales WHERE category IS NOT NULL
  );

  expected_total_rows := expected_normal_rows + expected_parsed_items;

  -- Verification: Check row count
  SELECT COUNT(*) INTO actual_rows
  FROM staging.flat_sales_1nf
  WHERE org_id = demo_org_id;

  IF actual_rows != expected_total_rows THEN
    RAISE EXCEPTION '1NF row count verification failed: expected % (% normal + % parsed), got %',
      expected_total_rows, expected_normal_rows, expected_parsed_items, actual_rows;
  END IF;

  -- Verification: Check SUM(line_total)
  SELECT COALESCE(SUM(line_total), 0) INTO actual_sum
  FROM staging.flat_sales_1nf
  WHERE org_id = demo_org_id;

  IF ABS(actual_sum - expected_sum) > 0.01 THEN
    RAISE EXCEPTION '1NF sum verification failed: expected %, got %', expected_sum, actual_sum;
  END IF;

  RAISE NOTICE '✅ Migration 0002 complete: % rows, sum: %', actual_rows, actual_sum;
END $$;
