import { describe, expect, it } from "vitest";
import { listTools, rpc } from "./helpers";

// The wire contract of this server: what a client sees before it calls anything.
//
// A unit test can prove a handler works while the tool is registered under the wrong name,
// loses its safety hints, or points at a widget that is not served. Only the MCP surface
// shows that, so this suite pins it: every tool, every widget resource, the mapping from
// widget tools to their resource, and the fact that this server publishes no prompts.

type Tool = {
  name: string;
  title?: string;
  description?: string;
  inputSchema?: { properties?: Record<string, unknown> };
  annotations?: Record<string, unknown>;
  _meta?: { ui?: { resourceUri?: string } };
};

// The company-administration tools retained for Stockroom Inventory plus the core
// inventory tools for products, suppliers, stock and purchase orders.
const EXPECTED_TOOLS = [
  "adjust_stock",
  "approve_purchase_order",
  "cancel_purchase_order",
  "create_product",
  "create_purchase_order",
  "create_supplier",
  "get_company_settings",
  "get_import_status",
  "get_inventory_kpis",
  "get_product",
  "get_purchase_order",
  "get_stock_levels",
  "invite_member",
  "list_audit_log",
  "list_company_members",
  "list_my_companies",
  "list_purchase_orders",
  "list_suppliers",
  "receive_purchase_order",
  "remove_member",
  "resume_stock_import",
  "search_products",
  "start_stock_import",
  "submit_purchase_order",
  "suggest_reorder",
  "update_company_settings",
  "update_product",
  "update_reorder_rules",
  "update_supplier",
].sort();

// The four read tools that open an inventory widget, and the resource each points at.
const TOOL_WIDGETS: Record<string, string> = {
  get_inventory_kpis: "ui://stockroom/kpi-dashboard.html",
  get_purchase_order: "ui://stockroom/purchase-order-card.html",
  get_stock_levels: "ui://stockroom/stock-table.html",
  suggest_reorder: "ui://stockroom/reorder-form.html",
};

const WIDGET_URIS = [
  "ui://stockroom/kpi-dashboard.html",
  "ui://stockroom/purchase-order-card.html",
  "ui://stockroom/reorder-form.html",
  "ui://stockroom/stock-table.html",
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

  it("does not register any removed sales or billing tool", async () => {
    const names = (await tools()).map((tool) => tool.name);
    for (const removed of [
      "create_order",
      "list_orders",
      "get_sales_summary",
      "get_sales_kpis",
      "bulk_import_orders",
      "search_sales_policy",
      "start_plan_checkout",
      "link_company_oidc_provider",
    ]) {
      expect(names, `${removed} must not be registered`).not.toContain(removed);
    }
  });
});

describe("the widget resources", () => {
  it("advertises every widget in the library", async () => {
    const { body, raw } = await rpc(1, "resources/list", {});
    const resources = (body?.result as { resources: { uri: string; mimeType?: string }[] })
      ?.resources;
    expect(resources?.map((resource) => resource.uri).sort(), raw).toEqual(WIDGET_URIS);
    for (const resource of resources ?? []) {
      // The MCP Apps MIME type is what tells a host to render the resource, not show text.
      expect(resource.mimeType, resource.uri).toBe("text/html;profile=mcp-app");
    }
  });

  it("serves the HTML each widget URI names", async () => {
    for (const [index, uri] of WIDGET_URIS.entries()) {
      const { body, raw } = await rpc(10 + index, "resources/read", { uri });
      const contents = (body?.result as { contents: { text?: string; mimeType?: string }[] })
        ?.contents;
      expect(contents?.length, `${uri}: ${raw}`).toBe(1);
      expect(contents?.[0]?.mimeType, uri).toBe("text/html;profile=mcp-app");
      // A self-contained document: the host renders it in a sandbox with no network.
      expect(contents?.[0]?.text ?? "", uri).toMatch(/^<!doctype html>/i);
      expect((contents?.[0]?.text ?? "").length, uri).toBeGreaterThan(1_000);
    }
  });

  it("points each widget tool at a resource that exists and names its widget", async () => {
    const listed = (await tools()).filter((tool) => tool._meta?.ui?.resourceUri);
    const actual = Object.fromEntries(
      listed.map((tool) => [tool.name, tool._meta?.ui?.resourceUri]),
    );
    expect(actual).toEqual(TOOL_WIDGETS);

    for (const tool of listed) {
      const uri = tool._meta?.ui?.resourceUri ?? "";
      expect(WIDGET_URIS).toContain(uri);
      const widgetName = uri.slice("ui://stockroom/".length, -".html".length);
      // The description is a prompt for the model: it must say which screen the tool opens.
      expect(tool.description ?? "", tool.name).toContain(widgetName);
    }
  });
});

describe("the other primitive surfaces", () => {
  it("publishes no prompts, so there is nothing to load by name", async () => {
    // This server has no prompt catalogue at this stage. With no prompts capability
    // advertised, the SDK answers the method as unknown; a client sees either that error or
    // an empty catalogue. Both mean there is nothing to load by name.
    const { body } = await rpc(2, "prompts/list", {});
    if (body?.error) {
      expect(body.error.code, JSON.stringify(body.error)).toBe(-32601);
    } else {
      expect((body?.result as { prompts?: unknown[] }).prompts ?? []).toEqual([]);
    }
  });
});
