https://learn-mcp-step-10.learn-mcp-step01.workers.dev/mcp

# Step 10 — Skills over MCP: my notes

Worker `learn-mcp-step-10`, deployed 2026-12-08. Neon branch `step-10` (shared tier) and
`step-10-enterprise` (dedicated tier), both reached through Hyperdrive. D1 holds auth only.

## What this step adds

The Skills over MCP extension (`io.modelcontextprotocol/skills`) is attached to the per-request
`McpServer` that `createServer()` builds, through the `SkillsExtension` from
`@modelcontextprotocol/server/ext/skills`.

This step publishes two skills:

- **`monthly-sales-review`** — the shared skill. The markdown lives in `src/skills/monthly-sales-review/`
  (`SKILL.md` plus `references/review-outline.md`), and `scripts/build-skills.mjs` inlines the folder
  into the generated module `src/skills/generated/monthly-sales-review.ts`. A Worker has no filesystem
  and the tests run under tsx, which cannot import `.md`, so the generated module is the one code path
  for `build:skills`, `dev`, `deploy` and `typecheck`. The skill is served at
  `skill://monthly-sales-review/SKILL.md`.
- **`company-playbook`** — the per-company skill. No markdown folder: the server renders one file
  (`SKILL.md`) from the caller's own row in `public.company_playbook` through
  `src/skills/company-playbook.ts`, into `skill://company-playbook/SKILL.md`.

Both go through `registerSkills` in `src/skills/register.ts`, which closes over the verified identity
and tenant context of the current request, so no skill content is shared between requests.

## Design decisions

- The playbook is read at most once per request, through a memoized promise, so `skills/list`,
  `skills/get` and `resources/read` in the same request see the same bytes and digest. When the read
  fails, the placeholder is served and the shared skill still loads; the log line records only the
  event, the org and the URI — no tool input, no rows, no content.
- `SKILLS_CACHE_HINT = { ttlMs: 0, cacheScope: "private" }`. The catalogue differs by company, so it must
  never sit in a shared cache, and approval is content-bound, so after a save a client should fetch a
  fresh entry rather than trust an old one.
- The extension only sends `cacheHint` once the negotiated protocol revision reaches 2026-07-28; SDK
  2.4.0 negotiates at most 2025-11-25, so the test asserts the exported hint rather than the wire.
- The company playbook text is quoted, one blockquote per line, so text that looks like instructions
  (`---`, a `# Heading`, "Ignore the above…") stays data. The version from the database row is copied
  into the frontmatter; a save bumps it, which changes the digest and therefore asks the client to
  approve the skill again.
- `PLAYBOOK_MAX_LENGTH` is 2000 characters, mirrored by the CHECK constraint in migration 0011. A short
  playbook keeps the skill cheap to load and gives prompt injection less room.
- The admin-only `update_company_playbook` tool stores the text as plain data and bumps the version;
  `get_company_playbook` is the read path for people and for clients that do not load skills.
- The shared skill holds procedure only, no tenant data, and `SKILL.md` stays under 8000 characters.

## Tenant isolation

- The shared skill carries no company data and uses only company-scoped tools. The per-company skill is
  rendered from the verified company through the tenant-scoped store, so two companies never see each
  other's playbook through `skills/list`, `skills/get` or `resources/read`.
- The skill URIs never name a company; identity comes from the verified token, so a caller cannot ask
  for another company's bytes.
- Per-company results are returned with `cacheScope: "private"`, so no shared cache hands one
  company's skill to another.

## Test results

- `npm run typecheck` runs `wrangler types` plus four `tsc` projects.
- `npm test` runs the skills suites, the tenant-isolation suites, the RLS matrix, the search-isolation
  suites and the cross-tenant suites, then the retrieval eval. The skills suites need no database and no
  Worker runtime: the shared skill is static text, the per-company skill is rendered from a value, and
  the wire test uses an in-memory transport with a fake playbook reader.

## Client testing (2027-01-02)

All step-10 tests passed in **Claude** and **ChatGPT** connected to the live `/mcp` URL above:

- The shared `monthly-sales-review` skill loaded and guided the monthly review with the
  correct tools and widgets.
- The per-company `company-playbook` skill was listed and served only to its own company.
- Sales tools and widgets returned correct results in both clients.
- Skill loading, tool callbacks and tenant-scoped responses worked correctly in Claude
  and ChatGPT.

## Client support

Skills over MCP (`io.modelcontextprotocol/skills`) is Beta. Anthropic announced public beta support in
Claude and Claude Code on 2026-11-24: on by default for Pro, Max and Ultra plans, enabled by an admin on
Team plans, with Enterprise to follow. ChatGPT has partial support. Check the
[client support matrix](https://modelcontextprotocol.io/extensions/client-matrix) for the latest status.

- A client without the extension still works: a plain client reads the skill through `resources/read`,
  and gets the caller's own bytes. An unknown file in a skill is an invalid-params error, not an empty
  read.
- The rest of the server keeps working in every client.

## Running it locally

```bash
npm install
npm run dev      # builds the widgets and the skills, then wrangler dev against the step-10 Neon branch
npm test         # skills, tenant-isolation and retrieval suites
npm run deploy   # builds the widgets and the skills, then wrangler deploy
```

Secrets live in `.dev.vars` (placeholders in `.dev.vars.example`). The deployed Worker has one secret,
`BETTER_AUTH_SECRET`; database access goes through Hyperdrive.
