// Deploy the development Worker with only the Worker secrets from .dev.vars.
//
// `.dev.vars` also holds local-only settings (BETTER_AUTH_URL=http://localhost:8787,
// DATABASE_URL, EMBEDDINGS_MODE, ...). Passing the whole file to `cf deploy --secrets-file`
// uploads every line as a Worker secret, which shadows the deployment's real
// BETTER_AUTH_URL and breaks OAuth discovery and billing redirects on the live origin.
// Filter to the secrets declared as bindings.secret() in cloudflare.config.ts.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const SECRET_NAMES = [
  "BETTER_AUTH_SECRET",
  "MCP_CONFIRMATION_SECRET",
  "ENTERPRISE_APP_DATABASE_URL",
  "STRIPE_SECRET_KEY",
  "STRIPE_WEBHOOK_SECRET",
];

const values = new Map();
for (const line of readFileSync(join(root, ".dev.vars"), "utf8").split(/\r?\n/)) {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith("#")) continue;
  const equals = trimmed.indexOf("=");
  if (equals < 1) continue;
  values.set(trimmed.slice(0, equals), trimmed.slice(equals + 1));
}
const missing = SECRET_NAMES.filter((name) => !values.has(name));
if (missing.length > 0) {
  console.error(`Add these to .dev.vars before deploying: ${missing.join(", ")}`);
  process.exit(1);
}

const dir = mkdtempSync(join(tmpdir(), "learn-mcp-step-20-"));
const secretsFile = join(dir, "secrets.env");
writeFileSync(
  secretsFile,
  SECRET_NAMES.map((name) => `${name}=${values.get(name)}`).join("\n") + "\n",
  { mode: 0o600 },
);
try {
  const result = spawnSync(
    process.execPath,
    [
      join(root, "node_modules", "cf", "bin", "cf"),
      "deploy",
      "--mode",
      "development",
      "--secrets-file",
      secretsFile,
    ],
    { cwd: root, stdio: "inherit" },
  );
  process.exitCode = result.status ?? 1;
} finally {
  rmSync(dir, { recursive: true, force: true });
}
