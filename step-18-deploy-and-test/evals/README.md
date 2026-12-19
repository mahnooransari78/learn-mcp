# Tool-selection evals

These evals answer one question: **given a realistic request, does the assistant pick the right tool, with the right arguments, and show the right widget?**

There are 30 cases in `tool-choice.json`. They cover 29 of the server's 31 tools: `get_sales_summary` appears twice (by month and by product), and the two operator tools `compare_designs` and `embed_products` are left out on purpose. They are maintenance aids, not something a sales manager or sales staff member asks for, and `evals/tool-review.md` proposes moving them out of the client-facing toolset.

> `npm run evals` writes the latest results to `evals/results.md` (table) and `evals/results.json` (raw).
> The real-client check is in `evals/manual-pass.md`. Fill it in by hand: it is the only place widgets are verified in claude.ai and ChatGPT.

## Two parts, two questions

`npm run evals` runs both parts:

1. **Choice-only (all 30 cases).** The script reads the live tool definitions from the staging server's `tools/list`, sends each prompt to the Claude Messages API with those definitions, and checks which tool and arguments the model picks. **No tool runs on your server**, so write and destructive cases are safe and cheap. It also checks the widget each expected tool points at.
2. **Connector (9 read-only cases).** The script attaches the staging server to the Claude API through the [MCP connector](https://platform.claude.com/docs/en/agents-and-tools/mcp-connector). The model really calls the tools on staging and sees their results. The connector does not return MCP Apps widgets, so widgets are not checked here.

### Why the connector run is read-only

The connector executes tools for real. To keep it away from the company's data, the script sends an **allowlist** of tools whose definition has `annotations.readOnlyHint === true` and disables everything else with `default_config: { enabled: false }`. Write, destructive and operator tools cannot be called even if the model tries. The 9 connector cases only use read tools whose answers do not need a widget.

The connector run does spend Workers AI on the two semantic-search cases (`search_sales_policy`, `find_products`), and it counts against the 30-searches-a-minute per-user limit.

## Setup

Add these to `.dev.vars` in the step folder (it is ignored by Git — never commit it). `.dev.vars.example` has the same block with placeholders.

| Variable | Required | What it is |
| --- | --- | --- |
| `ANTHROPIC_API_KEY` | yes | From console.anthropic.com. |
| `EVAL_MCP_URL` | yes | The deployed step-18 `/mcp` URL, for example `https://learn-mcp-step-18.<your-subdomain>.workers.dev/mcp`. |
| `EVAL_MCP_TOKEN` | yes | An OAuth access token for that server. Run `npx @modelcontextprotocol/inspector`, connect to the URL, open **Auth Settings**, run the **Quick OAuth Flow**, and copy the `access_token`. Tokens expire; rerun the flow when the script says the token was refused. |
| `EVAL_MODEL` | no | Default `claude-sonnet-4-6`. Set any model your key can use. |
| `EVAL_API_VERSION` | no | Default `2026-10-21`. |
| `EVAL_MAX_TOKENS` | no | Default `1024`. |
| `EVAL_DELAY_MS` | no | Pause between requests in milliseconds. Default `0`. |

The server must be deployed on its own Workers URL (not `workers.dev` blocked by the connector). The connector requires a public `https://` URL.

## Commands

Run from `step-18-deploy-and-test/`:

```bash
npm run evals                       # both parts, all cases
npm run evals -- --part choice      # choice-only
npm run evals -- --part connector   # read-only connector run
npm run evals -- --only whats-new,policy-discount
npm run evals:dry                   # fetch tools, validate, print the first request of each part; spends nothing
npm run evals:dry -- --tools-file evals/tools.snapshot.json   # validate offline, no staging server needed
```

Other flags: `--save-tools <path>` writes the fetched `tools/list` to a file, `--out <path>` and `--json <path>` change the results paths, `--help` lists everything.

## What a run costs

One Claude API request per case (30 for choice-only, 9 for connector), plus Workers AI on the two semantic connector cases. The choice-only requests put a cache breakpoint on the tool catalogue, so after the first request the catalogue is read from the prompt cache instead of paid for again. The script prints token usage at the end of `evals/results.md`; check the current per-token price on the Claude pricing page. Running `--only` with a couple of case ids is the cheap way to check a description change.

## CI baseline gate (no Anthropic key required)

The `eval-staging` job in `.github/workflows/ci.yml` gates production without calling the Claude API. It runs two deterministic checks against the `staging` environment:

| Check | Command | Baseline | What it proves |
| --- | --- | --- | --- |
| Tool-case validation | `npm run evals:dry -- --tools-file evals/tools.snapshot.json` | 30/30 cases, 31/31 tools, 9/9 connector cases read-only | Every case in `evals/tool-choice.json` names an existing tool and widget, expects the right widget, and marks only read-only tools for the connector run against the saved tool snapshot. |
| Retrieval eval | `npm run eval:retrieval` with `APP_DATABASE_URL` set to the staging branch's `app_connector` connection string | 10/10 on-topic questions found in the top 3 (100%) and 2/2 off-topic questions abstained (100%) | The real search code with the deterministic test embedder finds the expected policy passage for every on-topic question and abstains on both off-topic questions against the staging data. |

The job fails and blocks production if either check fails, if the staging database secret is missing, or if either retrieval rate drops below its baseline. The tool-case check validates the eval set against `evals/tools.snapshot.json`, not the live staging `tools/list`, and neither check calls the Claude model: it cannot tell whether the model picks the right tool or arguments. The LLM choice/connector run (`npm run evals`) still needs a paid `ANTHROPIC_API_KEY` and a fresh OAuth `EVAL_MCP_TOKEN`, so CI keeps it as an optional extra step when both secrets and `STAGING_MCP_URL` are configured. Widgets and real-client behavior remain checked in `evals/manual-pass.md`.

The retrieval eval reads policy rows from the staging Neon branch into session-local temporary tables and re-embeds those copies with the test embedder; it never modifies the public tables.

## How matching works

Only the arguments listed under `expected.arguments` are checked; extra arguments the model sends are ignored. A plain string must match exactly. An object can be a matcher:

| Matcher | Meaning |
| --- | --- |
| `{ "$date": "today" }` | `today`, `yesterday`, `last_month_start` or `last_month_end`, resolved from the run date in UTC |
| `{ "$contains": "text" }` | the actual string contains `text`, ignoring case |
| `{ "$containsAny": ["a", "b"] }` | the actual string contains at least one of these, ignoring case |
| `{ "$oneOf": [...] }` | the actual value matches one of these |

Arrays are compared without regard to order, so a model may list order items in any order.

A case passes when the tool matches, every expected argument matches and (choice-only) the widget matches. The connector part additionally fails if the tool returned an error (`is_error`).

## Validation and the tool snapshot

Before any run, the script checks the eval set against the tools `tools/list` returns:

- every case id is unique and every expected tool exists;
- every expected widget matches the tool's `_meta.ui.resourceUri`;
- every case marked `connector: true` points at a tool with `readOnlyHint: true`, so a write tool cannot slip into the connector allowlist by mistake;
- `kind` and `readOnlyHint` agree, with a warning if they do not.

`evals/tools.snapshot.json` is a saved copy of `tools/list` for offline validation (`npm run evals:dry -- --tools-file evals/tools.snapshot.json`). Refresh it from staging with `npm run evals -- --save-tools evals/tools.snapshot.json --dry-run` after you change a tool definition.

## What the automated run cannot tell you

- **Widgets in real clients.** The Claude API connector returns tool results as content blocks only, and the choice-only part never executes anything. Whether claude.ai, Claude Desktop and ChatGPT render `sales-chart`, `orders-table` and `order-form` (or fall back to text) is checked in `evals/manual-pass.md`.
- **Confirmations.** Elicitation prompts for write and destructive tools, and the two-call fallback, happen in the client. The choice pass only checks that the right tool was chosen.
- **Real error paths** such as a member calling an admin tool (403) or a missing draft. The connector cases are chosen to avoid these; the manual pass covers role checks.
- **Host instructions from the [server instructions](https://modelcontextprotocol.io/specification/2026-07-28/basic/lifecycle) field.** The choice-only prompt uses a short system prompt instead. A real client blends the server's instructions, the tool descriptions and its own system prompt, so the manual pass is the final word.

## Adding or changing a case

Edit `evals/tool-choice.json`, then run `npm run evals:dry -- --tools-file evals/tools.snapshot.json` to catch typos before spending anything. Keep prompts realistic (a sales manager or staff member talking, not tool names), keep the expected arguments to what matters, and mark a case `connector: true` only when it is read-only and does not need a widget.

## Tool review

When a run shows a failure, or when you want to step back and look at the whole tool set, read `evals/tool-review.md`. It groups the overlaps and confusions the eval set is designed to expose and lists proposed merges, renames, removals and description changes. Each proposal is a decision for you; nothing changes until you approve it.
