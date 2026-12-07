// Starts `wrangler dev` with Hyperdrive pointed at the local development branches.
//
// In production, Hyperdrive pools connections and (here) keeps caching off. Locally,
// Wrangler connects straight to the origin database, so it needs origin connection
// strings. We read APP_DATABASE_URL (shared, step-07 connector) and
// ENTERPRISE_APP_DATABASE_URL (enterprise/dedicated) from .dev.vars instead of putting
// passwords in wrangler.jsonc.
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const devVarsPath = new URL('../.dev.vars', import.meta.url);

function readDevVar(name) {
  let text;
  try {
    text = readFileSync(devVarsPath, 'utf8');
  } catch {
    console.error(`❌ Could not read ${fileURLToPath(devVarsPath)}. Copy .dev.vars.example to .dev.vars first.`);
    process.exit(1);
  }

  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const equals = trimmed.indexOf('=');
    if (equals === -1) continue;
    if (trimmed.slice(0, equals).trim() === name) {
      return trimmed.slice(equals + 1).trim();
    }
  }
  return undefined;
}

const shared =
  process.env.CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE ?? readDevVar('APP_DATABASE_URL');
const enterprise =
  process.env.CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE_ENTERPRISE ??
  readDevVar('ENTERPRISE_APP_DATABASE_URL') ??
  shared;

if (!shared) {
  console.error('❌ APP_DATABASE_URL (the step-07 shared connector role) is missing from .dev.vars.');
  process.exit(1);
}

// Wrangler's local Hyperdrive does not pool or cache: these connection strings are the
// origins it uses. The deployed Worker gets the pooled production connections instead.
const wrangler = fileURLToPath(new URL('../node_modules/wrangler/bin/wrangler.js', import.meta.url));
const child = spawn(process.execPath, [wrangler, 'dev', ...process.argv.slice(2)], {
  stdio: 'inherit',
  env: {
    ...process.env,
    CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE: shared,
    CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE_ENTERPRISE: enterprise,
  },
});

child.on('error', (error) => {
  console.error(`❌ Could not start Wrangler: ${error.message}`);
  process.exit(1);
});
child.on('exit', (code) => process.exit(code ?? 0));
