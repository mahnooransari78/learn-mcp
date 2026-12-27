import assert from "node:assert/strict";
import { test } from "node:test";
import {
  lookupTenantRoute,
  normalizeBinding,
  normalizeTier,
  resolveTenantRoute,
  routeTenant,
  TenantRoutingError,
  type TenantRouteEnv,
} from "../src/db/router.js";

// The tenant router picks a company's database from the D1 control plane. These tests pin
// the fail-closed rule: a missing routing row may use the shared default, but a D1 error,
// an unknown tier, an unexpected binding, or a dedicated company with no enterprise
// connection must throw instead of silently routing to the shared database.

function fakeDb(result: {
  row?: { org_id: string; tier: string; database_binding: string } | null;
  error?: unknown;
}) {
  let sql = "";
  let bound: unknown[] = [];
  const db = {
    prepare(statement: string) {
      sql = statement;
      return {
        bind(...values: unknown[]) {
          bound = values;
          return {
            async first() {
              assert.match(sql, /FROM tenants WHERE org_id = \?/);
              assert.deepEqual(bound, ["org_test"]);
              if (result.error) throw result.error;
              return result.row ?? null;
            },
          };
        },
      };
    },
  };
  return db as unknown as D1Database;
}

function env(overrides: Partial<TenantRouteEnv> = {}): TenantRouteEnv {
  return {
    DB: fakeDb({}),
    APP_DATABASE_URL: "postgresql://shared.example/step18",
    ENTERPRISE_APP_DATABASE_URL: "postgresql://enterprise.example/step18",
    ...overrides,
  };
}

test("a company with no routing row uses the shared database", async () => {
  const record = await lookupTenantRoute(fakeDb({ row: null }), "org_test");
  assert.deepEqual(record, {
    org_id: "org_test",
    tier: "shared",
    database_binding: "HYPERDRIVE",
  });

  const route = await routeTenant("org_test", env());
  assert.equal(route.tier, "shared");
  assert.equal(route.databaseBinding, "HYPERDRIVE");
  assert.equal(route.connectionString, "postgresql://shared.example/step18");
});

test("a valid shared row routes through the shared binding", async () => {
  const db = fakeDb({
    row: { org_id: "org_test", tier: "shared", database_binding: "HYPERDRIVE" },
  });
  const record = await lookupTenantRoute(db, "org_test");
  assert.equal(record.tier, "shared");
  assert.equal(record.database_binding, "HYPERDRIVE");
});

test("a valid dedicated row routes through HYPERDRIVE_ENTERPRISE, not the shared secret", async () => {
  const db = fakeDb({
    row: { org_id: "org_test", tier: "dedicated", database_binding: "HYPERDRIVE_ENTERPRISE" },
  });
  const record = await lookupTenantRoute(db, "org_test");
  const route = resolveTenantRoute(record, env());
  assert.equal(route.tier, "dedicated");
  assert.equal(route.databaseBinding, "HYPERDRIVE_ENTERPRISE");
  assert.equal(route.connectionString, "postgresql://enterprise.example/step18");

  const viaBinding = resolveTenantRoute(record, {
    ...env(),
    ENTERPRISE_APP_DATABASE_URL: undefined,
    HYPERDRIVE_ENTERPRISE: { connectionString: "postgresql://bound.example/step18" },
  });
  assert.equal(viaBinding.connectionString, "postgresql://bound.example/step18");
});

test("a D1 failure throws and never falls back to shared", async () => {
  const db = fakeDb({ error: new Error("no such table: tenants") });
  await assert.rejects(
    () => lookupTenantRoute(db, "org_test"),
    (error: unknown) =>
      error instanceof TenantRoutingError &&
      /Refusing to fall back to the shared database/.test(error.message),
  );

  await assert.rejects(
    () => routeTenant("org_test", env({ DB: db })),
    (error: unknown) =>
      error instanceof TenantRoutingError && /refusing to fall back/i.test(error.message),
  );
});

test("an unknown or missing tier throws instead of defaulting to shared", () => {
  for (const value of ["enterprise", "", "SHARED", null, undefined, 1]) {
    assert.throws(
      () => normalizeTier(value),
      (error: unknown) => error instanceof TenantRoutingError && /Unknown tenant tier/.test(error.message),
      `tier ${JSON.stringify(value)} must be refused`,
    );
  }
  assert.equal(normalizeTier("shared"), "shared");
  assert.equal(normalizeTier("dedicated"), "dedicated");
});

test("a row whose tier and binding disagree throws instead of routing to shared", async () => {
  for (const row of [
    { org_id: "org_test", tier: "dedicated", database_binding: "HYPERDRIVE" },
    { org_id: "org_test", tier: "shared", database_binding: "HYPERDRIVE_ENTERPRISE" },
    { org_id: "org_test", tier: "dedicated", database_binding: "enterprise" },
    { org_id: "org_test", tier: "shared", database_binding: "" },
  ]) {
    await assert.rejects(
      () => lookupTenantRoute(fakeDb({ row }), "org_test"),
      (error: unknown) => error instanceof TenantRoutingError && /not valid for tier/.test(error.message),
      JSON.stringify(row),
    );
  }
  assert.throws(() => normalizeBinding("HYPERDRIVE", "dedicated"), TenantRoutingError);
  assert.throws(() => normalizeBinding("HYPERDRIVE_ENTERPRISE", "shared"), TenantRoutingError);
});

test("a dedicated company with no enterprise secret does not use APP_DATABASE_URL", () => {
  const record = {
    org_id: "org_test",
    tier: "dedicated" as const,
    database_binding: "HYPERDRIVE_ENTERPRISE",
  };
  assert.throws(
    () =>
      resolveTenantRoute(record, {
        DB: fakeDb({}),
        APP_DATABASE_URL: "postgresql://shared.example/step18",
        ENTERPRISE_APP_DATABASE_URL: undefined,
      }),
    (error: unknown) =>
      error instanceof TenantRoutingError &&
      /HYPERDRIVE_ENTERPRISE/.test(error.message) &&
      /ENTERPRISE_APP_DATABASE_URL/.test(error.message),
  );
});

test("a row for another company is refused", async () => {
  const db = fakeDb({
    row: { org_id: "org_other", tier: "shared", database_binding: "HYPERDRIVE" },
  });
  await assert.rejects(
    () => lookupTenantRoute(db, "org_test"),
    (error: unknown) => error instanceof TenantRoutingError && /mismatched org_id/.test(error.message),
  );
});
