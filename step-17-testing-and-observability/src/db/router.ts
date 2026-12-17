import type { TenantTier } from '../tenant';
import { withSpan } from '../telemetry';

// One-company router. It resolves the verified company to the right Neon database
// (shared tier -> shared Hyperdrive; dedicated tier -> that company's Hyperdrive).
// Tool code only sees the resolved connection string and orgId; it never knows the tier.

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

// Local/dev fallback when Hyperdrive bindings are absent (Wrangler local or tests).
function fallbackForBinding(binding: string, env: TenantRouteEnv): string | undefined {
  if (binding === 'HYPERDRIVE_ENTERPRISE') return env.ENTERPRISE_APP_DATABASE_URL ?? env.APP_DATABASE_URL;
  return env.APP_DATABASE_URL;
}

function bindingFromEnv(binding: string, env: TenantRouteEnv): string | undefined {
  if (binding === 'HYPERDRIVE') return env.HYPERDRIVE?.connectionString ?? fallbackForBinding(binding, env);
  if (binding === 'HYPERDRIVE_ENTERPRISE') return env.HYPERDRIVE_ENTERPRISE?.connectionString ?? fallbackForBinding(binding, env);
  return undefined;
}

export interface TenantRecord {
  org_id: string;
  tier: TenantTier;
  database_binding: string;
}

export function normalizeTier(value: unknown): TenantTier {
  return value === 'dedicated' ? 'dedicated' : 'shared';
}

export function normalizeBinding(value: unknown, tier: TenantTier): string {
  if (typeof value === 'string' && /^[A-Z0-9_]{1,64}$/.test(value)) return value;
  return tier === 'dedicated' ? 'HYPERDRIVE_ENTERPRISE' : 'HYPERDRIVE';
}

/**
 * Look up the tenant's routing record in D1 (control plane).
 * Unknown tenants default to the shared tier. This keeps tool code tier-agnostic.
 */
export async function lookupTenantRoute(db: D1Database, orgId: string): Promise<TenantRecord> {
  try {
    const row = await db
      .prepare('SELECT org_id, tier, database_binding FROM tenants WHERE org_id = ? LIMIT 1')
      .bind(orgId)
      .first<{ org_id: string; tier: string; database_binding: string }>();
    const tier = normalizeTier(row?.tier);
    return {
      org_id: orgId,
      tier,
      database_binding: normalizeBinding(row?.database_binding, tier),
    };
  } catch {
    // If the tenants table is missing (e.g. migrations not applied yet), default to shared.
    return { org_id: orgId, tier: 'shared', database_binding: 'HYPERDRIVE' };
  }
}

export function resolveTenantRoute(record: TenantRecord, env: TenantRouteEnv): TenantRoute {
  const connectionString = bindingFromEnv(record.database_binding, env);
  if (!connectionString) {
    throw new Error(
      `No database connection for tenant binding ${record.database_binding}. ` +
        `Bind ${record.database_binding} (Hyperdrive) or set the matching APP_DATABASE_URL for local use.`,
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

