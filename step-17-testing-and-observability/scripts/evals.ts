/**
 * Tool-selection evals for the Stockroom MCP server (step 17).
 *
 * Two parts, because they answer different questions:
 *
 *   choice    Read the live tool definitions from the staging server's tools/list, send
 *             each prompt to the Claude API as a normal tool-calling request, and check
 *             which tool and arguments the model chooses. Nothing runs on the server.
 *
 *   connector Attach the staging server through the Claude API's MCP connector. The model
 *             really runs the read-only tools. Write tools are disabled, and the connector
 *             does not return MCP Apps widgets, so widgets are checked in the manual pass.
 *
 * Usage (from the step folder):
 *   npm run evals                     # both parts, all cases
 *   npm run evals -- --part choice    # choice-only
 *   npm run evals -- --part connector # read-only connector run
 *   npm run evals -- --only whats-new,policy-discount
 *   npm run evals -- --dry-run        # fetch tools, validate, print requests, spend nothing
 *   npm run evals -- --dry-run --tools-file evals/tools.snapshot.json
 *
 * Configuration (.dev.vars, never committed):
 *   ANTHROPIC_API_KEY   required for a real run
 *   EVAL_MCP_URL        the deployed staging server, for example https://.../mcp
 *   EVAL_MCP_TOKEN      an OAuth access token for that server (MCP Inspector, Quick OAuth Flow)
 *   EVAL_MODEL          optional, default claude-sonnet-4-6
 *   EVAL_API_VERSION    optional, default 2026-10-21
 *   EVAL_MAX_TOKENS     optional, default 1024
 *   EVAL_DELAY_MS       optional, pause between requests, default 0
 *
 * A run costs a little: one Claude API request per choice case, plus one per connector
 * case, and the connector cases also spend Workers AI when they call search_sales_policy
 * or find_products. The script prints token usage per case so the cost is visible.
 */

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

const PROTOCOL_VERSION = "2026-07-28";
const MCP_BETA = "mcp-client-2025-11-20";
const ANTHROPIC_URL = "https://api.anthropic.com/v1/messages";
const EVAL_FILE = "evals/tool-choice.json";
const DEFAULT_OUT = "evals/results.md";
const DEFAULT_JSON = "evals/results.json";

// ---- Small types and guards ------------------------------------------------------------

type JsonObject = Record<string, unknown>;
type Part = "all" | "choice" | "connector";
type CaseKind = "read" | "write" | "destructive";

interface McpTool {
  name: string;
  title?: string;
  description?: string;
  inputSchema?: JsonObject;
  annotations?: JsonObject;
  _meta?: JsonObject;
}

interface EvalCase {
  id: string;
  persona: string;
  prompt: string;
  expected: {
    tool: string;
    arguments: JsonObject;
    widget: string | null;
  };
  kind: CaseKind;
  connector: boolean;
  notes?: string;
}

interface EvalSet {
  description: string;
  version: string;
  cases: EvalCase[];
}

interface Options {
  part: Part;
  dryRun: boolean;
  toolsFile: string | null;
  saveTools: string | null;
  only: Set<string>;
  out: string;
  jsonOut: string;
}

interface ToolUse {
  name: string;
  input: JsonObject;
  id?: string;
}

interface ToolResultBlock {
  toolUseId?: string;
  isError: boolean;
  text: string;
}

interface ToolRun {
  uses: ToolUse[];
  results: ToolResultBlock[];
  text: string;
}

interface Usage {
  input: number;
  output: number;
}

interface CaseResult {
  id: string;
  persona: string;
  prompt: string;
  expectedTool: string;
  expectedArguments: JsonObject;
  expectedWidget: string | null;
  kind: CaseKind;
  connector: boolean;
  actualTool: string | null;
  actualArguments: JsonObject | null;
  actualWidget: string | null;
  calledTools: string[];
  matchedTool: boolean;
  matchedArguments: boolean;
  matchedWidget: boolean;
  widgetChecked: boolean;
  pass: boolean;
  toolError: string | null;
  error: string | null;
  responseText: string;
  usage: Usage | null;
}

interface RunResults {
  generatedAt: string;
  server: string;
  model: string;
  protocolVersion: string;
  toolCount: number;
  choice: CaseResult[];
  connector: CaseResult[];
}

function isRecord(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function textField(value: unknown, name: string): string {
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error(`${name} must be a non-empty string`);
  }
  return value;
}

