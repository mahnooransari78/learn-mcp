// Fails when a mode's deploy target is incomplete, shares a resource with another mode,
// or points its Hyperdrive binding at the wrong Neon branch. A mode with no custom domain
// must be served on workers.dev at <worker-name>.<account-subdomain>.workers.dev.
//
// This is the check that would have caught step 12 deploying against the step-11 Neon
// branch: the CSV validated, then the import could not be recorded because the database
// the Worker reached through Hyperdrive had no `public.imports` table.
//
// It prints hosts only, never a connection string. Run it before deploying (the deploy
// scripts call it) or directly:
//
//   npm run check:deploy-target
//   npm run check:deploy-target -- --mode staging
//   npm run check:deploy-target -- --mode production
//
// For staging and production the expected database host comes from `.dev.vars.<mode>`
// (ignored by git), or from DEPLOY_DATABASE_URL / DATABASE_URL when set in CI.

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { assertDeploymentQueueConfig } from "../config/deployment-check.ts";
import {
  environments,
  isMode,
  isPlaceholder,
  modes,
  type EnvironmentResources,
  type Mode,
} from "../config/environments.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const wranglerBin = join(root, "node_modules", "wrangler", "bin", "wrangler.js");

function parseMode(argv: string[]): Mode {
  let value: string | undefined;
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index]!;
    if (arg === "--mode" || arg === "-m") {
      value = argv[index + 1];
      index++;
    } else if (arg.startsWith("--mode=")) {
      value = arg.slice("--mode=".length);
    } else {
      throw new Error(`Unknown argument "${arg}". Pass --mode <development|staging|production>.`);
    }
  }
  if (value === undefined) return "development";
  if (!isMode(value)) {
    throw new Error(`Unknown mode "${value}". Use one of: ${modes.join(", ")}.`);
  }
  return value;
}

function readVar(file: string, name: string): string {
  const path = join(root, file);
  const text = readFileSync(path, "utf8");
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const equals = trimmed.indexOf("=");
    if (equals === -1) continue;
    if (trimmed.slice(0, equals) === name) return trimmed.slice(equals + 1).trim();
  }
  throw new Error(`${name} is missing from ${file}.`);
}

function hostOf(connectionString: string): string {
  return new URL(connectionString).hostname.toLowerCase();
}

function expectedDatabaseHost(mode: Mode): string {
  if (mode === "development") {
    return hostOf(readVar(".dev.vars", "DATABASE_URL"));
  }
  const modeFile = `.dev.vars.${mode}`;
  if (existsSync(join(root, modeFile))) {
    return hostOf(readVar(modeFile, "DATABASE_URL"));
  }
  const fromEnv = process.env.DEPLOY_DATABASE_URL ?? process.env.DATABASE_URL;
  if (fromEnv) {
    return hostOf(fromEnv);
  }
  throw new Error(
    `Cannot verify the ${mode} Neon branch: create ${modeFile} (ignored by git) with ` +
      `DATABASE_URL=<the ${mode} branch connection string>, or set DEPLOY_DATABASE_URL.`,
  );
}

function placeholderFields(env: EnvironmentResources): string[] {
  const fields: string[] = [];
  if (isPlaceholder(env.d1.id)) fields.push("d1.id");
  if (isPlaceholder(env.kvNamespaceId)) fields.push("kvNamespaceId");
  if (isPlaceholder(env.hyperdriveId)) fields.push("hyperdriveId");
  return fields;
}

function isExampleDomain(hostname: string): boolean {
  return hostname === "example.com" || hostname.endsWith(".example.com");
}

function checkHostname(mode: Mode, env: EnvironmentResources): void {
  if (mode === "development") return;
  if (!env.publicUrl.startsWith("https://") || env.publicUrl.endsWith("/")) {
    throw new Error(`${mode} publicUrl must be https://<host> with no trailing slash.`);
  }
  const publicHost = new URL(env.publicUrl).hostname;

  // workers.dev mode: no custom domain is attached, so the Worker is reachable only at
  // <worker-name>.<account-subdomain>.workers.dev and the workers.dev route must stay on.
  if (env.domains.length === 0) {
    if (!env.workersDev) {
      throw new Error(`${mode} has no custom domain, so workersDev must be true.`);
    }
    if (!publicHost.endsWith(".workers.dev") || !publicHost.startsWith(`${env.workerName}.`)) {
      throw new Error(
        `${mode} has no custom domain, so publicUrl must be ` +
          `https://${env.workerName}.<account-subdomain>.workers.dev (got ${publicHost}).`,
      );
    }
    return;
  }

  for (const domain of env.domains) {
    if (isExampleDomain(domain)) {
      throw new Error(
        `${mode} still uses the placeholder domain "${domain}". Put your real custom domain ` +
          `in config/environments.ts before deploying.`,
      );
    }
  }
  if (isExampleDomain(publicHost)) {
    throw new Error(`${mode} publicUrl still uses the placeholder host "${publicHost}".`);
  }
  if (publicHost !== env.domains[0]) {
    throw new Error(
      `${mode} publicUrl host "${publicHost}" must match its first domain "${env.domains[0]}".`,
    );
  }
}

