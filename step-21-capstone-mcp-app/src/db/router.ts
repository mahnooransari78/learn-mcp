// The company database router. Stockroom Inventory uses shared Neon tables protected by
// row-level security, so every company reaches the same Neon branch through the shared
// Hyperdrive binding. Tool code only sees the resolved connection string and orgId.
//
// Routing is fail-closed: a missing Hyperdrive binding and a missing local fallback is an
// error, never a silent connection to some other database.

export interface TenantRoute {
  orgId: string;
  /** Resolved connection string for the company database. */
  connectionString: string;
}

export interface HyperdriveBinding {
  connectionString?: string;
}

export interface TenantRouteEnv {
  HYPERDRIVE?: HyperdriveBinding;
  APP_DATABASE_URL?: string;
}

export class TenantRoutingError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "TenantRoutingError";
  }
}

export function resolveTenantRoute(env: TenantRouteEnv, orgId: string): TenantRoute {
  // DATABASE_URL (owner, BYPASSRLS) is deliberately never used here.
  const connectionString = env.HYPERDRIVE?.connectionString ?? env.APP_DATABASE_URL;
  if (!connectionString) {
    throw new TenantRoutingError(
      "No database connection for the company database. " +
        "Bind HYPERDRIVE (Hyperdrive) or set APP_DATABASE_URL for local use.",
    );
  }
  return { orgId, connectionString };
}

export async function routeTenant(orgId: string, env: TenantRouteEnv): Promise<TenantRoute> {
  return resolveTenantRoute(env, orgId);
}
