-- SQL to reset the Neon dev branch before rerunning migrations
-- This drops all public tables, the staging schema, and the migrations tracking table

BEGIN;

-- Drop public tables in dependency order (order_items references orders, orders references customers, etc.)
DROP TABLE IF EXISTS public.order_items CASCADE;
DROP TABLE IF EXISTS public.orders CASCADE;
DROP TABLE IF EXISTS public.products CASCADE;
DROP TABLE IF EXISTS public.customers CASCADE;
DROP TABLE IF EXISTS public.categories CASCADE;

-- Drop the migrations tracking table
DROP TABLE IF EXISTS public._migrations CASCADE;

-- Drop the entire staging schema with all its tables
DROP SCHEMA IF EXISTS staging CASCADE;

COMMIT;

-- After running this, execute: npm run migrate
-- Expected counts after migration:
--   Org 1 (00000000000000000000000000000001): 260 orders / 272 items / 76471.70
--   Org 2 (00000000000000000000000000000002): 25 orders / 30 items / 5499.55