function checkDistinctResources(): void {
  for (let a = 0; a < modes.length; a++) {
    for (let b = a + 1; b < modes.length; b++) {
      const left = environments[modes[a]!];
      const right = environments[modes[b]!];
      const shared: string[] = [];
      if (left.workerName === right.workerName) shared.push("workerName");
      if (left.publicUrl === right.publicUrl) shared.push("publicUrl");
      if (left.d1.id === right.d1.id) shared.push("d1.id");
      if (left.d1.name === right.d1.name) shared.push("d1.name");
      if (left.kvNamespaceId === right.kvNamespaceId) shared.push("kvNamespaceId");
      if (left.hyperdriveId === right.hyperdriveId) shared.push("hyperdriveId");
      if (left.workflowName === right.workflowName) shared.push("workflowName");
      for (const key of Object.keys(left.queues) as Array<keyof EnvironmentResources["queues"]>) {
        if (left.queues[key] === right.queues[key]) shared.push(`queues.${key}`);
      }
      if (shared.length > 0) {
        throw new Error(
          `${modes[a]} and ${modes[b]} share ${shared.join(", ")}. Each environment must ` +
            "use its own resources so data, queues and background work never cross environments.",
        );
      }
    }
  }
}

function checkWranglerDevSync(env: EnvironmentResources): void {
  const wranglerText = readFileSync(join(root, "wrangler.jsonc"), "utf8");
  const dbId = wranglerText.match(/"database_id"\s*:\s*"([^"]+)"/)?.[1];
  const kvId = wranglerText.match(/"kv_namespaces"[\s\S]*?"id"\s*:\s*"([^"]+)"/)?.[1];
  const hyperdriveId = wranglerText.match(/"hyperdrive"\s*:\s*\[[\s\S]*?"id"\s*:\s*"([^"]+)"/)?.[1];
  const mismatches: string[] = [];
  if (dbId !== env.d1.id) mismatches.push(`DB database_id (wrangler.jsonc: ${dbId}, config: ${env.d1.id})`);
  if (kvId !== env.kvNamespaceId) {
    mismatches.push(`SETTINGS_CACHE id (wrangler.jsonc: ${kvId}, config: ${env.kvNamespaceId})`);
  }
  if (hyperdriveId !== env.hyperdriveId) {
    mismatches.push(`HYPERDRIVE id (wrangler.jsonc: ${hyperdriveId}, config: ${env.hyperdriveId})`);
  }
  if (mismatches.length > 0) {
    throw new Error(
      `development resources in wrangler.jsonc and config/environments.ts disagree:\n  - ` +
        mismatches.join("\n  - "),
    );
  }
}

try {
  const mode = parseMode(process.argv.slice(2));
  const env = environments[mode];

  if (mode !== "development") {
    const placeholders = placeholderFields(env);
    if (placeholders.length > 0) {
      throw new Error(
        `${mode} is not ready to deploy: replace ${placeholders.join(", ")} in ` +
          "config/environments.ts with the real Cloudflare resource IDs.",
      );
    }
  }
  checkHostname(mode, env);
  checkDistinctResources();
  const wranglerText = readFileSync(join(root, "wrangler.jsonc"), "utf8");
  checkWranglerDevSync(environments.development);
  assertDeploymentQueueConfig(wranglerText);

  const hyperdriveId = env.hyperdriveId;
  const output = execFileSync(
    process.execPath,
    [wranglerBin, "hyperdrive", "get", hyperdriveId],
    { cwd: root, encoding: "utf8" },
  ).replace(/\u001b\[[0-9;]*m/g, "");
  const hyperdriveHost = output.match(/"host"\s*:\s*"([^"]+)"/)?.[1]?.toLowerCase();
  if (!hyperdriveHost) {
    throw new Error("Could not read the Hyperdrive origin host from Wrangler.");
  }

  const expectedHost = expectedDatabaseHost(mode);
  if (hyperdriveHost !== expectedHost) {
    console.error(
      `Hyperdrive ${hyperdriveId} (${mode}) points at ${hyperdriveHost}, but the expected ` +
        `${mode} database is ${expectedHost}.`,
    );
    console.error(
      `Point the binding at the ${mode} Neon branch before deploying:\n` +
        `  npx wrangler hyperdrive update ${hyperdriveId} --connection-string "$APP_DATABASE_URL"`,
    );
    process.exit(1);
  }

  console.log(`Hyperdrive ${hyperdriveId} (${mode}) and the expected database both use ${expectedHost}.`);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
