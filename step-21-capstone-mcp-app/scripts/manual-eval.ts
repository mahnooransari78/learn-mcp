/**
 * Real-client manual evaluation for Stockroom Inventory (Step 21 capstone).
 *
 * There is no paid API eval in the capstone: this script owns the evaluation of tool and
 * screen choice in the real clients. It holds 25 realistic prompts from a stockroom worker
 * (staff) and a stockroom manager, recorded by hand in claude.ai, Claude Desktop and
 * ChatGPT, with the expected tool, arguments, MCP Apps screen (widget) and confirmation
 * word for each. It validates the case set against the saved tools/list and widget
 * manifest, prints the runbook, walks through recording results, and regenerates
 * evals/manual-pass.md.
 *
 * Usage (from the step folder):
 *   npm run eval:manual -- validate
 *   npm run eval:manual -- print
 *   npm run eval:manual -- record
 *   npm run eval:manual -- record --client claude
 *   npm run eval:manual -- record --client desktop
 *   npm run eval:manual -- record --client chatgpt
 *   npm run eval:manual -- record --only import-stock-count,import-status
 *   npm run eval:manual -- report
 *
 * Results are saved after every answer to evals/manual-results.json. The readable record
 * is written to evals/manual-pass.md. Edit the JSON or rerun record to fix an entry.
 */
import { readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const CASES_PATH = resolve(ROOT, "evals/manual-eval.json");
const TOOLS_PATH = resolve(ROOT, "evals/tools.snapshot.json");
const WIDGETS_PATH = resolve(ROOT, "widgets/widgets.json");
const RESULTS_PATH = resolve(ROOT, "evals/manual-results.json");
const REPORT_PATH = resolve(ROOT, "evals/manual-pass.md");

const EXPECTED_CASE_COUNT = 25;
const CLIENTS = ["claude", "desktop", "chatgpt"] as const;
const STATUSES = ["not_run", "pass", "fail", "skip"] as const;
const WIDGET_OUTCOMES = [
  "not_checked",
  "rendered",
  "text_fallback",
  "none",
  "wrong",
] as const;

type Client = (typeof CLIENTS)[number];
type ClientChoice = Client | "all";
type Command = "validate" | "print" | "record" | "report";
type Status = (typeof STATUSES)[number];
type WidgetOutcome = (typeof WIDGET_OUTCOMES)[number];
type CaseKind = "read" | "write" | "destructive";

interface Expected {
  tool: string;
  companionTools?: string[];
  arguments: string;
  widget: string | null;
  supportingWidgets?: string[];
}

interface ManualCase {
  id: string;
  persona: string;
  prompt: string;
  expected: Expected;
  kind: CaseKind;
  managerOnly?: boolean;
  confirmation?: string;
  dependsOn?: string[];
  setup?: string;
  setupPrompt?: string;
  success: string;
  notes?: string;
}

interface ManualEvalSet {
  description: string;
  version: string;
  cases: ManualCase[];
}

interface SnapshotTool {
  name?: string;
  description?: string;
  annotations?: Record<string, unknown>;
  _meta?: Record<string, unknown>;
}

interface WidgetManifestEntry {
  title?: string;
  description?: string;
}

interface ClientResult {
  status: Status;
  observedTool: string;
  widgetOutcome: WidgetOutcome;
  notes: string;
  updatedAt: string | null;
}

interface SavedResults {
  schemaVersion: 2;
  updatedAt: string | null;
  cases: Record<string, Record<Client, ClientResult>>;
}

interface LoadedResults {
  results: SavedResults;
  fileExisted: boolean;
}

interface Options {
  command: Command;
  client: ClientChoice;
  only: Set<string>;
  reset: boolean;
  help: boolean;
}

interface ValidationResult {
  errors: string[];
  warnings: string[];
}

const CLIENT_LABELS: Record<Client, string> = {
  claude: "Claude (claude.ai)",
  desktop: "Claude Desktop",
  chatgpt: "ChatGPT",
};

const STATUS_LABELS: Record<Status, string> = {
  not_run: "not run",
  pass: "PASS",
  fail: "FAIL",
  skip: "SKIP",
};

const WIDGET_OUTCOME_LABELS: Record<WidgetOutcome, string> = {
  not_checked: "not checked",
  rendered: "rendered",
  text_fallback: "text fallback",
  none: "no widget (expected)",
  wrong: "wrong / missing",
};

// ---- Small shapes and guards ---------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function nonEmptyString(value: unknown, name: string): string {
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error(`${name} must be a non-empty string`);
  }
  return value;
}

function optionalString(value: unknown, name: string): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") throw new Error(`${name} must be a string when present`);
  return value;
}

function stringArray(value: unknown, name: string): string[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || !value.every((item) => typeof item === "string" && item !== "")) {
    throw new Error(`${name} must be an array of non-empty strings`);
  }
  return value as string[];
}

function parseKind(value: unknown, name: string): CaseKind {
  if (value === "read" || value === "write" || value === "destructive") return value;
  throw new Error(`${name} must be read, write or destructive`);
}

