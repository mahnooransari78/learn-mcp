# Step 01: Hello World MCP server

## What it does

A minimal remote MCP server with two read-only tools, served over Streamable HTTP with no authentication:

| Tool | Input | Returns |
| --- | --- | --- |
| `greet` | `name` (required, 1 to 100 characters) | A short greeting, as text and as `structuredContent` |
| `get_time` | `timezone` (optional IANA name such as `Asia/Karachi`, defaults to UTC) | The zone used, the UTC timestamp and a readable local time. An unknown zone returns a tool error that says how to fix it. |

## Technologies and architecture

- **Runtime and hosting:** Cloudflare Workers, built and deployed with Wrangler 4.168.0.
- **Language:** TypeScript 7.0.2, used only to type-check (`noEmit`); Wrangler bundles the code.
- **MCP:** `@modelcontextprotocol/server` 2.4.0 (MCP SDK v2) with `createMcpHandler` from `agents` 0.34.1, following the stateless 2026-07-28 spec. No sessions, Durable Objects or `nodejs_compat` flag.
- **Validation:** Zod 4.6.7 schemas for tool input and output.
- **Tests:** Vitest 4.1.12 with `@cloudflare/vitest-plugin` 1.10.0, running in the Workers runtime.

`src/index.ts` creates the handler once at module level. For every request the handler calls `createServer()` in `src/server.ts`, which builds a new `McpServer` and registers the tools on it, so nothing about a request is kept in module scope.

```
src/index.ts                 handler created once, object default export with fetch()
src/server.ts                createServer(): new McpServer + tool registration per request
src/tools/greet.ts           greet tool
src/tools/get-time.ts        get_time tool
test/statelessness.test.ts   20 concurrent greet calls
```

## Install

Requires Node.js 24 or later.

```powershell
cd step-01-hello-world
npm install
```

## Run locally

```powershell
npm run dev
```

The server listens at `http://localhost:8787/mcp`. Connect an MCP client to that URL. Opening it in a browser tab is not a useful check, because the endpoint is built for POST requests from MCP clients.

## Type-check and test

```powershell
npm run typecheck
npm test
```

`typecheck` runs `wrangler types` (which regenerates the git-ignored `worker-configuration.d.ts`) and then `tsc` for `src/` and `test/`.

`npm test` sends 20 concurrent `tools/call` requests to `greet`, each with a different name, and checks that every response contains its own name and none of the others. The first run takes about 10 seconds while the Worker loads, so the test has a 30 second timeout. The test sets a `Host` header and the `_meta` fields of protocol version 2026-07-28, because the handler rejects requests without them.

## Deploy

```powershell
npx wrangler login
npm run deploy
```

`wrangler login` is needed once and opens a browser. `npm run deploy` runs `wrangler deploy`. To check the build without uploading anything, run `npx wrangler deploy --dry-run`.

## Deployed server

- **Worker URL:** https://learn-mcp-step-01.learn-mcp-step01.workers.dev
- **MCP endpoint:** https://learn-mcp-step-01.learn-mcp-step01.workers.dev/mcp

The server is public: anyone with the URL can call the tools. Both tools are read-only.

## Verification

All of the following were checked by the author:

- `npm run typecheck` passes.
- `npm test` passes.
- `npx wrangler deploy --dry-run` succeeds.
- The Worker is deployed and the live `/mcp` endpoint works.
- Both `greet` and `get_time` were tested successfully against the server.
- The server was connected to Claude, and Claude called its tools successfully.
