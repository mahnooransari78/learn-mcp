-- Migration 0009: Add product descriptions for semantic search
--
-- Products need descriptions to generate embeddings. This migration adds the
-- description column and backfills synthetic descriptions for existing products.

-- Add description column (nullable initially for safe migration)
ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS description TEXT;

-- Backfill descriptions for existing products by combining name and category
-- Format: "ProductName - CategoryName product"
UPDATE public.products p
SET description = p.name || ' - ' || c.name || ' product'
FROM public.categories c
WHERE p.org_id = c.org_id
  AND p.category_id = c.category_id
  AND p.description IS NULL;

-- Make description NOT NULL now that all products have one
ALTER TABLE public.products
  ALTER COLUMN description SET NOT NULL;

-- Verify: Check that all products have descriptions
DO $$
DECLARE
  missing_count INTEGER;
BEGIN
  SELECT COUNT(*) INTO missing_count
  FROM public.products
  WHERE description IS NULL;

  IF missing_count > 0 THEN
    RAISE EXCEPTION '% products still have NULL descriptions', missing_count;
  END IF;

  RAISE NOTICE '✅ Migration 0009 complete: All products have descriptions';
END $$;