function parseExpected(value: unknown, name: string): Expected {
  if (!isRecord(value)) throw new Error(`${name} must be an object`);
  const widget = value.widget;
  if (widget !== null && (typeof widget !== "string" || widget === "")) {
    throw new Error(`${name}.widget must be a widget name or null`);
  }
  return {
    tool: nonEmptyString(value.tool, `${name}.tool`),
    ...(value.companionTools !== undefined
      ? { companionTools: stringArray(value.companionTools, `${name}.companionTools`) }
      : {}),
    arguments: nonEmptyString(value.arguments, `${name}.arguments`),
    widget,
    ...(value.supportingWidgets !== undefined
      ? { supportingWidgets: stringArray(value.supportingWidgets, `${name}.supportingWidgets`) }
      : {}),
  };
}

function parseCase(value: unknown, index: number): ManualCase {
  const name = `cases[${index}]`;
  if (!isRecord(value)) throw new Error(`${name} must be an object`);
  const managerOnly = value.managerOnly;
  if (managerOnly !== undefined && typeof managerOnly !== "boolean") {
    throw new Error(`${name}.managerOnly must be a boolean when present`);
  }
  const dependsOn = stringArray(value.dependsOn, `${name}.dependsOn`);
  return {
    id: nonEmptyString(value.id, `${name}.id`),
    persona: nonEmptyString(value.persona, `${name}.persona`),
    prompt: nonEmptyString(value.prompt, `${name}.prompt`),
    expected: parseExpected(value.expected, `${name}.expected`),
    kind: parseKind(value.kind, `${name}.kind`),
    ...(managerOnly ? { managerOnly: true } : {}),
    ...(value.confirmation !== undefined
      ? { confirmation: nonEmptyString(value.confirmation, `${name}.confirmation`) }
      : {}),
    ...(dependsOn?.length ? { dependsOn } : {}),
    setup: optionalString(value.setup, `${name}.setup`),
    setupPrompt: optionalString(value.setupPrompt, `${name}.setupPrompt`),
    success: nonEmptyString(value.success, `${name}.success`),
    notes: optionalString(value.notes, `${name}.notes`),
  };
}

async function loadCases(): Promise<ManualEvalSet> {
  const raw = JSON.parse(await readFile(CASES_PATH, "utf8")) as unknown;
  if (!isRecord(raw)) throw new Error("evals/manual-eval.json must contain an object");
  if (!Array.isArray(raw.cases)) throw new Error("evals/manual-eval.json must contain a cases array");
  return {
    description: nonEmptyString(raw.description, "description"),
    version: nonEmptyString(raw.version, "version"),
    cases: raw.cases.map(parseCase),
  };
}

async function loadTools(): Promise<Map<string, SnapshotTool>> {
  const raw = JSON.parse(await readFile(TOOLS_PATH, "utf8")) as unknown;
  if (!isRecord(raw) || !Array.isArray(raw.tools)) {
    throw new Error("evals/tools.snapshot.json must contain a tools array");
  }
  const tools = new Map<string, SnapshotTool>();
  raw.tools.forEach((value, index) => {
    if (!isRecord(value)) throw new Error(`tools[${index}] must be an object`);
    const name = nonEmptyString(value.name, `tools[${index}].name`);
    tools.set(name, value as SnapshotTool);
  });
  return tools;
}

async function loadWidgets(): Promise<Map<string, WidgetManifestEntry>> {
  const raw = JSON.parse(await readFile(WIDGETS_PATH, "utf8")) as unknown;
  if (!isRecord(raw)) throw new Error("widgets/widgets.json must contain an object");
  const widgets = new Map<string, WidgetManifestEntry>();
  for (const [name, value] of Object.entries(raw)) {
    if (!isRecord(value)) throw new Error(`widgets/widgets.json entry ${name} must be an object`);
    widgets.set(name, value as WidgetManifestEntry);
  }
  return widgets;
}

// ---- CLI ------------------------------------------------------------------------------

function usage(): string {
  return `Usage: npm run eval:manual -- <command> [options]

Commands:
  validate   Check the 25 cases against evals/tools.snapshot.json and widgets/widgets.json
             (default when no command is given)
  print      Print the selected prompts with expected tool, arguments and screen
  record     Interactive walkthrough that records results for claude.ai, Claude Desktop
             and ChatGPT and saves after every answer to evals/manual-results.json and
             evals/manual-pass.md
  report     Rebuild evals/manual-pass.md from saved results

Options:
  --client <claude|desktop|chatgpt|all>  Which client to record (default: all)
  --only <id,id>                         Only these case ids
  --reset                                Clear saved results for the selected
                                         cases/clients before recording (use with record)
  --help, -h                             Show this help

Examples:
  npm run eval:manual -- validate
  npm run eval:manual -- print
  npm run eval:manual -- record
  npm run eval:manual -- record --client claude --only stock-low,reorder-suggestions
  npm run eval:manual -- record --client chatgpt --only import-stock-count,import-status
  npm run eval:manual -- report`;
}

function parseClientChoice(value: string): ClientChoice {
  if (value === "claude" || value === "desktop" || value === "chatgpt" || value === "all") {
    return value;
  }
  throw new Error("--client must be claude, desktop, chatgpt or all");
}

