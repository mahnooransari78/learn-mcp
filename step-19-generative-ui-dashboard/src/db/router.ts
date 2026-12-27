import type { TenantTier } from '../tenant';
import { withSpan } from '../telemetry';
import { safeErrorDetails } from '../tools/errors';

// One-company router. It resolves the verified company to the right Neon database
// (shared tier -> shared Hyperdrive; dedicated tier -> that company's Hyperdrive).
// Tool code only sees the resolved connection string and orgId; it never knows the tier.
//
// Routing is fail-closed. A company with no routing row uses the shared database (the
// default for existing and newly created companies), but a D1 failure, a row with an
// unknown tier, or a binding that does not match the tier is an error. It must never be
// mistaken for "shared", because that would put a dedicated-tier company's data in the
// shared database or quietly drop the enterprise isolation guarantee.

export interface TenantRoute {
  orgId: string;
  tier: TenantTier;
  /** Wrangler Hyperdrive binding name (e.g. HYPERDRIVE, HYPERDRIVE_ENTERPRISE). */
  databaseBinding: string;
  /** Resolved connection string for this tenant's database. */
  connectionString: string;
}

export interface HyperdriveBinding {
  connectionString?: string;
}

export interface TenantRouteEnv {
  DB: D1Database;
  HYPERDRIVE?: HyperdriveBinding;
  HYPERDRIVE_ENTERPRISE?: HyperdriveBinding;
  APP_DATABASE_URL?: string;
  ENTERPRISE_APP_DATABASE_URL?: string;
}

export class TenantRoutingError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'TenantRoutingError';
  }
}

// Local/dev fallback when Hyperdrive bindings are absent (Wrangler local or tests).
// The enterprise secret is deliberately not allowed to fall back to APP_DATABASE_URL:
// a dedicated-tier company must never reach the shared database through a missing secret.
function fallbackForBinding(binding: string, env: TenantRouteEnv): string | undefined {
  if (binding === 'HYPERDRIVE_ENTERPRISE') return env.ENTERPRISE_APP_DATABASE_URL;
  if (binding === 'HYPERDRIVE') return env.APP_DATABASE_URL;
  return undefined;
}

function bindingFromEnv(binding: string, env: TenantRouteEnv): string | undefined {
  if (binding === 'HYPERDRIVE') return env.HYPERDRIVE?.connectionString ?? fallbackForBinding(binding, env);
  if (binding === 'HYPERDRIVE_ENTERPRISE') {
    return env.HYPERDRIVE_ENTERPRISE?.connectionString ?? fallbackForBinding(binding, env);
  }
  return undefined;
}

export interface TenantRecord {
  org_id: string;
  tier: TenantTier;
  database_binding: string;
}

export function normalizeTier(value: unknown): TenantTier {
  if (value === 'shared' || value === 'dedicated') return value;
  throw new TenantRoutingError(
    `Unknown tenant tier ${JSON.stringify(value)}. Refusing to guess a database route.`,
  );
}

export function normalizeBinding(value: unknown, tier: TenantTier): string {
  const expected = tier === 'dedicated' ? 'HYPERDRIVE_ENTERPRISE' : 'HYPERDRIVE';
  if (value !== expected) {
    throw new TenantRoutingError(
      `Tenant binding ${JSON.stringify(value)} is not valid for tier ${tier}; expected ${expected}.`,
    );
  }
  return expected;
}

/**
 * Look up the tenant's routing record in D1 (control plane).
 *
 * A company with no row in `tenants` uses the shared tier. That is the documented default
 * and keeps existing companies working. A failure to read D1 or an unexpected row value
 * throws: the router never falls back to the shared database on error.
 */
export async function lookupTenantRoute(db: D1Database, orgId: string): Promise<TenantRecord> {
  let row: { org_id: string; tier: string; database_binding: string } | null;
  try {
    row = await db
      .prepare('SELECT org_id, tier, database_binding FROM tenants WHERE org_id = ? LIMIT 1')
      .bind(orgId)
      .first<{ org_id: string; tier: string; database_binding: string }>();
  } catch (error) {
    console.error('tenant_route.lookup_failed', {
      operation: 'tenant.route',
      orgId,
      ...safeErrorDetails(error),
    });
    throw new TenantRoutingError(
      `Tenant routing lookup failed for company ${orgId}. Refusing to fall back to the shared database.`,
      { cause: error },
    );
  }

  if (!row) {
    return { org_id: orgId, tier: 'shared', database_binding: 'HYPERDRIVE' };
  }
  if (row.org_id !== orgId) {
    throw new TenantRoutingError(
      `Tenant routing record for company ${orgId} has a mismatched org_id. Refusing to route.`,
    );
  }

  const tier = normalizeTier(row.tier);
  return {
    org_id: orgId,
    tier,
    database_binding: normalizeBinding(row.database_binding, tier),
  };
}

export function resolveTenantRoute(record: TenantRecord, env: TenantRouteEnv): TenantRoute {
  const connectionString = bindingFromEnv(record.database_binding, env);
  if (!connectionString) {
    const fallbackVar =
      record.database_binding === 'HYPERDRIVE_ENTERPRISE'
        ? 'ENTERPRISE_APP_DATABASE_URL'
        : 'APP_DATABASE_URL';
    throw new TenantRoutingError(
      `No database connection for tenant binding ${record.database_binding}. ` +
        `Bind ${record.database_binding} (Hyperdrive) or set ${fallbackVar} for local use.`,
    );
  }
  const route: TenantRoute = {
    orgId: record.org_id,
    tier: record.tier,
    databaseBinding: record.database_binding,
    connectionString,
  };
  // Observability only (no secrets): confirms which DB binding each company reached.
  console.info('tenant_route', { orgId: route.orgId, tier: route.tier, databaseBinding: route.databaseBinding });
  return route;
}

/**
 * Full resolution: look up the tenant, then pick the right connection.
 * The control plane lives in D1.
 */
export async function routeTenant(orgId: string, env: TenantRouteEnv): Promise<TenantRoute> {
  // A span around the control-plane lookup, so a trace shows the D1 read that picked the
  // company's database before the Neon transaction span begins.
  return withSpan(
    'db.route',
    async () => {
      const record = await lookupTenantRoute(env.DB, orgId);
      return resolveTenantRoute(record, env);
    },
    { 'db.system': 'cloudflare_d1', 'org.id': orgId.slice(0, 128) },
  );
}
