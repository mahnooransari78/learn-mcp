Live /mcp URL: https://learn-mcp-step-02.learn-mcp-step01.workers.dev/mcp

# Step 02: Designing Good Tools: Project Notes

## 1. Project overview and purpose

This is my Step 02 project for the CCDV-F bootcamp. It takes the stateless remote MCP server from Step 01 (Cloudflare Workers) and replaces the two demo tools (`greet`, `get_time`) with a small customer-notes toolset: **`create_note`, `list_notes`, `get_note` and `delete_note`**.

The purpose of the step is tool design:

- The model never reads the code. It chooses a tool and fills in its arguments from the tool's **name, description and input schema**, so those are written with care.
- **Annotations** (`readOnlyHint`, `destructiveHint`, and so on) tell the host which calls are safe to run without asking and which need confirmation.
- Because a Cloudflare Worker can run as many copies and any copy can answer the next call, the notes cannot live in the Worker's memory. They are stored in **Cloudflare Workers KV**.

**Stack** (from `package.json` and `wrangler.jsonc`):

| Item | Value |
| --- | --- |
| Runtime | Cloudflare Workers, compatibility date `2026-11-27` |
| Entry point | `src/index.ts`, using `createMcpHandler` from `agents/mcp/server` |
| MCP SDK | `@modelcontextprotocol/server` 2.4.0 |
| Other dependencies | `agents` 0.34.1, `zod` 4.6.7 |
| Tooling | `wrangler` 4.168.0, `typescript` 7.0.2, `vitest` 4.1.12 with `@cloudflare/vitest-plugin` 1.10.0 |
| Node.js | `>=24` (`engines` in `package.json`) |

**Project layout:**

```text
src/
  index.ts                  Worker entry; createMcpHandler(createServer)
  server.ts                 createServer(): one McpServer per request, registers the four tools
  notes/schemas.ts          Shared Zod fields and output shapes
  notes/store.ts            NoteStore: the only code that talks to KV
  tools/create-note.ts      create_note
  tools/list-notes.ts       list_notes
  tools/get-note.ts         get_note
  tools/delete-note.ts      delete_note
  tools/errors.ts           toolError() and storageUnavailable() helpers
  examples/bad-note-tool.ts Deliberately bad tool; NOT registered, never deployed
test/
  helpers.ts                Stateless JSON-RPC request helper and typed accessors
  statelessness.test.ts     1 test
  tools.test.ts             6 tests
COMPARISON.md               Bad tool versus the good toolset
wrangler.jsonc              Worker name and the NOTES KV binding
```

## 2. Live MCP endpoint

```text
https://learn-mcp-step-02.learn-mcp-step01.workers.dev/mcp
```

- Worker name: `learn-mcp-step-02` (a separate Worker from my earlier steps, so they stay live).
- The handler answers at `/mcp`; other paths return 404 (see the comment in `src/index.ts`).
- The endpoint has **no authentication** in this step (see section 10).

## 3. The four MCP tools

| Tool | Title | What it does | Read-only | Destructive | Idempotent |
| --- | --- | --- | --- | --- | --- |
| `create_note` | Create an account note | Saves a new note and returns it with its generated id | false | false | false |
| `list_notes` | List account notes | Lists notes newest first, optionally filtered; returns summaries without the note text | true | false | true |
| `get_note` | Get one account note | Returns one note in full, including its text, by id | true | false | true |
| `delete_note` | Delete an account note | Permanently deletes one note by id | false | **true** | true |

All four tools set `openWorldHint: false`, because they only touch this server's own KV store. Reads and writes are separate tools, and `delete_note` is the only destructive one.

## 4. Tool descriptions, schemas, validation and error handling

Each description states what the tool does and returns, and points to the sibling tool to use instead (for example, `list_notes` says to use `get_note` for the text). The descriptions only describe the tool; they contain no instructions about how the model should behave. Every input field carries a `.describe()` because the model reads it.

### Shared input fields (`src/notes/schemas.ts`)

| Field | Rule |
| --- | --- |
| `account` | string, trimmed, 1 to 100 characters |
| `text` | string, trimmed, 1 to 2000 characters |
| `category` | enum: `call`, `meeting`, `follow_up`, `other` |
| `id` | string matching `^note_[a-z0-9]{12}$` (for example `note_a1b2c3d4e5f6`) |

### `create_note`