function optionalText(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function parseArguments(value: unknown, name: string): JsonObject {
  if (value === undefined) return {};
  if (!isRecord(value)) throw new Error(`${name} must be an object`);
  return value;
}

function parseKind(value: unknown, name: string): CaseKind {
  if (value === "read" || value === "write" || value === "destructive") return value;
  throw new Error(`${name} must be read, write or destructive`);
}

function parsePart(value: string | undefined): Part {
  if (value === "all" || value === "choice" || value === "connector") return value;
  throw new Error("--part must be all, choice or connector");
}

// ---- CLI --------------------------------------------------------------------------------

function usage(): string {
  return `Usage: npm run evals -- [options]

  --part <all|choice|connector>  Which part to run (default: all)
  --only <id,id>                 Run only these case ids
  --dry-run                      Validate and print requests; make no API calls
  --tools-file <path>            Read tools from a saved tools/list JSON instead of staging
  --save-tools <path>            Save the fetched tools/list to a JSON file
  --out <path>                   Markdown results path (default: ${DEFAULT_OUT})
  --json <path>                  JSON results path (default: ${DEFAULT_JSON})
  --help                         Show this help`;
}

function parseArgs(argv: string[]): Options {
  const options: Options = {
    part: "all",
    dryRun: false,
    toolsFile: null,
    saveTools: null,
    only: new Set<string>(),
    out: DEFAULT_OUT,
    jsonOut: DEFAULT_JSON,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--help" || arg === "-h") {
      console.log(usage());
      process.exit(0);
    }
    if (arg === "--dry-run") {
      options.dryRun = true;
      continue;
    }
    if (arg === "--part" || arg.startsWith("--part=")) {
      const value = arg === "--part" ? argv[index + 1] : arg.slice("--part=".length);
      if (arg === "--part") index += 1;
      options.part = parsePart(value);
      continue;
    }
    if (arg === "--only" || arg.startsWith("--only=")) {
      const value = arg === "--only" ? argv[index + 1] : arg.slice("--only=".length);
      if (arg === "--only") index += 1;
      if (!value) throw new Error("--only needs a comma-separated list of case ids");
      for (const id of value.split(",").map((part) => part.trim()).filter(Boolean)) {
        options.only.add(id);
      }
      continue;
    }
    if (arg === "--tools-file" || arg.startsWith("--tools-file=")) {
      const value = arg === "--tools-file" ? argv[index + 1] : arg.slice("--tools-file=".length);
      if (arg === "--tools-file") index += 1;
      if (!value) throw new Error("--tools-file needs a path");
      options.toolsFile = value;
      continue;
    }
    if (arg === "--save-tools" || arg.startsWith("--save-tools=")) {
      const value = arg === "--save-tools" ? argv[index + 1] : arg.slice("--save-tools=".length);
      if (arg === "--save-tools") index += 1;
      if (!value) throw new Error("--save-tools needs a path");
      options.saveTools = value;
      continue;
    }
    if (arg === "--out" || arg.startsWith("--out=")) {
      const value = arg === "--out" ? argv[index + 1] : arg.slice("--out=".length);
      if (arg === "--out") index += 1;
      if (!value) throw new Error("--out needs a path");
      options.out = value;
      continue;
    }
    if (arg === "--json" || arg.startsWith("--json=")) {
      const value = arg === "--json" ? argv[index + 1] : arg.slice("--json=".length);
      if (arg === "--json") index += 1;
      if (!value) throw new Error("--json needs a path");
      options.jsonOut = value;
      continue;
    }
    throw new Error(`Unknown option: ${arg}\n\n${usage()}`);
  }

  return options;
}

// ---- Configuration ----------------------------------------------------------------------

function requiredEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(
      `${name} is not set. Add it to .dev.vars (never commit it) and run npm run evals again.`,
    );
  }
  return value;
}

function modelName(): string {
  return process.env.EVAL_MODEL?.trim() || "claude-sonnet-4-6";
}

function apiVersion(): string {
  return process.env.EVAL_API_VERSION?.trim() || "2026-10-21";
}

function maxTokens(): number {
  const value = Number(process.env.EVAL_MAX_TOKENS ?? "1024");
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : 1024;
}

