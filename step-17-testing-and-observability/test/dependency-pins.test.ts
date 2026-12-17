import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

// Step 16, prompt 7: R16 (dependency and supply-chain risk). A build is only reproducible if
// the versions that ship are exact and the lockfile is committed, so these tests read the
// manifests rather than trusting the code review:
//   1. every runtime dependency is pinned to one version (no ^ or ~ range),
//   2. a lockfile is committed, at a format that records integrity hashes,
//   3. the lockfile's top-level dependency list matches package.json.
//
// Build tooling (tsx, wrangler, types) may use a range: it never ships to the Worker, and the
// lockfile pins exactly what is installed anyway. `npm audit` and Dependabot stay a hand-off
// recommendation, because a green test cannot prove a package is free of vulnerabilities.

const packageJson = JSON.parse(
  readFileSync(fileURLToPath(new URL("../package.json", import.meta.url).href), "utf8"),
) as {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
};

const lockfile = JSON.parse(
  readFileSync(fileURLToPath(new URL("../package-lock.json", import.meta.url).href), "utf8"),
) as {
  lockfileVersion?: number;
  packages?: Record<string, { version?: string; integrity?: string; dependencies?: Record<string, string> }>;
};

test("every runtime dependency is pinned to an exact version", () => {
  for (const [name, range] of Object.entries(packageJson.dependencies ?? {})) {
    assert.match(range, /^\d+\.\d+\.\d+$/, `${name} must be pinned exactly, not "${range}"`);
  }
});

test("the lockfile is committed and records integrity hashes", () => {
  assert.ok(lockfile.lockfileVersion && lockfile.lockfileVersion >= 3, "a v3 lockfile is required");
  const root = lockfile.packages?.[""];
  assert.ok(root?.dependencies, "the lockfile must describe the root package's dependencies");

  for (const name of Object.keys(packageJson.dependencies ?? {})) {
    const installed = lockfile.packages?.[`node_modules/${name}`];
    assert.ok(installed?.version, `${name} must be resolved in the lockfile`);
    assert.match(installed?.integrity ?? "", /^sha\d+-/, `${name} must carry an integrity hash`);
  }
});

test("the lockfile and package.json agree on the runtime dependency list", () => {
  const declared = Object.keys(packageJson.dependencies ?? {}).sort();
  const locked = Object.keys(lockfile.packages?.[""]?.dependencies ?? {}).sort();
  assert.deepStrictEqual(locked, declared);
});
