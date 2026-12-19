#!/usr/bin/env bash
# Architecture guard for step 18.
#
# The type checker catches type mistakes; this script catches the structural rules in
# AGENTS.md that the compiler cannot see (deprecated MCP APIs, imports across step folders,
# missing observability, committed secrets, missing tenant scoping). Run it from the step
# folder or through `bash scripts/check-architecture.sh` in CI.
#
# Each check is a plain grep so a learner can read the rule and the reason beside it.

set -u

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$root" || exit 1

failures=0

fail() {
  printf 'FAIL  %s\n' "$1" >&2
  failures=$((failures + 1))
}

pass() {
  printf 'ok    %s\n' "$1"
}

# 1. The MCP server uses the stateless createMcpHandler from agents/mcp/server. The older
#    McpAgent class keeps per-connection state and is not used in this bootcamp.
if grep -RIn --include='*.ts' '\bMcpAgent\b' src >/dev/null 2>&1; then
  fail "deprecated McpAgent found in src/ (use createMcpHandler from agents/mcp/server)"
else
  pass "no deprecated McpAgent in src/"
fi

if grep -RIn --include='*.ts' "createMcpHandler" src/handler.ts >/dev/null 2>&1; then
  pass "src/handler.ts uses createMcpHandler"
else
  fail "src/handler.ts must create the MCP handler with createMcpHandler"
fi

# 2. Every step is self-contained. A step must never import another step's code, so a
#    learner can cd into any step folder and run it on its own.
if grep -RIn --include='*.ts' --include='*.mjs' --include='*.tsx' \
  -E "from ['\"][^'\"]*step-[0-9]+" src scripts test tests widgets >/dev/null 2>&1; then
  fail "an import reaches into another step folder (steps must be self-contained)"
else
  pass "no imports across step folders"
fi

# 3. Node.js compatibility is on by default from compatibility_date 2026-08-04, so the
#    nodejs_compat flag must not be added back.
if grep -Eq '^\s*"compatibility_flags"\s*:' wrangler.jsonc \
  && grep -A8 '"compatibility_flags"' wrangler.jsonc | grep -q 'nodejs_compat'; then
  fail "wrangler.jsonc sets nodejs_compat, which is on by default from 2026-08-04"
else
  pass "wrangler.jsonc has no nodejs_compat flag"
fi

# 4. Never hard-code a Cloudflare account id in the repository config. The learner deploys
#    to their own account; IDs in wrangler.jsonc must be placeholders or public resources.
if grep -Eq '^\s*"account_id"\s*:' wrangler.jsonc; then
  fail "wrangler.jsonc hard-codes account_id"
else
  pass "wrangler.jsonc has no hard-coded account_id"
fi

# 5. Observability must stay on: Workers Logs and traces are part of step 18's output.
if grep -q '"observability"' wrangler.jsonc \
  && grep -q '"enabled": true' wrangler.jsonc \
  && grep -q '"logs"' wrangler.jsonc \
  && grep -q '"traces"' wrangler.jsonc; then
  pass "wrangler.jsonc enables Workers Logs and traces"
else
  fail "wrangler.jsonc must enable observability with logs and traces"
fi

# 6. Local secrets live in .dev.vars (or .dev.vars.<mode>), which is ignored by git and
#    never committed. Only the placeholder .dev.vars.example is tracked.
tracked_secret_files="$(git ls-files '.dev.vars*' | grep -v '^\.dev\.vars\.example$' || true)"
if [ -n "$tracked_secret_files" ]; then
  fail "local secret file(s) tracked by git: $tracked_secret_files"
else
  pass "no .dev.vars* secret files are tracked by git"
fi

# 7. No private keys or live-looking provider keys in source or Worker config. The example
#    file uses placeholders and is deliberately not scanned, and cloudflare.config.ts
#    declares secrets with bindings.secret() rather than literal values.
if grep -RInE --include='*.ts' --include='*.jsonc' \
  '(-----BEGIN [A-Z ]*PRIVATE KEY-----|sk_live_[A-Za-z0-9]{16,}|sk-ant-[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16})' \
  src wrangler.jsonc cloudflare.config.ts config >/dev/null 2>&1; then
  fail "a secret-looking literal was found in src/, cloudflare.config.ts, config/ or wrangler.jsonc"
else
  pass "no secret-looking literals in src/, cloudflare.config.ts, config/ or wrangler.jsonc"
fi

# 8. Business data is read under row-level security, so the tenant is set inside each
#    transaction through the one helper in src/db/tenant.ts.
if grep -q "set_config('app.tenant_id'" src/db/tenant.ts >/dev/null 2>&1; then
  pass "tenant context is set with set_config('app.tenant_id') in src/db/tenant.ts"
else
  fail "src/db/tenant.ts must set app.tenant_id with set_config()"
fi

if [ "$failures" -ne 0 ]; then
  printf '\n%d architecture check(s) failed.\n' "$failures" >&2
  exit 1
fi
printf '\nAll architecture checks passed.\n'