function delayMs(): number {
  const value = Number(process.env.EVAL_DELAY_MS ?? "0");
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

function mcpUrl(): string {
  const raw = requiredEnv("EVAL_MCP_URL");
  const url = new URL(raw);
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new Error("EVAL_MCP_URL must be an http(s) URL");
  }
  return raw;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

// ---- Reading the eval set and the tool catalogue ---------------------------------------

// Windows editors (and PowerShell's Set-Content) may add a UTF-8 BOM. JSON.parse rejects
// it, so remove one leading BOM before parsing. This applies to hand-edited eval files too.
async function readJsonFile(path: string): Promise<unknown> {
  const text = await readFile(path, "utf8");
  return JSON.parse(text.replace(/^\uFEFF/, ""));
}

async function loadEvalSet(path: string): Promise<EvalSet> {
  const parsed = await readJsonFile(path);
  if (!isRecord(parsed)) throw new Error(`${path} must contain a JSON object`);
  if (!Array.isArray(parsed.cases)) throw new Error(`${path} needs a cases array`);

  const cases = parsed.cases.map((value, index) => {
    const label = `cases[${index}]`;
    if (!isRecord(value)) throw new Error(`${label} must be an object`);
    if (!isRecord(value.expected)) throw new Error(`${label}.expected must be an object`);
    const widget = value.expected.widget;
    if (widget !== null && typeof widget !== "string") {
      throw new Error(`${label}.expected.widget must be a string or null`);
    }
    return {
      id: textField(value.id, `${label}.id`),
      persona: textField(value.persona, `${label}.persona`),
      prompt: textField(value.prompt, `${label}.prompt`),
      expected: {
        tool: textField(value.expected.tool, `${label}.expected.tool`),
        arguments: parseArguments(value.expected.arguments, `${label}.expected.arguments`),
        widget,
      },
      kind: parseKind(value.kind, `${label}.kind`),
      connector: value.connector === true,
      notes: optionalText(value.notes),
    } satisfies EvalCase;
  });

  return {
    description: typeof parsed.description === "string" ? parsed.description : "",
    version: typeof parsed.version === "string" ? parsed.version : "1.0.0",
    cases,
  };
}

function toMcpTool(value: unknown): McpTool {
  if (!isRecord(value) || typeof value.name !== "string") {
    throw new Error("tools/list returned a tool without a name");
  }
  return {
    name: value.name,
    ...(typeof value.title === "string" ? { title: value.title } : {}),
    ...(typeof value.description === "string" ? { description: value.description } : {}),
    ...(isRecord(value.inputSchema) ? { inputSchema: value.inputSchema } : {}),
    ...(isRecord(value.annotations) ? { annotations: value.annotations } : {}),
    ...(isRecord(value._meta) ? { _meta: value._meta } : {}),
  };
}

async function loadToolsFile(path: string): Promise<McpTool[]> {
  const parsed = await readJsonFile(path);
  const tools = Array.isArray(parsed)
    ? parsed
    : isRecord(parsed) && Array.isArray(parsed.tools)
      ? parsed.tools
      : null;
  if (!tools) throw new Error(`${path} must contain an array or an object with a tools array`);
  return tools.map(toMcpTool);
}

function parseRpcBody(text: string): unknown {
  // The Streamable HTTP transport may answer as JSON or as a server-sent event.
  const dataLines = text
    .split(/\r?\n/)
    .filter((line) => line.startsWith("data:"))
    .map((line) => line.slice("data:".length).trim());
  const jsonText = dataLines.length > 0 ? dataLines[dataLines.length - 1] : text.trim();
  return JSON.parse(jsonText);
}

async function fetchToolsFromStaging(): Promise<McpTool[]> {
  const url = mcpUrl();
  const token = requiredEnv("EVAL_MCP_TOKEN");
  const tools: McpTool[] = [];
  let cursor: string | undefined;

  do {
    const body = {
      jsonrpc: "2.0",
      id: tools.length + 1,
      method: "tools/list",
      params: cursor ? { cursor } : {},
    };
    const response = await fetch(url, {
      method: "POST",
      headers: {
        accept: "application/json, text/event-stream",
        "content-type": "application/json",
        "mcp-protocol-version": PROTOCOL_VERSION,
        "mcp-method": "tools/list",
        authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(body),
    });
    const raw = await response.text();

    if (response.status === 401 || response.status === 403) {
      throw new Error(
        `tools/list was refused (${response.status}). EVAL_MCP_TOKEN is missing, expired or ` +
          "not issued for this server. Run the MCP Inspector's Quick OAuth Flow again and " +
          "update EVAL_MCP_TOKEN.",
      );
    }
    if (response.status === 404) {
      throw new Error(
        `tools/list returned 404 for ${url}. EVAL_MCP_URL must be the deployed /mcp endpoint.`,
      );
    }
    if (!response.ok) {
      throw new Error(`tools/list failed (${response.status}): ${raw.slice(0, 300)}`);
    }

    let payload: unknown;
    try {
      payload = parseRpcBody(raw);
    } catch {
      throw new Error(`tools/list did not return JSON or an SSE data event: ${raw.slice(0, 200)}`);
    }
    if (!isRecord(payload)) throw new Error("tools/list returned an unexpected body");
    if (isRecord(payload.error)) {
      const message = typeof payload.error.message === "string" ? payload.error.message : "unknown error";
      throw new Error(`tools/list returned a JSON-RPC error: ${message}`);
    }
    if (!isRecord(payload.result) || !Array.isArray(payload.result.tools)) {
      throw new Error("tools/list result has no tools array");
    }
    for (const tool of payload.result.tools) tools.push(toMcpTool(tool));
    cursor = typeof payload.result.nextCursor === "string" ? payload.result.nextCursor : undefined;
  } while (cursor);

  return tools;
}

async function saveTools(path: string, tools: McpTool[]): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const body = {
    description:
      "Saved tools/list snapshot for offline eval validation. Refresh it from staging when tools change.",
    protocolVersion: PROTOCOL_VERSION,
    tools,
  };
  await writeFile(path, `${JSON.stringify(body, null, 2)}\n`, "utf8");
}

// ---- Reading a tool definition ---------------------------------------------------------

function isReadOnly(tool: McpTool | undefined): boolean {
  return tool?.annotations?.readOnlyHint === true;
}

function widgetName(tool: McpTool | undefined): string | null {
  if (!tool?._meta) return null;
  const ui = isRecord(tool._meta.ui) ? tool._meta.ui : undefined;
  const nested = typeof ui?.resourceUri === "string" ? ui.resourceUri : undefined;
  const flat = typeof tool._meta["ui/resourceUri"] === "string" ? tool._meta["ui/resourceUri"] : undefined;
  const uri = nested ?? flat;
  if (!uri) return null;
  const file = uri.split("/").pop();
  return file ? file.replace(/\.html$/, "") : null;
}

// ---- Argument matching -----------------------------------------------------------------

function resolveDateToken(token: string, now: Date): string {
  const day = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  switch (token) {
    case "today":
      return isoDate(day);
    case "yesterday":
      day.setUTCDate(day.getUTCDate() - 1);
      return isoDate(day);
    case "last_month_start":
      return isoDate(new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth() - 1, 1)));
    case "last_month_end":
      return isoDate(new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), 0)));
    default:
      throw new Error(`Unknown $date token: ${token}`);
  }
}

