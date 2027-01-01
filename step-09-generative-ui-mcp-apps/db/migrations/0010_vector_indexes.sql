-- Migration 0010: HNSW vector indexes for semantic search.
--
-- Migration 0008 already created the HNSW index on policy_passages.embedding, so this
-- migration is numbered 0010 (0009 is the product descriptions migration) and keeps the
-- policy index idempotent while adding the missing product index.
--
-- HNSW (Hierarchical Navigable Small World) is pgvector's recommended approximate
-- nearest-neighbour index. It is created for cosine distance, matching the `<=>`
-- operator used by src/search.ts.
--
-- At this step's size (tens of rows per company) PostgreSQL still chooses a sequential
-- scan plus sort. The index starts to matter as a company's passage or product set grows
-- into the tens of thousands of rows; see NOTES.md for the measurements and estimates.

-- Policy passages: already present from migration 0008. IF NOT EXISTS keeps this
-- migration safe on both existing databases and fresh branches.
CREATE INDEX IF NOT EXISTS policy_passages_embedding_idx
  ON public.policy_passages
  USING hnsw (embedding vector_cosine_ops);

-- Products: the description_embedding column was added in migration 0008, but no vector
-- index exists yet. Products are scoped by org_id, so the query filters on that column
-- before ordering by cosine distance.
CREATE INDEX IF NOT EXISTS products_description_embedding_idx
  ON public.products
  USING hnsw (description_embedding vector_cosine_ops);

-- Prove the migration did what it says. A fresh branch must fail here, not in production.
DO $$
DECLARE
  index_count INTEGER;
BEGIN
  SELECT COUNT(*) INTO index_count
  FROM pg_indexes
  WHERE schemaname = 'public'
    AND indexname IN (
      'policy_passages_embedding_idx',
      'products_description_embedding_idx'
    )
    AND indexdef LIKE '%USING hnsw%'
    AND indexdef LIKE '%vector_cosine_ops%';

  IF index_count <> 2 THEN
    RAISE EXCEPTION
      'Expected 2 HNSW cosine indexes, found %. Check policy_passages.embedding and products.description_embedding.',
      index_count;
  END IF;

  RAISE NOTICE '✅ Migration 0010 complete: HNSW cosine indexes are in place';
END $$;