- **Input:** `account` (required), `text` (required), `category` (optional, defaults to `other`).
- **Output:** a short text line ("Created note ... for ...") plus `structuredContent` `{ note }`, where `note` has `id`, `account`, `category`, `createdAt` (ISO 8601, UTC) and `text`.
- Every call creates a new note; it never edits an existing one.

### `list_notes`

- **Input:** `account` (optional; matches the whole account name, ignoring upper and lower case), `category` (optional), `limit` (integer 1 to 50, default 20).
- **Output:** a text summary (one line per note: `id | account | category | created`) plus `structuredContent` with `notes` (summaries), `returned`, `total`, `truncated` and `scanComplete`.
- Results are sorted newest first. `truncated` is true when more notes matched than `limit` allowed. `scanComplete` is false if the store holds more notes than one KV list page covers.
- No match is an ordinary answer, not an error: the text says no notes matched and suggests dropping the filters.

### `get_note`

- **Input:** `id` (required).
- **Output:** a text block plus `structuredContent` `{ note }`. The stored text is labelled as data and separated from the tool's own words with `---` markers, because it was typed by a user.

### `delete_note`

- **Input:** `id` (required).
- **Output:** `Deleted note <id>.` plus `structuredContent` `{ deleted: true, id }`.

### Validation

- Input is validated by the Zod schemas above before the handler runs. The `id` pattern's message reads: `A note id looks like "note_a1b2c3d4e5f6". Use list_notes to find valid ids.`
- `test/tools.test.ts` sends eight kinds of invalid input (empty text, text over 2000 characters, an unknown category, a blank account, `limit` of 0 and of 51, and malformed ids) and checks that none succeeds and that each returns a message. The test accepts either a tool result with `isError` or a JSON-RPC error, so it does not pin down which of the two the SDK uses.

### Error handling

Failures are returned as recoverable tool errors (`isError: true`) with a message that says what went wrong and what to do next:

| Situation | Message (summary) |
| --- | --- |
| `get_note` for an id that does not exist | No note with that id exists; it may have been deleted; use `list_notes` to see the ids that exist |
| `delete_note` for an id that does not exist | No note with that id exists, so nothing was deleted; use `list_notes` |
| KV itself fails | The notes storage is temporarily unavailable; try again; if it keeps failing, use `list_notes` to check the state before retrying a change |

For a KV failure, the underlying error is written to the Worker's logs with `console.error` and is not sent to the model.

## 5. Cloudflare Workers KV storage and the `NOTES` binding

- `wrangler.jsonc` declares a KV namespace under the binding name **`NOTES`**; in code it is `env.NOTES`. The namespace id in `wrangler.jsonc` is a real id (the placeholder from the first draft has been replaced).
- `createServer()` in `src/server.ts` builds a `NoteStore` from `env.NOTES` on every request. The store holds only the binding and keeps no notes of its own.
- **Keys:** `note:<id>`, where `<id>` is `note_` plus 12 lowercase letters or digits, derived from `crypto.randomUUID()`.
- **Value:** the full note as JSON (`id`, `account`, `category`, `createdAt`, `text`).
- **Metadata:** the summary fields (`id`, `account`, `category`, `createdAt`) are also stored as KV metadata, so `list_notes` needs one KV list call instead of reading every note. The trade-off is that listings have no text preview; the model uses `get_note` for the body.
- **Listing limit:** `list_notes` reads one KV list page (up to 1000 keys), filters and sorts in memory. This is enough for this step; the code comments say business data moves to Postgres in step 5.
- **Deleting:** KV's `delete()` does not say whether the key existed, so `delete_note` reads the note first and reports a clear error if it is missing.
- **Local development and tests** use simulated KV and do not need the real namespace.

## 6. Local verification

Commands run from the `step-02-tool-design/` folder:

```bash
npm run typecheck   # wrangler types && tsc && tsc -p test/tsconfig.json
npm test            # vitest run, inside workerd via @cloudflare/vitest-plugin
```

| Check | Result |
| --- | --- |
| `npm run typecheck` | Passed |
| `npm test` | Passed (7 tests) |

These results were reported by me after running the commands locally. The 7 tests are:

1. `statelessness.test.ts`: 20 concurrent `create_note` calls stay separate, each note reads back correctly through a new `get_note` request, and `list_notes` reports exactly 20 for that account.
2. `tools.test.ts`: lists exactly the four notes tools, each with a title, description, `outputSchema` and the expected annotations (and the bad example tool is not exposed).
3. `tools.test.ts`: creates a note and reads it back in a separate request.
4. `tools.test.ts`: defaults the category to `other` and trims whitespace.
5. `tools.test.ts`: lists newest first, filters by account and category, and reports truncation.
6. `tools.test.ts`: deletes a note; a second delete or a `get_note` returns an error that points to `list_notes`.
7. `tools.test.ts`: returns a readable error, not a success, for invalid input.

## 7. Deployment details

- **Worker name:** `learn-mcp-step-02` (`wrangler.jsonc`).
- **Deploy command:** `npm run deploy` (runs `wrangler deploy`).
- **KV setup:** the `NOTES` namespace is created with `npx wrangler kv namespace create NOTES`, and the id it prints goes into `wrangler.jsonc`.
- **Live URL:** `https://learn-mcp-step-02.learn-mcp-step01.workers.dev/mcp`, on my own Cloudflare account's `workers.dev` subdomain.
- **No secrets are needed.** The project has no environment variables or `.dev.vars` file.
- **Not committed:** `node_modules/`, `.wrangler/` and `.dev.vars` (covered by the repo's root `.gitignore`, per the comment in this step's `.gitignore`), and the generated `worker-configuration.d.ts` (listed in this step's `.gitignore`).

## 8. Actual Claude connector testing results

Tested in Claude, connected to the live URL above. Results as I observed them:

| Test | What was done | Result |
| --- | --- | --- |
| 1 | Created one customer note | Passed |
| 2 | Listed notes for `ACME-TEST-001` | Passed |
| 3 | Created four additional fictional customer notes | Passed |

These tests exercised `create_note` and `list_notes` in Claude. Screenshots and transcripts of them are not part of this project folder yet.

## 9. Remaining verification

Not yet tested, so not claimed as working:

- [ ] `get_note` in Claude
- [ ] `delete_note` in Claude (this tool is marked destructive, so Claude should ask for confirmation)
- [ ] The remaining tool-selection prompts in Claude (the step README asks for five realistic prompts that check the model picks the right notes tool each time; only the three tests above are recorded)
- [ ] The same tool-selection tests in ChatGPT (custom MCP server)

Still needed for the step's submission checklist (from the step README):

- [ ] Screenshots `claude.png` and `chatgpt.png` in this step's folder, showing the model choosing the right notes tool (cropped to remove anything private)
- [ ] Commit, tag `step-02-done` and push in GitHub Desktop, then the submission form

## 10. Safety notes and important implementation decisions

**Safety notes**

- **The endpoint is public and unauthenticated.** Anyone who has the URL can call all four tools, including `delete_note`. Use only fictional data (as in my Claude tests) and do not store anything real or private.
- **No secrets in the repo.** There are no API keys; the KV namespace id in `wrangler.jsonc` is a resource identifier, not a credential.
- **Delete is guarded by annotation, not by code.** `delete_note` is marked `destructiveHint: true`, which lets hosts ask the person to confirm. The server itself does not add a confirmation step.
- **Note text is untrusted data.** It is user-written, so `get_note` labels it as stored data and returns it in its own field, and no tool description tells the model to follow instructions found in notes.
- **Error details stay server-side.** KV failure details go to the logs, not to the model.
- **KV is eventually consistent** (a Cloudflare platform property): a change may take a moment to be visible from other locations. I have not tested this.

**Implementation decisions**

- **Stateless design kept from Step 01:** `createServer()` takes no arguments and builds a new `McpServer` per request; nothing is held at module level.
- **One tool per action** instead of one `notes` tool with an `action` string. Reads and writes are separate, which also matches Anthropic's connector review criteria.
- **Tight schemas** (enum for category, an id pattern, length limits, `limit` capped at 50) so the model cannot send values that do not exist.
- **Structured output plus text:** every tool returns `structuredContent` that matches its `outputSchema`, with a short readable text line alongside it. The output shapes are defined once in `schemas.ts`, so the declared schema and the returned data cannot drift apart.
- **Recoverable errors:** problems come back as `isError` results that name the next tool to call, instead of throwing.
- **A deliberately bad tool is kept as an example only:** `src/examples/bad-note-tool.ts` is never registered in `createServer()`, and a test confirms it is not listed. `COMPARISON.md` explains the differences.
- **Demo tools removed:** `greet` and `get_time` from Step 01 were deleted, as the step README asks.