function matchValue(expected: unknown, actual: unknown, now: Date): boolean {
  if (isRecord(expected)) {
    if (typeof expected.$date === "string") {
      return typeof actual === "string" && actual === resolveDateToken(expected.$date, now);
    }
    if (typeof expected.$contains === "string") {
      return (
        typeof actual === "string" &&
        actual.toLowerCase().includes(expected.$contains.toLowerCase())
      );
    }
    if (Array.isArray(expected.$containsAny)) {
      if (typeof actual !== "string") return false;
      const haystack = actual.toLowerCase();
      return expected.$containsAny.some(
        (needle) => typeof needle === "string" && haystack.includes(needle.toLowerCase()),
      );
    }
    if (Array.isArray(expected.$oneOf)) {
      return expected.$oneOf.some((candidate) => matchValue(candidate, actual, now));
    }
    if (!isRecord(actual)) return false;
    return Object.entries(expected).every(
      ([key, value]) => key in actual && matchValue(value, actual[key], now),
    );
  }

  if (Array.isArray(expected)) {
    if (!Array.isArray(actual) || actual.length !== expected.length) return false;
    // Order-insensitive: each expected item must match one remaining actual item.
    const remaining = [...actual];
    for (const item of expected) {
      const index = remaining.findIndex((candidate) => matchValue(item, candidate, now));
      if (index === -1) return false;
      remaining.splice(index, 1);
    }
    return true;
  }

  if (typeof expected === "string" && typeof actual === "string") {
    return expected === actual;
  }
  return expected === actual;
}

function matchArguments(expected: JsonObject, actual: JsonObject, now: Date): boolean {
  return Object.entries(expected).every(
    ([key, value]) => key in actual && matchValue(value, actual[key], now),
  );
}

// ---- Claude API ------------------------------------------------------------------------

interface AnthropicResponse {
  content: unknown[];
  usage?: { input_tokens?: unknown; output_tokens?: unknown };
  stop_reason?: unknown;
}

function isAnthropicResponse(value: unknown): value is AnthropicResponse {
  return isRecord(value) && Array.isArray(value.content);
}

function usageOf(response: AnthropicResponse): Usage {
  const input = response.usage?.input_tokens;
  const output = response.usage?.output_tokens;
  return {
    input: typeof input === "number" ? input : 0,
    output: typeof output === "number" ? output : 0,
  };
}

async function callAnthropic(
  body: JsonObject,
  useMcpBeta: boolean,
): Promise<AnthropicResponse> {
  const apiKey = requiredEnv("ANTHROPIC_API_KEY");
  const headers: Record<string, string> = {
    "content-type": "application/json",
    "x-api-key": apiKey,
    "anthropic-version": apiVersion(),
  };
  if (useMcpBeta) headers["anthropic-beta"] = MCP_BETA;

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const response = await fetch(ANTHROPIC_URL, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    });
    const raw = await response.text();
    let parsed: unknown = null;
    try {
      parsed = JSON.parse(raw);
    } catch {
      parsed = null;
    }

    if (response.ok && isAnthropicResponse(parsed)) return parsed;

    if ((response.status === 429 || response.status >= 500) && attempt < 2) {
      await sleep(1000 * (attempt + 1));
      continue;
    }

    const errorMessage =
      isRecord(parsed) && isRecord(parsed.error) && typeof parsed.error.message === "string"
        ? parsed.error.message
        : raw.slice(0, 300);
    throw new Error(`Claude API ${response.status}: ${errorMessage}`);
  }

  throw new Error("Claude API request failed after three attempts");
}

function extractToolRun(response: AnthropicResponse): ToolRun {
  const uses: ToolUse[] = [];
  const results: ToolResultBlock[] = [];
  const texts: string[] = [];

  for (const block of response.content) {
    if (!isRecord(block)) continue;
    if (
      (block.type === "tool_use" || block.type === "mcp_tool_use") &&
      typeof block.name === "string"
    ) {
      uses.push({
        name: block.name,
        input: isRecord(block.input) ? block.input : {},
        ...(typeof block.id === "string" ? { id: block.id } : {}),
      });
    } else if (block.type === "mcp_tool_result") {
      results.push({
        ...(typeof block.tool_use_id === "string" ? { toolUseId: block.tool_use_id } : {}),
        isError: block.is_error === true,
        text: contentText(block.content),
      });
    } else if (block.type === "text" && typeof block.text === "string") {
      texts.push(block.text);
    }
  }

  return { uses, results, text: texts.join("\n") };
}

function contentText(value: unknown): string {
  if (typeof value === "string") return value;
  if (!Array.isArray(value)) return "";
  return value
    .map((part) => {
      if (!isRecord(part)) return "";
      return part.type === "text" && typeof part.text === "string" ? part.text : "";
    })
    .filter(Boolean)
    .join("\n");
}

function toolErrorFor(run: ToolRun, toolUseId?: string): string | null {
  const relevant = toolUseId
    ? run.results.filter((result) => result.toolUseId === toolUseId)
    : run.results;
  const error = relevant.find((result) => result.isError);
  return error ? error.text || "The tool returned an error." : null;
}

// ---- Requests --------------------------------------------------------------------------

