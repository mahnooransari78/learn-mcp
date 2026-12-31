import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

// The connector-role setup script and the migrations must grant the same access.
// This offline check guards against a new business table being added to a migration
// without also being added to the setup script's reset/grant/verify lists.

const root = fileURLToPath(new URL("..", import.meta.url).href);
const script = readFileSync(`${root}scripts/setup-connector-role.ts`, "utf8");
const migration = readFileSync(`${root}db/migrations/0005_import_batches.sql`, "utf8");

test("setup-connector-role grants import_batches the same privileges as migration 0005", () => {
  const businessTables = script.match(/const BUSINESS_TABLES = \[([\s\S]*?)\] as const;/)?.[1];
  assert.ok(businessTables, "BUSINESS_TABLES not found in setup-connector-role.ts");
  assert.match(businessTables, /"import_batches"/, "import_batches must be checked for RLS");

  const appendOnlyTables = script.match(/const APPEND_ONLY_TABLES = \[([\s\S]*?)\] as const;/)?.[1];
  assert.ok(appendOnlyTables, "APPEND_ONLY_TABLES not found in setup-connector-role.ts");
  assert.doesNotMatch(
    appendOnlyTables,
    /"import_batches"/,
    "import_batches is not append-only because the producer marks batches sent",
  );

  const rule = script.match(
    /\{\s*table:\s*"import_batches",\s*allowed:\s*\[([^\]]*)\]\s*\}/,
  );
  assert.ok(rule, "TABLE_PRIVILEGES rule for import_batches not found");
  const allowed = [...rule[1].matchAll(/"([A-Z]+)"/g)].map((match) => match[1]);
  assert.deepEqual(allowed, ["SELECT", "INSERT", "UPDATE"]);

  assert.match(
    script,
    /`GRANT SELECT, INSERT, UPDATE ON public\.import_batches TO \$\{role\}`/,
    "setup-connector-role.ts must grant import_batches to the connector role",
  );
  assert.match(
    migration,
    /grant select, insert, update on table public\.import_batches to app_connector;/i,
    "migration 0005 must grant the same privileges as setup-connector-role.ts",
  );
  assert.doesNotMatch(
    script,
    /GRANT[^\n]*\b(?:DELETE|TRUNCATE)\b[^\n]*public\.import_batches/,
    "import_batches must not get DELETE or TRUNCATE",
  );
});