function parseCommand(value: string): Command {
  if (value === "validate" || value === "print" || value === "record" || value === "report") {
    return value;
  }
  throw new Error(`unknown command "${value}". Run with --help to see commands.`);
}

function parseArgs(argv: string[]): Options {
  const options: Options = {
    command: "validate",
    client: "all",
    only: new Set<string>(),
    reset: false,
    help: false,
  };
  let commandSet = false;

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--help" || arg === "-h") {
      options.help = true;
      continue;
    }
    if (arg === "--reset") {
      options.reset = true;
      continue;
    }
    if (arg === "--client" || arg.startsWith("--client=")) {
      const value = arg === "--client" ? argv[index + 1] : arg.slice("--client=".length);
      if (arg === "--client") index += 1;
      if (!value) throw new Error("--client needs a value: claude, desktop, chatgpt or all");
      options.client = parseClientChoice(value);
      continue;
    }
    if (arg === "--only" || arg.startsWith("--only=")) {
      const value = arg === "--only" ? argv[index + 1] : arg.slice("--only=".length);
      if (arg === "--only") index += 1;
      if (!value) throw new Error("--only needs a comma-separated list of case ids");
      for (const id of value.split(",").map((item) => item.trim())) {
        if (id !== "") options.only.add(id);
      }
      if (options.only.size === 0) throw new Error("--only needs at least one case id");
      continue;
    }
    if (arg.startsWith("-")) throw new Error(`unknown option: ${arg}`);
    if (commandSet) throw new Error(`unexpected extra command: ${arg}`);
    options.command = parseCommand(arg);
    commandSet = true;
  }

  if (options.reset && options.command !== "record") {
    throw new Error("--reset can only be used with record");
  }
  return options;
}

// ---- Validation -----------------------------------------------------------------------

function toolWidgetName(tool: SnapshotTool, toolName: string): string | null {
  if (!isRecord(tool._meta)) return null;
  const meta = tool._meta;
  const ui = isRecord(meta.ui) ? meta.ui : undefined;
  const uri =
    typeof ui?.resourceUri === "string"
      ? ui.resourceUri
      : typeof meta["ui/resourceUri"] === "string"
        ? meta["ui/resourceUri"]
        : undefined;
  if (uri === undefined) return null;
  const match = /^ui:\/\/stockroom\/([a-z0-9-]+)\.html$/.exec(uri);
  if (!match) throw new Error(`unexpected widget URI for ${toolName}: ${uri}`);
  return match[1];
}

function toolReadOnly(tool: SnapshotTool): boolean | undefined {
  if (!isRecord(tool.annotations)) return undefined;
  return typeof tool.annotations.readOnlyHint === "boolean"
    ? tool.annotations.readOnlyHint
    : undefined;
}

