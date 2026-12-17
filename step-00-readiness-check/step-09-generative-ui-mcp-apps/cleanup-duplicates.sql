-- Remove duplicate staging rows for org 10000000-0000-0000-0000-000000000003
-- This org was seeded twice and has 520 staging.flat_sales rows instead of 260

BEGIN;

-- Keep only the first occurrence of each order_ref, delete the rest
DELETE FROM staging.flat_sales
WHERE org_id = '10000000-0000-0000-0000-000000000003'
  AND id NOT IN (
    SELECT MIN(id)
    FROM staging.flat_sales
    WHERE org_id = '10000000-0000-0000-0000-000000000003'
    GROUP BY order_ref
  );

-- Clean up 1NF table - keep only first occurrence of each (order_ref, product_name)
DELETE FROM staging.flat_sales_1nf
WHERE org_id = '10000000-0000-0000-0000-000000000003'
  AND id NOT IN (
    SELECT MIN(id)
    FROM staging.flat_sales_1nf
    WHERE org_id = '10000000-0000-0000-0000-000000000003'
    GROUP BY order_ref, product_name
  );

-- Clean up 2NF order_lines - keep only first set per order
DELETE FROM staging.order_lines_2nf
WHERE org_id = '10000000-0000-0000-0000-000000000003'
  AND (org_id, order_id, line_number) NOT IN (
    SELECT org_id, MIN(order_id), line_number
    FROM staging.order_lines_2nf
    WHERE org_id = '10000000-0000-0000-0000-000000000003'
    GROUP BY org_id, line_number
  );

-- Clean up 2NF orders - unique constraint handles this, but remove any extras
DELETE FROM staging.orders_2nf
WHERE org_id = '10000000-0000-0000-0000-000000000003'
  AND order_id NOT IN (
    SELECT MIN(order_id)
    FROM staging.orders_2nf
    WHERE org_id = '10000000-0000-0000-0000-000000000003'
    GROUP BY order_ref
  );

-- Verify counts
SELECT
  (SELECT COUNT(*) FROM staging.flat_sales WHERE org_id = '10000000-0000-0000-0000-000000000003') as flat_sales,
  (SELECT COUNT(*) FROM staging.flat_sales_1nf WHERE org_id = '10000000-0000-0000-0000-000000000003') as flat_sales_1nf,
  (SELECT COUNT(*) FROM staging.orders_2nf WHERE org_id = '10000000-0000-0000-0000-000000000003') as orders_2nf,
  (SELECT COUNT(*) FROM staging.order_lines_2nf WHERE org_id = '10000000-0000-0000-0000-000000000003') as order_lines_2nf;

-- Should show: flat_sales=260, flat_sales_1nf=272, orders_2nf=260, order_lines_2nf=272

COMMIT;
