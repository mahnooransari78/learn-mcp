import assert from "node:assert/strict";
import { test } from "node:test";
import {
  lookupTenantRoute,
  normalizeBinding,
  normalizeTier,
  resolveTenantRoute,
  routeTenant,
  type TenantRouteEnv,
} from "../src/db/router";

// The tenant router picks a company's database from the D1 control plane. This step has
// one Hyperdrive binding for the shared tier; a dedicated company's connection comes from
// the ENTERPRISE_APP_DATABASE_URL secret. These tests pin the fail-closed rule: a missing
// routing row may use the shared default, but a D1 error, an unknown tier, an unexpected
// binding, or a dedicated company with no enterprise connection must throw instead of
// silently routing to the shared database. They use only in-memory fakes; no real database
// is touched.

function isRoutingError(error: unknown, pattern: RegExp): boolean {
  return error instanceof Error && error.name === "TenantRoutingError" && pattern.test(error.message);
}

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
    APP_DATABASE_URL: "postgresql://shared.example/step14",
    ENTERPRISE_APP_DATABASE_URL: "postgresql://enterprise.example/step14",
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
  assert.equal(route.connectionString, "postgresql://shared.example/step14");
});

test("a valid shared row routes through the shared binding", async () => {
  const db = fakeDb({
    row: { org_id: "org_test", tier: "shared", database_binding: "HYPERDRIVE" },
  });
  const record = await lookupTenantRoute(db, "org_test");
  assert.equal(record.tier, "shared");
  assert.equal(record.database_binding, "HYPERDRIVE");
});

test("a valid dedicated row routes through the enterprise secret, not the shared database", async () => {
  const db = fakeDb({
    row: { org_id: "org_test", tier: "dedicated", database_binding: "HYPERDRIVE_ENTERPRISE" },
  });
  const record = await lookupTenantRoute(db, "org_test");
  const route = resolveTenantRoute(record, {
    ...env(),
    HYPERDRIVE: { connectionString: "postgresql://shared-bound.example/step14" },
  });
  assert.equal(route.tier, "dedicated");
  assert.equal(route.databaseBinding, "HYPERDRIVE_ENTERPRISE");
  assert.equal(route.connectionString, "postgresql://enterprise.example/step14");
});

test("a D1 failure throws and never falls back to shared", async () => {
  const db = fakeDb({ error: new Error("no such table: tenants") });
  await assert.rejects(
    () => lookupTenantRoute(db, "org_test"),
    (error: unknown) => isRoutingError(error, /Refusing to fall back to the shared database/),
  );

  await assert.rejects(
    () => routeTenant("org_test", env({ DB: db })),
    (error: unknown) => isRoutingError(error, /refusing to fall back/i),
  );
});

test("an unknown or missing tier throws instead of defaulting to shared", () => {
  for (const value of ["enterprise", "", "SHARED", null, undefined, 1]) {
    assert.throws(
      () => normalizeTier(value),
      (error: unknown) => isRoutingError(error, /Unknown tenant tier/),
      `tier ${JSON.stringify(value)} must be refused`,
    );
  }
  assert.equal(normalizeTier("shared"), "shared");
  assert.equal(normalizeTier("dedicated"), "dedicated");
});

test("a row with an unknown tier throws from lookupTenantRoute", async () => {
  for (const tier of ["enterprise", "", "SHARED"]) {
    const row = { org_id: "org_test", tier, database_binding: "HYPERDRIVE" };
    await assert.rejects(
      () => lookupTenantRoute(fakeDb({ row }), "org_test"),
      (error: unknown) => isRoutingError(error, /Unknown tenant tier/),
      tier,
    );
  }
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
      (error: unknown) => isRoutingError(error, /not valid for tier/),
      JSON.stringify(row),
    );
  }
  assert.throws(
    () => normalizeBinding("HYPERDRIVE", "dedicated"),
    (error: unknown) => isRoutingError(error, /not valid for tier/),
  );
  assert.throws(
    () => normalizeBinding("HYPERDRIVE_ENTERPRISE", "shared"),
    (error: unknown) => isRoutingError(error, /not valid for tier/),
  );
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
        HYPERDRIVE: { connectionString: "postgresql://shared-bound.example/step14" },
        APP_DATABASE_URL: "postgresql://shared.example/step14",
        ENTERPRISE_APP_DATABASE_URL: undefined,
      }),
    (error: unknown) =>
      isRoutingError(error, /HYPERDRIVE_ENTERPRISE/) &&
      /ENTERPRISE_APP_DATABASE_URL/.test((error as Error).message),
  );
});

test("a missing binding connection throws for both tiers", () => {
  const shared = { org_id: "org_test", tier: "shared" as const, database_binding: "HYPERDRIVE" };
  const dedicated = {
    org_id: "org_test",
    tier: "dedicated" as const,
    database_binding: "HYPERDRIVE_ENTERPRISE",
  };
  assert.throws(
    () => resolveTenantRoute(shared, { DB: fakeDb({}) }),
    (error: unknown) =>
      isRoutingError(error, /HYPERDRIVE/) && /APP_DATABASE_URL/.test((error as Error).message),
  );
  assert.throws(
    () => resolveTenantRoute(dedicated, { DB: fakeDb({}) }),
    (error: unknown) =>
      isRoutingError(error, /HYPERDRIVE_ENTERPRISE/) &&
      /ENTERPRISE_APP_DATABASE_URL/.test((error as Error).message),
  );
});

test("an unknown binding is refused when resolving a connection", () => {
  const record = { org_id: "org_test", tier: "shared" as const, database_binding: "HYPERDRIVE_OTHER" };
  assert.throws(
    () =>
      resolveTenantRoute(record, {
        DB: fakeDb({}),
        HYPERDRIVE: { connectionString: "postgresql://shared.example/step14" },
        APP_DATABASE_URL: "postgresql://shared.example/step14",
      }),
    (error: unknown) => isRoutingError(error, /No database connection for tenant binding HYPERDRIVE_OTHER/),
  );
});

test("a row for another company is refused", async () => {
  const db = fakeDb({
    row: { org_id: "org_other", tier: "shared", database_binding: "HYPERDRIVE" },
  });
  await assert.rejects(
    () => lookupTenantRoute(db, "org_test"),
    (error: unknown) => isRoutingError(error, /mismatched org_id/),
  );
});
