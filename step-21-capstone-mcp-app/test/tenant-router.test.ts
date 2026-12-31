import assert from "node:assert/strict";
import { test } from "node:test";
import {
  resolveTenantRoute,
  routeTenant,
  TenantRoutingError,
  type TenantRouteEnv,
} from "../src/db/router.js";

// The tenant router resolves one company's database connection. Stockroom Inventory uses
// shared Neon tables protected by row-level security, so every company reaches the same
// step-21 branch through Hyperdrive (or, locally, APP_DATABASE_URL). Routing is fail-closed:
// a missing connection throws instead of silently falling back to some other database.

test("a company routes through the shared Hyperdrive binding when one is present", async () => {
  const env: TenantRouteEnv = {
    HYPERDRIVE: { connectionString: "postgresql://hyperdrive.example/step21" },
    APP_DATABASE_URL: "postgresql://local.example/step21",
  };
  const route = await routeTenant("org_test", env);
  assert.equal(route.orgId, "org_test");
  assert.equal(route.connectionString, "postgresql://hyperdrive.example/step21");
});

test("local development falls back to APP_DATABASE_URL when Hyperdrive has no connection", async () => {
  const route = resolveTenantRoute(
    { APP_DATABASE_URL: "postgresql://local.example/step21" },
    "org_test",
  );
  assert.equal(route.orgId, "org_test");
  assert.equal(route.connectionString, "postgresql://local.example/step21");
});

test("a missing connection throws instead of guessing a database", () => {
  assert.throws(
    () => resolveTenantRoute({}, "org_test"),
    (error: unknown) =>
      error instanceof TenantRoutingError && /No database connection/.test(error.message),
  );
  assert.throws(
    () => resolveTenantRoute({ HYPERDRIVE: {}, APP_DATABASE_URL: "" }, "org_test"),
    TenantRoutingError,
  );
});
