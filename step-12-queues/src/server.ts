import { McpServer } from "@modelcontextprotocol/server";
import { env } from "cloudflare:workers";
import { requestContext } from "./context";
import { routeTenant } from "./db/router";
import { SalesStore } from "./sales/store";
import { registerAnswerBusinessQuestion } from "./tools/answer-business-question";
import { registerBulkImportOrders } from "./tools/bulk-import-orders";
import { registerCompareDesigns } from "./tools/compare-designs";
import { registerCreateOrder } from "./tools/create-order";
import { registerDraftTools } from "./tools/drafts";
import { registerDescribeSchema } from "./tools/describe-schema";
import { registerGetSalesSummary } from "./tools/get-sales-summary";
import { registerGetImportStatus } from "./tools/get-import-status";
import { registerGetCompanySettings, registerUpdateCompanySettings } from "./tools/company-settings";
import { registerInviteMember, registerRemoveMember } from "./tools/company-membership";
import { registerLinkCompanySsoProvider } from "./tools/link-company-sso";
import { registerListCompanyMembers } from "./tools/list-company-members";
import { registerListMyCompanies } from "./tools/list-my-companies";
import { registerListOrders } from "./tools/list-orders";
import { registerSearchSalesPolicy } from "./tools/search-sales-policy";
import { registerShowOrderForm } from "./tools/show-order-form";
import { registerFindProducts } from "./tools/find-products";
import { registerAddPolicyDocument } from "./tools/add-policy-document";
import { registerEmbedProducts } from "./tools/embed-products";
import { registerGetCompanyPlaybook, registerUpdateCompanyPlaybook } from "./tools/company-playbook";
import { registerWidgetResources } from "./ui/widgets";
import { registerSkills } from "./skills/register";

// The factory. The handler in index.ts calls this on EVERY request, so each
// request gets its own McpServer. Never create the McpServer at module level:
// a shared instance would be connected to several concurrent requests at once.
export async function createServer(): Promise<McpServer> {
  const server = new McpServer(
    {
      name: "learn-mcp-step-12",
      version: "0.1.0",
    },
    {
      // Shown to the client once, before any tool call. It states the routing rule in one
      // place, so the model does not have to infer it from three tool descriptions alone.
      instructions:
        "Stockroom sales assistant. Choose the tool by what the user wants to see: " +
        "list_orders opens a table of individual orders; get_sales_summary opens a bar chart " +
        "of totals by month, product or customer; show_order_form opens a form for entering " +
        "an order, and its submit button calls create_order. Use the form when the user " +
        "wants to fill in the order themselves, and create_order directly when they have " +
        "already given every field in chat. To build an order over several messages, use " +
        "add_to_draft, then view_draft, then submit_draft; submit_draft runs the same checks " +
        "as create_order and clears the draft only after the order is saved. All data is " +
        "scoped to the signed-in company; never ask the user for a company or user id. " +
        "To load a spreadsheet of orders, call bulk_import_orders with CSV text; it queues the " +
        "import and returns an import ID while the work continues in the background. " +
        "Call get_import_status with that import ID to see rows done, rows failed with reasons, " +
        "and whether the import has finished. " +
        "When an answer uses a policy passage, cite its document and line; if the search " +
        "abstains, say the policy is not recorded. " +
        "For a monthly sales review, load the skill at skill://monthly-sales-review/SKILL.md " +
        "before calling its tools. For this company's own targets, terms and sign-off rules, " +
        "load skill://company-playbook/SKILL.md.",
    },
  );

  // WHO is calling comes from the verified access token (see context.ts), never from tool
  // input. The store is scoped to that company, so none of the tools below can
  // reach another company's data.
  const { identity, directory, auth, settingsCache } = requestContext();

  // Route the company to its database (shared tier -> shared Hyperdrive; enterprise tier
  // -> its own Hyperdrive). Tool code never knows which tier it is using.
  // DATABASE_URL (owner, BYPASSRLS) is deliberately never used here.
  const route = await routeTenant(identity.orgId, env);
  const store = new SalesStore(route.connectionString, identity.orgId);
  const tenantCtx = { connectionString: route.connectionString, orgId: identity.orgId };

  // Register the sales tools. create_order and submit_draft write to Neon; the summary,
  // listing and draft-viewing tools are read-only. The older tools stay available for
  // schema discovery and comparisons.
  registerDescribeSchema(server, store);
  registerAnswerBusinessQuestion(server, store);
  registerGetSalesSummary(server, store);
  registerListOrders(server, store);
  registerCreateOrder(server, store);
  registerBulkImportOrders(server, identity, tenantCtx, env.ORDER_IMPORTS);
  registerGetImportStatus(server, identity, tenantCtx);
  registerDraftTools(server, store);
  registerShowOrderForm(server, store);
  registerCompareDesigns(server, store);
  registerListCompanyMembers(server, identity, directory);
  registerListMyCompanies(server, identity, directory);
  registerGetCompanySettings(server, identity, tenantCtx, settingsCache);
  registerUpdateCompanySettings(server, identity, tenantCtx, settingsCache);
  // The per-company skill is the read path; these tools let an admin inspect and replace
  // the text, and let non-skill clients read it.
  registerGetCompanyPlaybook(server, tenantCtx);
  registerUpdateCompanyPlaybook(server, identity, tenantCtx);
  registerInviteMember(server, identity, auth);
  registerRemoveMember(server, identity, auth);
  registerLinkCompanySsoProvider(server, identity, auth);

  // Semantic search tools: search policies and products by meaning.
  registerSearchSalesPolicy(server, tenantCtx);
  registerFindProducts(server, tenantCtx);
  registerAddPolicyDocument(server, identity, tenantCtx);
  registerEmbedProducts(server, identity, tenantCtx);

  // Interactive widgets (MCP Apps). get_sales_summary, list_orders and show_order_form
  // point at these with _meta.ui.resourceUri; this serves the bundled HTML itself.
  registerWidgetResources(server);

  // Skills over MCP: the shared procedure for a monthly sales review (inlined at build
  // time) and this company's own playbook, rendered from its Neon row on every request.
  registerSkills(server, identity, tenantCtx);

  return server;
}
