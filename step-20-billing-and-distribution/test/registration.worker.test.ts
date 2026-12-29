import { describe, expect, it } from "vitest";
import { listTools, rpc } from "./helpers";

// The wire contract of this server: what a client sees before it calls anything.
//
// A unit test can prove a handler works while the tool is registered under the wrong name,
// loses its safety hints, or points at a widget that is not served. Only the MCP surface
// shows that, so this suite pins it: every tool, every widget resource, and the fact that
// this server publishes no prompts.

type Tool = {
  name: string;
  title?: string;
  description?: string;
  inputSchema?: { properties?: Record<string, unknown> };
  annotations?: Record<string, unknown>;
  _meta?: { ui?: { resourceUri?: string } };
};

// The 34 tools this step's server exposes. Update this list when a step adds or removes a
// tool: that edit is the point of the test, because it forces the change to be deliberate.
const EXPECTED_TOOLS = [
  "add_policy_document",
  "add_to_draft",
  "answer_business_question",
  "approve_report",
  "bulk_import_orders",
  "clear_draft",
  "compare_designs",
  "create_order",
  "describe_schema",
  "embed_products",
  "find_products",
  "get_company_playbook",
  "get_company_settings",
  "get_import_status",
  "get_my_plan",
  "get_report_status",
  "get_sales_kpis",
  "get_sales_summary",
  "invite_member",
  "link_company_oidc_provider",
  "list_audit_log",
  "list_company_members",
  "list_my_companies",
  "list_orders",
  "list_recent_events",
  "remove_member",
  "search_sales_policy",
  "show_order_form",
  "start_plan_checkout",
  "start_sales_report",
  "submit_draft",
  "update_company_playbook",
  "update_company_settings",
  "view_draft",
].sort();

// The tools that name a widget in their definition, and the resource that must exist for
// it. Every report, import and draft tool also names its widget here, so a client can
// render the widget before a task handle, report result or draft exists.
const TOOL_WIDGETS: Record<string, string> = {
  add_to_draft: "ui://stockroom/order-form.html",
  bulk_import_orders: "ui://stockroom/task-status.html",
  clear_draft: "ui://stockroom/order-form.html",
  get_import_status: "ui://stockroom/task-status.html",
  get_my_plan: "ui://stockroom/plan-card.html",
  get_report_status: "ui://stockroom/task-status.html",
  get_sales_kpis: "ui://stockroom/kpi-card.html",
  get_sales_summary: "ui://stockroom/sales-chart.html",
  list_orders: "ui://stockroom/orders-table.html",
  show_order_form: "ui://stockroom/order-form.html",
  start_sales_report: "ui://stockroom/task-status.html",
  submit_draft: "ui://stockroom/order-form.html",
  view_draft: "ui://stockroom/order-form.html",
};

const WIDGET_URIS = [
  "ui://stockroom/kpi-card.html",
  "ui://stockroom/order-form.html",
  "ui://stockroom/orders-table.html",
  "ui://stockroom/plan-card.html",
  "ui://stockroom/sales-chart.html",
  "ui://stockroom/task-status.html",
];

async function tools(): Promise<Tool[]> {
  const { body } = await listTools(100);
  return (body?.result as { tools: Tool[] }).tools;
}

describe("the tool catalogue", () => {
  it("lists exactly the tools this step ships", async () => {
    const names = (await tools()).map((tool) => tool.name).sort();
    // A readable diff: the missing and unexpected names, not two long arrays.
    expect({
      missing: EXPECTED_TOOLS.filter((name) => !names.includes(name)),
      unexpected: names.filter((name) => !EXPECTED_TOOLS.includes(name)),
    }).toEqual({ missing: [], unexpected: [] });
  });

  it("gives every tool a title, a description and explicit safety hints", async () => {
    for (const tool of await tools()) {
      expect(typeof tool.title, `${tool.name} needs a top-level title`).toBe("string");
      expect(tool.title?.length ?? 0, `${tool.name} needs a top-level title`).toBeGreaterThan(0);
      expect(tool.description?.length ?? 0, `${tool.name} needs a description`).toBeGreaterThan(40);
      // readOnlyHint and destructiveHint are what a client uses to decide whether to ask
      // the person first. A missing hint is not cosmetic: the SDK default for
      // destructiveHint is true, so a read-only tool without it looks destructive.
      for (const hint of ["readOnlyHint", "destructiveHint", "idempotentHint", "openWorldHint"]) {
        expect(typeof tool.annotations?.[hint], `${tool.name} ${hint}`).toBe("boolean");
      }
    }
  });

  it("takes no company or user argument, so the token decides the tenant", async () => {
    const forbidden = new Set([
      "org_id", "orgId", "user_id", "userId",
      "tenant", "tenant_id", "tenantId",
      "company", "company_id", "companyId",
    ]);
    for (const tool of await tools()) {
      for (const key of Object.keys(tool.inputSchema?.properties ?? {})) {
        expect(forbidden.has(key), `${tool.name} exposes tenant argument "${key}"`).toBe(false);
      }
    }
  });
});

describe("the widget resources", () => {
  it("advertises every widget in the library", async () => {
    const { body } = await rpc(1, "resources/list", {});
    const resources = (body?.result as { resources: { uri: string; mimeType?: string }[] }).resources;
    const uris = resources.map((resource) => resource.uri).sort();
    expect(uris).toEqual(WIDGET_URIS);
    for (const resource of resources) {
      // The MCP Apps MIME type is what tells a host to render the resource, not show text.
      expect(resource.mimeType, resource.uri).toBe("text/html;profile=mcp-app");
    }
  });

  it("serves the HTML each widget URI names", async () => {
    for (const [index, uri] of WIDGET_URIS.entries()) {
      const { body, raw } = await rpc(10 + index, "resources/read", { uri });
      const contents = (body?.result as { contents: { text?: string; mimeType?: string }[] }).contents;
      expect(contents?.length, `${uri}: ${raw}`).toBe(1);
      expect(contents[0]?.mimeType, uri).toBe("text/html;profile=mcp-app");
      // A self-contained document: the host renders it in a sandbox with no network.
      expect(contents[0]?.text ?? "", uri).toMatch(/^<!doctype html>/i);
      expect((contents[0]?.text ?? "").length, uri).toBeGreaterThan(1_000);
    }
  });

  it("points each widget tool at a resource that exists", async () => {
    const listed = (await tools()).filter((tool) => tool._meta?.ui?.resourceUri);
    const actual = Object.fromEntries(
      listed.map((tool) => [tool.name, tool._meta?.ui?.resourceUri]),
    );
    expect(actual).toEqual(TOOL_WIDGETS);
    for (const uri of Object.values(actual)) {
      expect(WIDGET_URIS).toContain(uri);
    }
  });
});

describe("the other primitive surfaces", () => {
  it("publishes no prompts, so there is nothing to load by name", async () => {
    // This server serves procedures as skills (step 10), not prompts. With no prompts
    // capability advertised, the SDK answers the method as unknown; a client sees either
    // that error or an empty catalogue. Both mean there is nothing to load by name.
    const { body } = await rpc(2, "prompts/list", {});
    if (body?.error) {
      expect(body.error.code, JSON.stringify(body.error)).toBe(-32601);
    } else {
      expect((body?.result as { prompts?: unknown[] }).prompts ?? []).toEqual([]);
    }
  });
});