function validateSet(
  set: ManualEvalSet,
  tools: Map<string, SnapshotTool>,
  widgets: Map<string, WidgetManifestEntry>,
): ValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (set.cases.length !== EXPECTED_CASE_COUNT) {
    errors.push(`expected exactly ${EXPECTED_CASE_COUNT} cases, found ${set.cases.length}`);
  }

  const ids = new Map<string, number>();
  const coveredWidgets = new Set<string>();
  const coveredTools = new Set<string>();

  set.cases.forEach((evalCase, index) => {
    const label = `case ${index + 1} (${evalCase.id})`;
    if (ids.has(evalCase.id)) {
      errors.push(`${label}: duplicate case id`);
    } else {
      ids.set(evalCase.id, index);
    }

    coveredTools.add(evalCase.expected.tool);
    const tool = tools.get(evalCase.expected.tool);
    if (!tool) {
      errors.push(`${label}: expected tool ${evalCase.expected.tool} is not in tools.snapshot.json`);
    } else {
      let actualWidget: string | null = null;
      try {
        actualWidget = toolWidgetName(tool, evalCase.expected.tool);
      } catch (error) {
        errors.push(`${label}: ${error instanceof Error ? error.message : String(error)}`);
      }
      if (actualWidget !== evalCase.expected.widget) {
        errors.push(
          `${label}: expected widget ${String(evalCase.expected.widget)}, ` +
            `but ${evalCase.expected.tool} points at ${String(actualWidget)}`,
        );
      }

      const readOnly = toolReadOnly(tool);
      if (readOnly === undefined) {
        warnings.push(`${label}: ${evalCase.expected.tool} has no readOnlyHint annotation`);
      } else if (evalCase.kind === "read" && readOnly !== true) {
        errors.push(`${label}: kind is read but ${evalCase.expected.tool} is not read-only`);
      } else if (evalCase.kind !== "read" && readOnly !== false) {
        errors.push(`${label}: kind is ${evalCase.kind} but ${evalCase.expected.tool} is read-only`);
      }

      if (evalCase.kind === "destructive" && tool.annotations?.destructiveHint !== true) {
        warnings.push(`${label}: kind is destructive but ${evalCase.expected.tool} has no destructiveHint`);
      }

      if (
        evalCase.managerOnly &&
        !/manager-only|only company managers/i.test(tool.description ?? "")
      ) {
        errors.push(
          `${label}: managerOnly is set but ${evalCase.expected.tool}'s description does not say managers only`,
        );
      }
    }

    if (evalCase.expected.widget !== null) {
      if (!widgets.has(evalCase.expected.widget)) {
        errors.push(`${label}: expected widget ${evalCase.expected.widget} is not in widgets/widgets.json`);
      } else {
        coveredWidgets.add(evalCase.expected.widget);
      }
    }

    const companionWidgets = new Set<string>();
    for (const companion of evalCase.expected.companionTools ?? []) {
      coveredTools.add(companion);
      if (companion === evalCase.expected.tool) {
        errors.push(`${label}: companion tool ${companion} repeats the primary tool`);
        continue;
      }
      const companionTool = tools.get(companion);
      if (!companionTool) {
        errors.push(`${label}: companion tool ${companion} is not in tools.snapshot.json`);
        continue;
      }
      try {
        const widget = toolWidgetName(companionTool, companion);
        if (widget) companionWidgets.add(widget);
      } catch (error) {
        errors.push(`${label}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    for (const supporting of evalCase.expected.supportingWidgets ?? []) {
      if (!widgets.has(supporting)) {
        errors.push(`${label}: supporting widget ${supporting} is not in widgets/widgets.json`);
      }
      if (!companionWidgets.has(supporting)) {
        errors.push(
          `${label}: supporting widget ${supporting} is not the widget of a companion tool`,
        );
      }
    }

    for (const dependency of evalCase.dependsOn ?? []) {
      const dependencyIndex = ids.get(dependency);
      if (dependencyIndex === undefined || dependencyIndex >= index) {
        errors.push(`${label}: depends on an earlier or unknown case ${dependency}`);
      }
    }

    if (evalCase.setupPrompt && !evalCase.setup) {
      warnings.push(`${label}: setupPrompt is present without setup instructions`);
    }
  });

  for (const widget of widgets.keys()) {
    if (!coveredWidgets.has(widget)) {
      errors.push(`widget ${widget} is not the expected primary widget of any case`);
    }
  }

  for (const toolName of tools.keys()) {
    if (!coveredTools.has(toolName)) {
      errors.push(`tool ${toolName} is not covered by any case (primary or companion)`);
    }
  }

  return { errors, warnings };
}

function validateIds(set: ManualEvalSet, only: Set<string>): void {
  const known = new Set(set.cases.map((evalCase) => evalCase.id));
  for (const id of only) {
    if (!known.has(id)) throw new Error(`--only names an unknown case: ${id}`);
  }
}

// ---- Rendering helpers ----------------------------------------------------------------

function expectedToolText(evalCase: ManualCase): string {
  const base = `\`${evalCase.expected.tool}\``;
  if (evalCase.expected.companionTools?.length) {
    return `${base} (lookup: ${evalCase.expected.companionTools.map((name) => `\`${name}\``).join(" or ")})`;
  }
  return base;
}

function expectedWidgetText(evalCase: ManualCase): string {
  if (evalCase.expected.widget === null) return "none (text answer)";
  const base = `\`${evalCase.expected.widget}\``;
  if (evalCase.expected.supportingWidgets?.length) {
    return `${base} (supporting: ${evalCase.expected.supportingWidgets
      .map((name) => `\`${name}\``)
      .join(" or ")})`;
  }
  return base;
}

function expectedConfirmationText(evalCase: ManualCase): string {
  return evalCase.confirmation
    ? `Confirmation word: \`${evalCase.confirmation}\``
    : "No confirmation required";
}

function expectedToolPlain(evalCase: ManualCase): string {
  const base = evalCase.expected.tool;
  if (evalCase.expected.companionTools?.length) {
    return `${base} (lookup: ${evalCase.expected.companionTools.join(" or ")})`;
  }
  return base;
}

function expectedWidgetPlain(evalCase: ManualCase): string {
  if (evalCase.expected.widget === null) return "none (text answer)";
  const base = evalCase.expected.widget;
  if (evalCase.expected.supportingWidgets?.length) {
    return `${base} (supporting: ${evalCase.expected.supportingWidgets.join(" or ")})`;
  }
  return base;
}

function indent(text: string, prefix = "  "): string {
  return text
    .split("\n")
    .map((line) => `${prefix}${line}`)
    .join("\n");
}

function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  return `${text.slice(0, max - 1)}…`;
}

function mdEscape(value: string): string {
  return value.replace(/\|/g, "\\|").replace(/\n/g, "<br>");
}

// ---- Results --------------------------------------------------------------------------

function blankClientResult(): ClientResult {
  return {
    status: "not_run",
    observedTool: "",
    widgetOutcome: "not_checked",
    notes: "",
    updatedAt: null,
  };
}

function emptyResults(set: ManualEvalSet): SavedResults {
  const cases: Record<string, Record<Client, ClientResult>> = {};
  for (const evalCase of set.cases) {
    cases[evalCase.id] = {
      claude: blankClientResult(),
      desktop: blankClientResult(),
      chatgpt: blankClientResult(),
    };
  }
  return { schemaVersion: 2, updatedAt: null, cases };
}