function systemPrompt(now: Date, part: "choice" | "connector"): string {
  const today = isoDate(now);
  const common =
    "You are Stockroom's sales assistant. The signed-in company and user are already known " +
    "from the connection; never ask for a company or user id. Today is " +
    `${today} (UTC). `;
  if (part === "choice") {
    return (
      common +
      "Choose the single tool that best fulfils the user's request and fill in its arguments " +
      "from the message. Do not call more than one tool. If no tool fits, answer without " +
      "calling one."
    );
  }
  return (
    common +
    "Use the attached Stockroom tools. This run enables read-only tools only, so never " +
    "attempt a write. Use the tool whose description best matches the request, and answer " +
    "with what it returns."
  );
}

function toAnthropicTool(tool: McpTool): JsonObject {
  const source = isRecord(tool.inputSchema) ? tool.inputSchema : {};
  const schema: JsonObject = { ...source };
  // The MCP tool schema advertises draft 2020-12. The Messages API only needs the JSON
  // Schema keywords, so drop the meta key rather than relying on it being ignored.
  delete schema.$schema;
  if (schema.type !== "object") schema.type = "object";
  if (!isRecord(schema.properties)) schema.properties = {};
  return {
    name: tool.name,
    description: tool.description ?? "",
    input_schema: schema,
  };
}

function choiceBody(tool: McpTool[], evalCase: EvalCase, now: Date): JsonObject {
  const anthropicTools = tool.map(toAnthropicTool);
  // The catalogue is the same in every request. Put one cache breakpoint at its end so
  // the 30 prompts reuse the cached prefix instead of paying for it 30 times.
  if (anthropicTools.length > 0) {
    anthropicTools[anthropicTools.length - 1].cache_control = { type: "ephemeral" };
  }
  return {
    model: modelName(),
    max_tokens: maxTokens(),
    temperature: 0,
    system: systemPrompt(now, "choice"),
    tools: anthropicTools,
    tool_choice: { type: "auto", disable_parallel_tool_use: true },
    messages: [{ role: "user", content: evalCase.prompt }],
  };
}

function connectorBody(
  url: string,
  token: string,
  tools: McpTool[],
  evalCase: EvalCase,
  now: Date,
): JsonObject {
  const readOnly = tools.filter((tool) => isReadOnly(tool));
  const configs: Record<string, { enabled: boolean }> = {};
  for (const tool of readOnly) configs[tool.name] = { enabled: true };

  return {
    model: modelName(),
    max_tokens: maxTokens(),
    temperature: 0,
    system: systemPrompt(now, "connector"),
    messages: [{ role: "user", content: evalCase.prompt }],
    mcp_servers: [
      {
        type: "url",
        url,
        name: "stockroom",
        authorization_token: token,
      },
    ],
    tools: [
      {
        type: "mcp_toolset",
        mcp_server_name: "stockroom",
        // Allowlist, not denylist: anything that is not explicitly read-only stays off.
        default_config: { enabled: false },
        configs,
      },
    ],
  };
}

// ---- Running the two parts -------------------------------------------------------------

function selectedCases(cases: EvalCase[], options: Options): EvalCase[] {
  if (options.only.size === 0) return cases;
  return cases.filter((evalCase) => options.only.has(evalCase.id));
}

