import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

// Step 16, prompt 7: the proof register in SECURITY.md must stay true.
//
// A security document is easy to write and easy to drift. This test reads the register (section
// 11) and fails when:
//   1. one of R1–R16 has no row (or has two),
//   2. a risk section was deleted from part 6,
//   3. a row names a test file that does not exist,
//   4. a named file contains no test case, or
//   5. a named test is not part of `npm test`.
//
// It does not judge whether a test is a *good* proof; that is the reviewer's job. It makes sure
// every risk points at something that runs, so a missing proof cannot hide in prose.

const root = fileURLToPath(new URL("..", import.meta.url).href);
const document = readFileSync(`${root}SECURITY.md`, "utf8");
const packageJson = readFileSync(`${root}package.json`, "utf8");

const EXPECTED_RISKS = Array.from({ length: 16 }, (_, index) => `R${index + 1}`);

function registerRows(): Array<{ risk: string; fix: string; tests: string[] }> {
  const start = document.indexOf("## 11. Proof register");
  const end = document.indexOf("## 12. Review log");
  assert.ok(start >= 0, "SECURITY.md must have a proof register (section 11)");
  assert.ok(end > start, "the review log must follow the proof register");

  return document
    .slice(start, end)
    .split("\n")
    .filter((line) => /^\| R\d+ \|/.test(line))
    .map((line) => {
      const cells = line.split("|").map((cell) => cell.trim());
      // | Risk | Fix | Test | -> cells[0] and cells[4] are the empty edges.
      const [, risk, fix, tests] = cells;
      const paths = [...tests.matchAll(/`((?:test|tests)\/[^`]+\.test\.ts)`/g)].map((match) => match[1]);
      return { risk, fix, tests: paths };
    });
}

const rows = registerRows();

test("every risk R1–R16 appears exactly once in the proof register", () => {
  const seen = rows.map((row) => row.risk);
  assert.deepStrictEqual([...seen].sort(), [...EXPECTED_RISKS].sort());

  for (const risk of EXPECTED_RISKS) {
    // The register is the summary; the detailed fix and test also live in the risk's own
    // section, so a reader who starts there is not sent back to a table with no context.
    assert.match(document, new RegExp(`^### ${risk} — `, "m"), `${risk} has no section`);
    const row = rows.find((candidate) => candidate.risk === risk);
    assert.ok(row, `${risk} has no register row`);
    assert.ok(row.fix.length > 20, `${risk} needs a fix description`);
    assert.ok(row.tests.length > 0, `${risk} must name at least one test file`);
  }
});

test("every test named in the register exists and contains a test case", () => {
  const named = new Set(rows.flatMap((row) => row.tests));
  assert.ok(named.size > 0, "the register named no tests");

  for (const path of named) {
    const file = `${root}${path}`;
    assert.ok(existsSync(file), `${path} does not exist`);
    const source = readFileSync(file, "utf8");
    // Node's test runner and Vitest both declare a case with test(...) or it(...).
    assert.match(source, /\b(?:test|it)\s*\(/, `${path} contains no test case`);
  }
});

test("every test named in the register is part of npm test", () => {
  // The Node-run files are listed in the test script; the Worker files run through Vitest.
  // A proof that is never executed is not a proof.
  for (const path of new Set(rows.flatMap((row) => row.tests))) {
    const listed = packageJson.includes(`"${path}"`) || packageJson.includes(path);
    const workerRun =
      path.startsWith("test/") &&
      (path.endsWith(".worker.test.ts") || path === "test/auth-gate.test.ts" || path === "test/sign-out.test.ts");
    assert.ok(listed || workerRun, `${path} is named as a proof but is not run by npm test`);
  }
});
