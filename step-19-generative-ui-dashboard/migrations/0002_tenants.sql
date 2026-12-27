-- Tenants catalog. The router uses this to pick the right database for a company.
-- tier: shared = shared Hyperdrive/RLS database; dedicated = company's own Hyperdrive/database.
-- database_binding: the Wrangler Hyperdrive binding name to use (e.g. HYPERDRIVE, HYPERDRIVE_ENTERPRISE).
CREATE TABLE IF NOT EXISTS tenants (
  org_id TEXT PRIMARY KEY NOT NULL,
  tier TEXT NOT NULL DEFAULT 'shared' CHECK (tier IN ('shared', 'dedicated')),
  database_binding TEXT NOT NULL DEFAULT 'HYPERDRIVE',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_tenants_tier ON tenants(tier);