async function runChoice(
  cases: EvalCase[],
  tools: McpTool[],
  toolMap: Map<string, McpTool>,
  now: Date,
): Promise<CaseResult[]> {
  const results: CaseResult[] = [];

  for (const evalCase of cases) {
    process.stdout.write(`[choice] ${evalCase.id} ... `);
    try {
      const response = await callAnthropic(choiceBody(tools, evalCase, now), false);
      const run = extractToolRun(response);
      const chosen = run.uses[0] ?? null;
      const actualTool = chosen?.name ?? null;
      const actualArguments = chosen?.input ?? null;
      const matchedTool = actualTool === evalCase.expected.tool;
      const matchedArguments =
        matchedTool && matchArguments(evalCase.expected.arguments, actualArguments ?? {}, now);
      const actualWidget = actualTool ? widgetName(toolMap.get(actualTool)) : null;
      const matchedWidget = actualWidget === evalCase.expected.widget;
      const pass = matchedTool && matchedArguments && matchedWidget;

      results.push({
        id: evalCase.id,
        persona: evalCase.persona,
        prompt: evalCase.prompt,
        expectedTool: evalCase.expected.tool,
        expectedArguments: evalCase.expected.arguments,
        expectedWidget: evalCase.expected.widget,
        kind: evalCase.kind,
        connector: evalCase.connector,
        actualTool,
        actualArguments,
        actualWidget,
        calledTools: run.uses.map((use) => use.name),
        matchedTool,
        matchedArguments,
        matchedWidget,
        widgetChecked: true,
        pass,
        toolError: null,
        error: null,
        responseText: run.text,
        usage: usageOf(response),
      });
      console.log(pass ? "pass" : `FAIL (got ${actualTool ?? "no tool"})`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      results.push({
        id: evalCase.id,
        persona: evalCase.persona,
        prompt: evalCase.prompt,
        expectedTool: evalCase.expected.tool,
        expectedArguments: evalCase.expected.arguments,
        expectedWidget: evalCase.expected.widget,
        kind: evalCase.kind,
        connector: evalCase.connector,
        actualTool: null,
        actualArguments: null,
        actualWidget: null,
        calledTools: [],
        matchedTool: false,
        matchedArguments: false,
        matchedWidget: false,
        widgetChecked: true,
        pass: false,
        toolError: null,
        error: message,
        responseText: "",
        usage: null,
      });
      console.log(`ERROR (${message})`);
    }
    if (delayMs() > 0) await sleep(delayMs());
  }

  return results;
}

async function runConnector(
  cases: EvalCase[],
  tools: McpTool[],
  now: Date,
): Promise<CaseResult[]> {
  const url = mcpUrl();
  if (!url.startsWith("https://")) {
    throw new Error("The MCP connector requires a public https:// URL, not " + url);
  }
  const token = requiredEnv("EVAL_MCP_TOKEN");
  const results: CaseResult[] = [];

  for (const evalCase of cases) {
    process.stdout.write(`[connector] ${evalCase.id} ... `);
    try {
      const response = await callAnthropic(connectorBody(url, token, tools, evalCase, now), true);
      const run = extractToolRun(response);
      const chosen =
        run.uses.find((use) => use.name === evalCase.expected.tool) ?? run.uses[0] ?? null;
      const actualTool = chosen?.name ?? null;
      const actualArguments = chosen?.input ?? null;
      const matchedTool = run.uses.some((use) => use.name === evalCase.expected.tool);
      const matchedArguments =
        matchedTool && matchArguments(evalCase.expected.arguments, actualArguments ?? {}, now);
      const toolError = toolErrorFor(run, chosen?.id);
      const pass = matchedTool && matchedArguments && toolError === null;

      results.push({
        id: evalCase.id,
        persona: evalCase.persona,
        prompt: evalCase.prompt,
        expectedTool: evalCase.expected.tool,
        expectedArguments: evalCase.expected.arguments,
        expectedWidget: evalCase.expected.widget,
        kind: evalCase.kind,
        connector: evalCase.connector,
        actualTool,
        actualArguments,
        actualWidget: null,
        calledTools: run.uses.map((use) => use.name),
        matchedTool,
        matchedArguments,
        matchedWidget: evalCase.expected.widget === null,
        widgetChecked: false,
        pass,
        toolError,
        error: null,
        responseText: run.text,
        usage: usageOf(response),
      });
      console.log(pass ? "pass" : `FAIL (got ${actualTool ?? "no tool"})`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      results.push({
        id: evalCase.id,
        persona: evalCase.persona,
        prompt: evalCase.prompt,
        expectedTool: evalCase.expected.tool,
        expectedArguments: evalCase.expected.arguments,
        expectedWidget: evalCase.expected.widget,
        kind: evalCase.kind,
        connector: evalCase.connector,
        actualTool: null,
        actualArguments: null,
        actualWidget: null,
        calledTools: [],
        matchedTool: false,
        matchedArguments: false,
        matchedWidget: false,
        widgetChecked: false,
        pass: false,
        toolError: null,
        error: message,
        responseText: "",
        usage: null,
      });
      console.log(`ERROR (${message})`);
    }
    if (delayMs() > 0) await sleep(delayMs());
  }

  return results;
}

// ---- Validation ------------------------------------------------------------------------

function validateEvalSet(
  evalSet: EvalSet,
  toolMap: Map<string, McpTool>,
  options: Options,
): void {
  const ids = new Set<string>();
  for (const evalCase of evalSet.cases) {
    if (ids.has(evalCase.id)) throw new Error(`Duplicate eval case id: ${evalCase.id}`);
    ids.add(evalCase.id);

    const tool = toolMap.get(evalCase.expected.tool);
    if (!tool) {
      throw new Error(
        `Case ${evalCase.id} expects ${evalCase.expected.tool}, but tools/list did not return it.`,
      );
    }
    if (evalCase.expected.widget !== null && widgetName(tool) !== evalCase.expected.widget) {
      throw new Error(
        `Case ${evalCase.id} expects widget ${evalCase.expected.widget}, but ` +
          `${tool.name} points at ${widgetName(tool) ?? "no widget"}.`,
      );
    }
    if (evalCase.expected.widget === null && widgetName(tool) !== null) {
      throw new Error(
        `Case ${evalCase.id} expects no widget, but ${tool.name} shows ` +
          `${widgetName(tool)}. Either expect that widget or pick a tool without one.`,
      );
    }
    if (evalCase.connector && !isReadOnly(tool)) {
      throw new Error(
        `Case ${evalCase.id} is marked for the connector run but ${tool.name} is not read-only. ` +
          "Write tools must stay out of the connector run.",
      );
    }
    if (evalCase.kind === "read" && !isReadOnly(tool)) {
      console.warn(
        `[warn] ${evalCase.id} is marked read but ${tool.name} is not annotated readOnlyHint.`,
      );
    }
    if (evalCase.kind !== "read" && isReadOnly(tool)) {
      console.warn(
        `[warn] ${evalCase.id} is marked ${evalCase.kind} but ${tool.name} is annotated readOnlyHint.`,
      );
    }
  }
  for (const id of options.only) {
    if (!ids.has(id)) throw new Error(`--only names an unknown case: ${id}`);
  }
  const connectorCases = evalSet.cases.filter((evalCase) => evalCase.connector);
  if (connectorCases.length === 0) {
    console.warn("[warn] No cases are marked connector:true; the connector part will do nothing.");
  }
}

// ---- Results ---------------------------------------------------------------------------

function codeCell(value: string): string {
  const oneLine = value.replace(/\r?\n/g, " ");
  return `\`${oneLine.replace(/`/g, "\\`").replace(/\|/g, "\\|")}\``;
}

