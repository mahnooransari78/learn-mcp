// Fails when the Worker's Hyperdrive binding is not on the branch .dev.vars points at.
//
// This is the check that would have caught step 12 deploying against the step-11 Neon
// branch: the CSV validated, then the import could not be recorded because the database
// the Worker reached through Hyperdrive had no `public.imports` table.
//
// It prints hosts only, never a connection string. Run it before deploying (the deploy
// script calls it) or directly: npm run check:deploy-target

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const wranglerBin = join(root, 'node_modules', 'wrangler', 'bin', 'wrangler.js');

function readDevVar(name: string): string {
  const text = readFileSync(new URL('../.dev.vars', import.meta.url), 'utf8');
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const equals = trimmed.indexOf('=');
    if (equals === -1) continue;
    if (trimmed.slice(0, equals) === name) return trimmed.slice(equals + 1).trim();
  }
  throw new Error(`${name} is missing from .dev.vars.`);
}

function hostOf(connectionString: string): string {
  return new URL(connectionString).hostname.toLowerCase();
}

const wranglerConfig = readFileSync(new URL('../wrangler.jsonc', import.meta.url), 'utf8');
const hyperdriveId = wranglerConfig.match(
  /"hyperdrive"\s*:\s*\[[\s\S]*?"id"\s*:\s*"([^"]+)"/,
)?.[1];
if (!hyperdriveId) throw new Error('No Hyperdrive binding id found in wrangler.jsonc.');

const output = execFileSync(process.execPath, [wranglerBin, 'hyperdrive', 'get', hyperdriveId], {
  cwd: root,
  encoding: 'utf8',
}).replace(/\u001b\[[0-9;]*m/g, '');

const hyperdriveHost = output.match(/"host"\s*:\s*"([^"]+)"/)?.[1]?.toLowerCase();
if (!hyperdriveHost) throw new Error('Could not read the Hyperdrive origin host from Wrangler.');

const branchHost = hostOf(readDevVar('DATABASE_URL'));

if (hyperdriveHost !== branchHost) {
  console.error(
    `Hyperdrive ${hyperdriveId} points at ${hyperdriveHost}, but .dev.vars DATABASE_URL is ${branchHost}.`,
  );
  console.error(
    'Point the binding at this step\'s Neon branch before deploying:\n' +
      '  npx wrangler hyperdrive update <id> --connection-string "$APP_DATABASE_URL"',
  );
  process.exit(1);
}

console.log(`Hyperdrive ${hyperdriveId} and .dev.vars both use ${branchHost}.`);