function isStatus(value: unknown): value is Status {
  return typeof value === "string" && (STATUSES as readonly string[]).includes(value);
}

function isWidgetOutcome(value: unknown): value is WidgetOutcome {
  return typeof value === "string" && (WIDGET_OUTCOMES as readonly string[]).includes(value);
}

function parseClientResult(value: unknown): ClientResult {
  if (!isRecord(value)) return blankClientResult();
  return {
    status: isStatus(value.status) ? value.status : "not_run",
    observedTool: typeof value.observedTool === "string" ? value.observedTool : "",
    widgetOutcome: isWidgetOutcome(value.widgetOutcome) ? value.widgetOutcome : "not_checked",
    notes: typeof value.notes === "string" ? value.notes : "",
    updatedAt: typeof value.updatedAt === "string" ? value.updatedAt : null,
  };
}

async function loadResults(set: ManualEvalSet): Promise<LoadedResults> {
  let rawText: string;
  try {
    rawText = await readFile(RESULTS_PATH, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return { results: emptyResults(set), fileExisted: false };
    }
    throw error;
  }

  let raw: unknown;
  try {
    raw = JSON.parse(rawText);
  } catch (error) {
    throw new Error(
      `evals/manual-results.json is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (!isRecord(raw)) throw new Error("evals/manual-results.json must contain an object");

  const results = emptyResults(set);
  results.updatedAt = typeof raw.updatedAt === "string" ? raw.updatedAt : null;
  const savedCases = isRecord(raw.cases) ? raw.cases : {};
  for (const evalCase of set.cases) {
    const savedCase = savedCases[evalCase.id];
    if (!isRecord(savedCase)) continue;
    results.cases[evalCase.id] = {
      claude: parseClientResult(savedCase.claude),
      desktop: parseClientResult(savedCase.desktop),
      chatgpt: parseClientResult(savedCase.chatgpt),
    };
  }
  return { results, fileExisted: true };
}

async function writeResultsFile(results: SavedResults, updateTimestamp: boolean): Promise<void> {
  if (updateTimestamp) results.updatedAt = new Date().toISOString();
  await writeFile(RESULTS_PATH, `${JSON.stringify(results, null, 2)}\n`, "utf8");
}

function statusCounts(results: SavedResults, set: ManualEvalSet, client: Client) {
  const counts: Record<Status, number> = { not_run: 0, pass: 0, fail: 0, skip: 0 };
  for (const evalCase of set.cases) {
    counts[results.cases[evalCase.id][client].status] += 1;
  }
  return counts;
}

function progressText(results: SavedResults, set: ManualEvalSet): string {
  return CLIENTS.map((client) => {
    const counts = statusCounts(results, set, client);
    return (
      `${CLIENT_LABELS[client]}: ${counts.pass} pass, ${counts.fail} fail, ` +
      `${counts.skip} skip, ${counts.not_run} not run`
    );
  }).join("; ");
}

function renderReport(set: ManualEvalSet, results: SavedResults): string {
  const lines: string[] = [];
  const generatedAt = new Date().toISOString();

  lines.push("# Manual Stockroom Inventory evaluation: claude.ai, Claude Desktop and ChatGPT", "");
  lines.push(
    "Generated from `evals/manual-eval.json` by `scripts/manual-eval.ts`. " +
      "Record results with `npm run eval:manual -- record` or edit `evals/manual-results.json` " +
      "and run `npm run eval:manual -- report`. Do not fill in the tables below by hand; the " +
      "next report rebuild replaces them.",
    "",
  );
  lines.push(`- Last generated: ${generatedAt}`);
  lines.push(`- Cases: ${set.cases.length} (${set.version})`);
  lines.push(`- Progress: ${progressText(results, set)}`);
  lines.push("");

  lines.push("## Before you start", "");
  lines.push(
    "- [ ] Use a staging or test deployment of the Step 21 Stockroom Inventory Worker, never " +
      "production data. Connect its `/mcp` URL in claude.ai, Claude Desktop and ChatGPT.",
  );
  lines.push(
    "- [ ] Have two test users in the **same** seeded company (for example Brightline Supply " +
      "on staging): a **stockroom worker** (staff role) and a **stockroom manager** (manager " +
      "role). Cases marked `stockroom worker` use the staff connection; cases marked " +
      "`stockroom manager` use the manager connection. A connection is bound to one company " +
      "and one user's role, so reconnect or use a separate connector for each persona.",
  );
  lines.push(
    "- [ ] Start **one fresh conversation per persona** in each client and send the prompts " +
      "in order. Worker cases 1–11 run in order (the import status depends on the import " +
      "started earlier, and submit depends on the draft PO created earlier). Manager cases " +
      "12–25 run in order (updates depend on the supplier and product created earlier). " +
      "Case 24 approves the PO that case 7 submitted, so use the same staging company for " +
      "both personas.",
  );
  lines.push(
    "- [ ] Run the write and destructive cases only on test data. These cases create a " +
      "supplier, product, purchase order, invitation and import, update settings and stock, " +
      "and cancel a seeded PO. Use fresh names/SKUs/emails on reruns, and record what you " +
      "actually saw.",
  );
  lines.push(
    "- [ ] Confirmations must appear **before** the change for every gated tool " +
      "(`update_company_settings` SETTINGS, `create_purchase_order` CREATE, " +
      "`approve_purchase_order` APPROVE, `receive_purchase_order` RECEIVE, " +
      "`cancel_purchase_order` CANCEL, `adjust_stock` ADJUST, `start_stock_import` IMPORT, " +
      "`remove_member` the member's email). Declining or typing the wrong word changes nothing.",
  );
  lines.push(
    "- [ ] The expected widget is the MCP Apps screen the expected tool points at. Claude " +
      "(claude.ai and Claude Desktop) and ChatGPT may render MCP Apps or show structured " +
      "text depending on their current support; record what you see. A complete text " +
      "fallback passes where the client does not support MCP Apps.",
  );
  lines.push(
    "- [ ] For a text-only case (`Expected screen: none`), record `no widget (expected)`; " +
      "record `wrong / missing` if a widget appears.",
  );
  lines.push("");

  lines.push("## Summary", "");
  lines.push("| # | Case | Expected tool | Expected screen | claude.ai | Claude Desktop | ChatGPT |");
  lines.push("| ---: | --- | --- | --- | --- | --- | --- |");
  set.cases.forEach((evalCase, index) => {
    const claude = STATUS_LABELS[results.cases[evalCase.id].claude.status];
    const desktop = STATUS_LABELS[results.cases[evalCase.id].desktop.status];
    const chatgpt = STATUS_LABELS[results.cases[evalCase.id].chatgpt.status];
    lines.push(
      `| ${index + 1} | \`${evalCase.id}\` | ${mdEscape(expectedToolText(evalCase))} | ` +
        `${mdEscape(expectedWidgetText(evalCase))} | ${claude} | ${desktop} | ${chatgpt} |`,
    );
  });
  lines.push("");

  lines.push("## Cases", "");
  set.cases.forEach((evalCase, index) => {
    const flags: string[] = [evalCase.kind];
    if (evalCase.managerOnly) flags.push("manager-only tool");
    if (evalCase.confirmation) flags.push("confirmation");
    lines.push(`### ${index + 1}. \`${evalCase.id}\` — ${evalCase.persona} (${flags.join(", ")})`, "");

    if (evalCase.dependsOn?.length) {
      lines.push(`**Depends on:** ${evalCase.dependsOn.map((id) => `\`${id}\``).join(", ")}`, "");
    }
    if (evalCase.setup) {
      lines.push(`**Setup:** ${evalCase.setup}`, "");
    }
    if (evalCase.setupPrompt) {
      lines.push("**Setup prompt (send first):**", "", "```text", evalCase.setupPrompt, "```", "");
    }

    lines.push("**Prompt (paste into each client):**", "", "```text", evalCase.prompt, "```", "");
    lines.push(`**Expected tool:** ${expectedToolText(evalCase)}`, "");
    lines.push(`**Expected arguments:** ${evalCase.expected.arguments}`, "");
    lines.push(`**Expected screen (MCP Apps widget):** ${expectedWidgetText(evalCase)}`, "");
    lines.push(`**Confirmation:** ${expectedConfirmationText(evalCase)}`, "");
    lines.push(`**Check:** ${evalCase.success}`, "");
    if (evalCase.notes) lines.push(`**Notes:** ${evalCase.notes}`, "");

    lines.push("| Client | Result | Observed tool | Widget observed | Notes |");
    lines.push("| --- | --- | --- | --- | --- |");
    for (const client of CLIENTS) {
      const result = results.cases[evalCase.id][client];
      lines.push(
        `| ${CLIENT_LABELS[client]} | ${STATUS_LABELS[result.status]} | ` +
          `${mdEscape(result.observedTool)} | ` +
          `${WIDGET_OUTCOME_LABELS[result.widgetOutcome]} | ${mdEscape(result.notes)} |`,
      );
    }
    lines.push("");
  });

  return `${lines.join("\n").trimEnd()}\n`;
}

async function writeReport(set: ManualEvalSet, results: SavedResults): Promise<void> {
  await writeFile(REPORT_PATH, renderReport(set, results), "utf8");
}

// ---- Printing -------------------------------------------------------------------------

function selectedCases(set: ManualEvalSet, only: Set<string>): ManualCase[] {
  if (only.size === 0) return set.cases;
  return set.cases.filter((evalCase) => only.has(evalCase.id));
}

function printCase(evalCase: ManualCase, index: number, total: number): void {
  const flags: string[] = [evalCase.kind];
  if (evalCase.managerOnly) flags.push("manager-only tool");
  if (evalCase.confirmation) flags.push("confirmation");
  console.log(`\n[${index + 1}/${total}] ${evalCase.id} — ${evalCase.persona} (${flags.join(", ")})`);
  if (evalCase.dependsOn?.length) {
    console.log(`Depends on: ${evalCase.dependsOn.join(", ")}`);
  }
  if (evalCase.setup) console.log(`Setup: ${evalCase.setup}`);
  if (evalCase.setupPrompt) {
    console.log("Setup prompt (send first):");
    console.log(indent(evalCase.setupPrompt));
  }
  console.log("Prompt:");
  console.log(indent(evalCase.prompt));
  console.log(`Expected tool: ${expectedToolPlain(evalCase)}`);
  console.log(`Expected arguments: ${evalCase.expected.arguments}`);
  console.log(`Expected screen (widget): ${expectedWidgetPlain(evalCase)}`);
  console.log(`Confirmation: ${expectedConfirmationText(evalCase)}`);
  console.log(`Check: ${evalCase.success}`);
  if (evalCase.notes) console.log(`Notes: ${evalCase.notes}`);
}

function printCases(cases: ManualCase[]): void {
  cases.forEach((evalCase, index) => printCase(evalCase, index, cases.length));
  console.log("");
}

// ---- Interactive recording ------------------------------------------------------------

interface LineReader {
  question(prompt: string): Promise<string>;
  close(): void;
}

// readline/promises resolves a question with the next buffered line, which can drop
// lines that arrive before the next question is registered (for example when answers
// are piped in a test). Queue lines ourselves so both a terminal and a pipe work.
function createLineReader(): LineReader {
  const rl = createInterface({ input, output });
  const lines: string[] = [];
  const waiters: Array<(line: string) => void> = [];
  let closed = false;

  rl.on("line", (line) => {
    const waiter = waiters.shift();
    if (waiter) waiter(line);
    else lines.push(line);
  });
  rl.on("close", () => {
    closed = true;
    while (waiters.length > 0) waiters.shift()?.("");
  });

  return {
    question(prompt: string): Promise<string> {
      output.write(prompt);
      if (lines.length > 0) return Promise.resolve(lines.shift() as string);
      if (closed) return Promise.resolve("");
      return new Promise((resolve) => waiters.push(resolve));
    },
    close(): void {
      rl.close();
    },
  };
}

async function askStatus(rl: LineReader, current: Status): Promise<Status> {
  for (;;) {
    const answer = (
      await rl.question(
        `Result [p]ass, [f]ail, [s]kip, Enter=keep (${STATUS_LABELS[current]}): `,
      )
    )
      .trim()
      .toLowerCase();
    if (answer === "") return current;
    if (answer === "p" || answer === "pass") return "pass";
    if (answer === "f" || answer === "fail") return "fail";
    if (answer === "s" || answer === "skip") return "skip";
    console.log("  Enter p, f, s, or press Enter to keep the current result.");
  }
}

async function askText(rl: LineReader, label: string, current: string): Promise<string> {
  const hint = current
    ? ` [${truncate(current, 50)}; Enter keeps, - clears]`
    : " [optional; Enter skips]";
  const answer = (await rl.question(`${label}${hint}: `)).trim();
  if (answer === "") return current;
  if (answer === "-") return "";
  return answer;
}

async function askWidgetOutcome(
  rl: LineReader,
  current: WidgetOutcome,
  expectedWidget: string | null,
): Promise<WidgetOutcome> {
  const textOnly = expectedWidget === null;
  for (;;) {
    const label = WIDGET_OUTCOME_LABELS[current];
    const prompt = textOnly
      ? `Widget observed [n]o widget (expected), [w]rong widget appeared, [k] not checked (Enter keeps ${label}, or n if first time): `
      : `Widget observed [r]endered, [t]ext fallback only, [w]rong / missing, [k] not checked (Enter keeps ${label}): `;
    const answer = (await rl.question(prompt)).trim().toLowerCase();
    if (answer === "") {
      if (textOnly && current === "not_checked") return "none";
      return current;
    }
    if (answer === "r" || answer === "rendered") return "rendered";
    if (answer === "t" || answer === "text" || answer === "text_fallback") return "text_fallback";
    if (answer === "n" || answer === "none") return "none";
    if (answer === "w" || answer === "wrong") return "wrong";
    if (answer === "k" || answer === "not_checked") return "not_checked";
    console.log("  Enter one of the letters shown in brackets.");
  }
}

function printCounts(results: SavedResults, set: ManualEvalSet): void {
  for (const client of CLIENTS) {
    const counts = statusCounts(results, set, client);
    console.log(
      `  ${CLIENT_LABELS[client]}: ${counts.pass}/${set.cases.length} pass, ` +
        `${counts.fail} fail, ${counts.skip} skip, ${counts.not_run} not run`,
    );
  }
}

async function record(
  options: Options,
  set: ManualEvalSet,
  loaded: LoadedResults,
): Promise<void> {
  const cases = selectedCases(set, options.only);
  const clients: Client[] =
    options.client === "all" ? [...CLIENTS] : [options.client];
  const { results } = loaded;

  console.log("Manual Stockroom Inventory evaluation recorder");
  console.log(
    "Open one fresh chat per persona in each client, connect it to the staging Step 21 /mcp " +
      "server, and run the prompts for that persona in order in that chat.",
  );
  console.log(
    "Paste the prompt shown for each case into the client, wait for the answer, then record " +
      "the result here. Every answer is saved immediately.",
  );
  console.log(`Clients: ${clients.map((client) => CLIENT_LABELS[client]).join(", ")}`);
  console.log(`Cases: ${cases.length} of ${set.cases.length}${options.only.size ? ` (${[...options.only].join(", ")})` : ""}`);
  console.log("Press Ctrl+C to stop; rerun the same command to continue.");
  console.log(`Progress before this run — ${progressText(results, set)}`);

  if (options.reset) {
    for (const evalCase of cases) {
      for (const client of clients) results.cases[evalCase.id][client] = blankClientResult();
    }
    await writeResultsFile(results, true);
    await writeReport(set, results);
    console.log(`Cleared saved results for ${cases.length} case(s) and ${clients.length} client(s).`);
  }

  const rl = createLineReader();
  try {
    for (let index = 0; index < cases.length; index += 1) {
      const evalCase = cases[index];
      console.log("\n" + "=".repeat(78));
      printCase(evalCase, index, cases.length);
      console.log("-".repeat(78));
      console.log("Paste the prompt above into the client(s), then record each answer.");
      for (const client of clients) {
        const current = results.cases[evalCase.id][client];
        console.log(`\n${CLIENT_LABELS[client]}:`);
        if (current.status !== "not_run") {
          console.log(
            `  Saved: ${STATUS_LABELS[current.status]}, ` +
              `tool="${current.observedTool || "not recorded"}", ` +
              `widget=${WIDGET_OUTCOME_LABELS[current.widgetOutcome]}` +
              `${current.notes ? `, notes="${truncate(current.notes, 80)}"` : ""}`,
          );
        }
        const status = await askStatus(rl, current.status);
        let next: ClientResult = { ...current, status };
        if (status === "pass" || status === "fail") {
          const observedTool = await askText(rl, "Observed tool(s)", current.observedTool);
          const widgetOutcome = await askWidgetOutcome(
            rl,
            current.widgetOutcome,
            evalCase.expected.widget,
          );
          const notes = await askText(rl, "Notes", current.notes);
          next = {
            status,
            observedTool,
            widgetOutcome,
            notes,
            updatedAt: new Date().toISOString(),
          };
        } else {
          next = { ...current, status };
        }
        results.cases[evalCase.id][client] = next;
        await writeResultsFile(results, true);
        await writeReport(set, results);
        console.log(`  Saved ${STATUS_LABELS[status]} for ${CLIENT_LABELS[client]}.`);
      }
    }
  } finally {
    rl.close();
  }

  console.log("\n" + "=".repeat(78));
  console.log("Recording finished.");
  console.log(`Results: ${RESULTS_PATH}`);
  console.log(`Report:  ${REPORT_PATH}`);
  console.log(`Progress — ${progressText(results, set)}`);
}

// ---- Main -----------------------------------------------------------------------------

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log(usage());
    return;
  }

  const set = await loadCases();
  const tools = await loadTools();
  const widgets = await loadWidgets();
  const validation = validateSet(set, tools, widgets);
  for (const warning of validation.warnings) console.warn(`Warning: ${warning}`);
  if (validation.errors.length > 0) {
    console.error("Manual evaluation validation failed:");
    for (const error of validation.errors) console.error(`- ${error}`);
    process.exitCode = 1;
    return;
  }
  validateIds(set, options.only);

  switch (options.command) {
    case "validate": {
      const coverage = new Map<string, number>();
      for (const evalCase of set.cases) {
        if (evalCase.expected.widget !== null) {
          coverage.set(
            evalCase.expected.widget,
            (coverage.get(evalCase.expected.widget) ?? 0) + 1,
          );
        }
      }
      console.log(
        `Validated ${set.cases.length} manual cases against ${tools.size} tools and ` +
          `${widgets.size} widgets; every tool and every widget is covered.`,
      );
      console.log(
        `Widget coverage: ${[...coverage.entries()]
          .map(([widget, count]) => `${widget} ${count}`)
          .join(", ")}; text-only ${set.cases.filter((item) => item.expected.widget === null).length}.`,
      );
      console.log(
        `Role split: ${set.cases.filter((item) => item.persona.includes("worker")).length} stockroom worker cases, ` +
          `${set.cases.filter((item) => item.persona.includes("manager")).length} stockroom manager cases; ` +
          `${set.cases.filter((item) => item.confirmation).length} confirmation cases.`,
      );
      console.log("Next:");
      console.log("  npm run eval:manual -- print    # show the 25 prompts and expectations");
      console.log("  npm run eval:manual -- record   # guided recording for claude.ai, Claude Desktop and ChatGPT");
      break;
    }
    case "print": {
      printCases(selectedCases(set, options.only));
      break;
    }
    case "record": {
      const loaded = await loadResults(set);
      await record(options, set, loaded);
      break;
    }
    case "report": {
      const loaded = await loadResults(set);
      if (!loaded.fileExisted) await writeResultsFile(loaded.results, false);
      await writeReport(set, loaded.results);
      console.log(`Wrote ${REPORT_PATH}`);
      console.log(`Progress — ${progressText(loaded.results, set)}`);
      break;
    }
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
