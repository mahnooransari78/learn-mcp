-- Migration 0008: Semantic search with pgvector.
--
-- Book lessons 19.13 (retrieval from zero), 19.14 (pgvector in depth), 19.15 (cite or abstain)
-- and 19.16 (measuring retrieval). Passages, embeddings, cosine distance, the threshold, and a
-- fixed question set that fails the build when retrieval gets worse.

-- Enable the vector extension for storing embeddings.
CREATE EXTENSION IF NOT EXISTS vector;

-- The policies name the connector role, so fail with a clear message instead of a
-- confusing "role does not exist" halfway through the migration.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_connector') THEN
    RAISE EXCEPTION 'Role app_connector is missing. Run "npm run db:connector" first.';
  END IF;
END $$;

-- Policy documents: authoritative sources each company uploads.
-- One row per document, with its title and file path.
CREATE TABLE public.policy_documents (
  org_id text NOT NULL,
  document_id text NOT NULL,
  title text NOT NULL,
  file text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, document_id)
);

-- Policy passages: one row per rule, split from each document.
-- Each passage stores its content, line numbers (for citation), and embedding.
-- The embedding is a 1,024-dimensional vector from bge-m3 on Workers AI.
CREATE TABLE public.policy_passages (
  org_id text NOT NULL,
  document_id text NOT NULL,
  passage_id text NOT NULL,
  line_start integer NOT NULL,
  line_end integer NOT NULL,
  content text NOT NULL,
  embedding vector(1024) NOT NULL,
  embedding_model text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, passage_id),
  FOREIGN KEY (org_id, document_id)
    REFERENCES public.policy_documents(org_id, document_id)
    ON DELETE CASCADE
);

-- Vector index for fast nearest-neighbour search by cosine distance.
-- HNSW (Hierarchical Navigable Small World) is pgvector's recommended index.
-- The index activates when the table grows large; small tables scan all rows.
CREATE INDEX policy_passages_embedding_idx
  ON public.policy_passages
  USING hnsw (embedding vector_cosine_ops);

-- Index for filtering passages by company and document.
CREATE INDEX policy_passages_org_document_idx
  ON public.policy_passages (org_id, document_id);

-- Add embedding column to products for search by meaning ("something for cold storage").
-- Nullable because existing products don't have embeddings yet.
ALTER TABLE public.products
  ADD COLUMN description_embedding vector(1024),
  ADD COLUMN embedding_model text;

-- Grant privileges to app_connector for the new tables.
-- The connector needs SELECT, INSERT, UPDATE, DELETE for normal operations.
GRANT SELECT, INSERT, UPDATE, DELETE ON public.policy_documents TO app_connector;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.policy_passages TO app_connector;

-- Force row-level security on the new tables, following step 6's pattern.
-- USING hides other companies' rows from SELECT, UPDATE and DELETE.
-- WITH CHECK refuses an INSERT or UPDATE that would write another company's row.
-- current_setting('app.tenant_id', true) is NULL when no company is set, and NULL never
-- matches, so the table fails closed instead of showing everything.
DO $$
DECLARE
  target_table TEXT;
BEGIN
  FOREACH target_table IN ARRAY ARRAY[
    'public.policy_documents',
    'public.policy_passages'
  ]::text[]
  LOOP
    EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', target_table);
    EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', target_table);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %s', target_table);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %s
         FOR ALL
         TO app_connector
         USING (org_id = current_setting(''app.tenant_id'', true))
         WITH CHECK (org_id = current_setting(''app.tenant_id'', true))',
      target_table
    );
  END LOOP;
END $$;

-- Revoke TRUNCATE from both roles, as row-level security does not apply to it.
REVOKE TRUNCATE ON public.policy_documents FROM app_connector, CURRENT_USER;
REVOKE TRUNCATE ON public.policy_passages FROM app_connector, CURRENT_USER;

-- Prove the migration did what it says. A fresh branch must fail here, not in production.
DO $$
DECLARE
  bad_table TEXT;
BEGIN
  -- Check that policy_documents and policy_passages have forced RLS.
  SELECT string_agg(format('%I.%I', n.nspname, c.relname), ', ')
  INTO bad_table
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relname IN ('policy_documents', 'policy_passages')
    AND NOT (c.relrowsecurity AND c.relforcerowsecurity);

  IF bad_table IS NOT NULL THEN
    RAISE EXCEPTION 'These semantic search tables are not forced RLS: %', bad_table;
  END IF;

  -- Check that the connector cannot TRUNCATE the new tables.
  SELECT string_agg(format('%I.%I', n.nspname, c.relname), ', ')
  INTO bad_table
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relname IN ('policy_documents', 'policy_passages')
    AND (
      has_table_privilege('app_connector', c.oid, 'TRUNCATE')
      OR has_table_privilege(current_user, c.oid, 'TRUNCATE')
    );

  IF bad_table IS NOT NULL THEN
    RAISE EXCEPTION 'TRUNCATE is still allowed on semantic search tables: %', bad_table;
  END IF;
END $$;