function textCell(value: string): string {
  return value.replace(/\r?\n/g, " ").replace(/\|/g, "\\|").trim();
}

function formatArguments(args: JsonObject | null): string {
  if (!args) return "—";
  return codeCell(JSON.stringify(args));
}

function formatExpected(evalCase: CaseResult): string {
  const args = Object.keys(evalCase.expectedArguments).length
    ? ` ${codeCell(JSON.stringify(evalCase.expectedArguments))}`
    : "";
  return `${codeCell(evalCase.expectedTool)}${args}`;
}

function formatActual(evalCase: CaseResult): string {
  if (evalCase.error) return `error: ${textCell(evalCase.error)}`;
  if (!evalCase.actualTool) return "*(no tool call)*";
  const args = evalCase.actualArguments
    ? ` ${codeCell(JSON.stringify(evalCase.actualArguments))}`
    : "";
  return `${codeCell(evalCase.actualTool)}${args}`;
}

function summaryLine(label: string, results: CaseResult[]): string {
  const passed = results.filter((result) => result.pass).length;
  return `${label}: **${passed}/${results.length}** passed`;
}

function passCount(results: CaseResult[]): string {
  const passed = results.filter((result) => result.pass).length;
  return `${passed}/${results.length}`;
}

function renderMarkdown(results: RunResults): string {
  const lines: string[] = [];
  lines.push("# Eval results: tool selection", "");
  lines.push(`Generated: ${results.generatedAt}`);
  lines.push(`Server: \`${results.server}\``);
  lines.push(`Model: \`${results.model}\``);
  lines.push(`Tools read from \`tools/list\`: ${results.toolCount}`);
  lines.push("");
  lines.push("## Summary", "");
  lines.push("| Part | Result |");
  lines.push("| --- | --- |");
  lines.push(`| Choice-only | ${passCount(results.choice)} |`);
  lines.push(`| Connector (read-only) | ${passCount(results.connector)} |`);
  lines.push("");
  lines.push(
    "The connector does not return MCP Apps widgets, so the widget column is checked only " +
      "in the choice-only run and in `evals/manual-pass.md`.",
  );
  lines.push("");

  lines.push("## Part 1: choice-only (no tools run)", "");
  lines.push("| # | Persona | Prompt | Expected tool and arguments | Widget | Chosen tool and arguments | Result |");
  lines.push("| ---: | --- | --- | --- | --- | --- | --- |");
  results.choice.forEach((result, index) => {
    lines.push(
      `| ${index + 1} | ${textCell(result.persona)} | ${textCell(result.prompt)} | ` +
        `${formatExpected(result)} | ${result.expectedWidget ?? "—"} | ${formatActual(result)} | ` +
        `${result.pass ? "✅" : "❌"} |`,
    );
  });
  lines.push("");
  if (results.choice.some((result) => !result.pass)) {
    lines.push("### Choice mismatches", "");
    for (const result of results.choice.filter((item) => !item.pass)) {
      lines.push(
        `- **${result.id}**: expected \`${result.expectedTool}\`, got ` +
          `${result.actualTool ? `\`${result.actualTool}\`` : "no tool call"}. ` +
          `${result.error ? `Error: ${result.error}. ` : ""}` +
          `${result.matchedTool && !result.matchedArguments ? "Tool matched but arguments did not. " : ""}` +
          `${result.matchedTool && result.matchedArguments && !result.matchedWidget ? "Tool and arguments matched but the widget did not. " : ""}`,
      );
    }
    lines.push("");
  }

  lines.push("## Part 2: connector (read-only tools really run)", "");
  lines.push("| # | Persona | Prompt | Expected tool and arguments | Tools called | Tool result | Result |");
  lines.push("| ---: | --- | --- | --- | --- | --- | --- |");
  results.connector.forEach((result, index) => {
    const called = result.calledTools.length
      ? result.calledTools.map((name) => `\`${name}\``).join(", ")
      : "—";
    const toolResult = result.toolError
      ? `error: ${textCell(result.toolError)}`
      : result.error
        ? `error: ${textCell(result.error)}`
        : result.pass
          ? "ok"
          : "—";
    lines.push(
      `| ${index + 1} | ${textCell(result.persona)} | ${textCell(result.prompt)} | ` +
        `${formatExpected(result)} | ${called} | ${toolResult} | ${result.pass ? "✅" : "❌"} |`,
    );
  });
  lines.push("");
  if (results.connector.some((result) => !result.pass)) {
    lines.push("### Connector mismatches", "");
    for (const result of results.connector.filter((item) => !item.pass)) {
      lines.push(
        `- **${result.id}**: expected \`${result.expectedTool}\`, called ` +
          `${result.calledTools.length ? result.calledTools.map((name) => `\`${name}\``).join(", ") : "no tool"}. ` +
          `${result.toolError ? `Tool error: ${result.toolError}. ` : ""}` +
          `${result.error ? `Request error: ${result.error}. ` : ""}` +
          `${result.matchedTool && !result.matchedArguments ? "Tool matched but arguments did not. " : ""}`,
      );
    }
    lines.push("");
  }

  const totalUsage = [...results.choice, ...results.connector].reduce(
    (total, result) => ({
      input: total.input + (result.usage?.input ?? 0),
      output: total.output + (result.usage?.output ?? 0),
    }),
    { input: 0, output: 0 },
  );
  lines.push("## Token usage", "");
  lines.push(
    `Input tokens: ${totalUsage.input.toLocaleString()} · Output tokens: ${totalUsage.output.toLocaleString()}`,
  );
  lines.push("");
  lines.push(
    "Cost depends on the model you set in `EVAL_MODEL`; check the current price on the " +
      "Claude platform pricing page.",
  );
  lines.push("");
  lines.push("## Manual pass", "");
  lines.push(
    "Fill in `evals/manual-pass.md` for claude.ai, Claude Desktop and ChatGPT. The manual " +
      "pass is the only place widgets are checked in the real clients.",
  );
  lines.push("");
  return `${lines.join("\n")}\n`;
}

function renderJson(results: RunResults): string {
  return `${JSON.stringify(results, null, 2)}\n`;
}

async function writeResults(results: RunResults, options: Options): Promise<void> {
  await mkdir(dirname(options.out), { recursive: true });
  await writeFile(options.out, renderMarkdown(results), "utf8");
  await mkdir(dirname(options.jsonOut), { recursive: true });
  await writeFile(options.jsonOut, renderJson(results), "utf8");
}

// ---- Dry run ---------------------------------------------------------------------------

function printDryRun(
  evalSet: EvalSet,
  tools: McpTool[],
  options: Options,
  now: Date,
): void {
  const cases = selectedCases(evalSet.cases, options);
  const connector = cases.filter((evalCase) => evalCase.connector);
  const readOnly = tools.filter((tool) => isReadOnly(tool));

  console.log("");
  console.log("Dry run: no Claude API request was made.");
  console.log(`Eval set: ${evalSet.cases.length} cases (${evalSet.version})`);
  console.log(`Selected: ${cases.length} cases; connector run: ${connector.length} read-only cases`);
  console.log(`Tools from tools/list: ${tools.length}`);
  console.log(`Read-only tools available to the connector: ${readOnly.length}`);
  console.log(`Read-only: ${readOnly.map((tool) => tool.name).join(", ")}`);
  console.log("");

  const firstChoice = cases[0];
  if (firstChoice) {
    console.log("--- First choice-only request (token redacted) ---");
    console.log(JSON.stringify(choiceBody(tools, firstChoice, now), null, 2));
    console.log("");
  }

  const firstConnector = connector[0];
  if (firstConnector) {
    const token = process.env.EVAL_MCP_TOKEN?.trim() || "REDACTED";
    const url = process.env.EVAL_MCP_URL?.trim() || "https://staging.example.com/mcp";
    const body = connectorBody(url, token, tools, firstConnector, now);
    // Never print a real token, even in a dry run.
    const servers: unknown[] = Array.isArray(body.mcp_servers) ? body.mcp_servers : [];
    for (const server of servers) {
      if (isRecord(server) && "authorization_token" in server) {
        server.authorization_token = "REDACTED";
      }
    }
    console.log("--- First connector request (token redacted) ---");
    console.log(JSON.stringify(body, null, 2));
    console.log("");
  }

  console.log("Validation passed. Set ANTHROPIC_API_KEY, EVAL_MCP_URL and EVAL_MCP_TOKEN to run.");
}

// ---- Main ------------------------------------------------------------------------------

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  const evalSet = await loadEvalSet(EVAL_FILE);
  const tools = options.toolsFile
    ? await loadToolsFile(options.toolsFile)
    : await fetchToolsFromStaging();
  if (options.saveTools) {
    await saveTools(options.saveTools, tools);
    console.log(`Saved ${tools.length} tools to ${options.saveTools}`);
  }

  const toolMap = new Map(tools.map((tool) => [tool.name, tool]));
  validateEvalSet(evalSet, toolMap, options);
  const now = new Date();

  if (options.dryRun) {
    printDryRun(evalSet, tools, options, now);
    return;
  }

  const cases = selectedCases(evalSet.cases, options);
  const results: RunResults = {
    generatedAt: now.toISOString(),
    server: process.env.EVAL_MCP_URL?.trim() || "(tools file)",
    model: modelName(),
    protocolVersion: PROTOCOL_VERSION,
    toolCount: tools.length,
    choice: [],
    connector: [],
  };

  if (options.part === "all" || options.part === "choice") {
    results.choice = await runChoice(cases, tools, toolMap, now);
  }
  if (options.part === "all" || options.part === "connector") {
    const connectorCases = cases.filter((evalCase) => evalCase.connector);
    results.connector = await runConnector(connectorCases, tools, now);
  }

  await writeResults(results, options);
  console.log("");
  console.log(summaryLine("Choice-only", results.choice));
  console.log(summaryLine("Connector", results.connector));
  console.log(`Wrote ${options.out} and ${options.jsonOut}`);

  const failed =
    results.choice.some((result) => !result.pass) ||
    results.connector.some((result) => !result.pass);
  if (failed) process.exitCode = 1;
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`\nEvals failed: ${message}`);
  process.exitCode = 1;
});
