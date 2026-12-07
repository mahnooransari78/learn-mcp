import { McpServer } from "@modelcontextprotocol/server";
import { env } from "cloudflare:workers";
import { requestContext } from "./context";
import { routeTenant } from "./db/router";
import { SalesStore } from "./sales/store";
import { registerAnswerBusinessQuestion } from "./tools/answer-business-question";
import { registerCompareDesigns } from "./tools/compare-designs";
import { registerCreateOrder } from "./tools/create-order";
import { registerDescribeSchema } from "./tools/describe-schema";
import { registerGetSalesSummary } from "./tools/get-sales-summary";
import { registerGetCompanySettings, registerUpdateCompanySettings } from "./tools/company-settings";
import { registerInviteMember, registerRemoveMember } from "./tools/company-membership";
import { registerLinkCompanySsoProvider } from "./tools/link-company-sso";
import { registerListCompanyMembers } from "./tools/list-company-members";
import { registerListMyCompanies } from "./tools/list-my-companies";
import { registerListOrders } from "./tools/list-orders";
import { registerSearchSalesPolicy } from "./tools/search-sales-policy";
import { registerFindProducts } from "./tools/find-products";
import { registerAddPolicyDocument } from "./tools/add-policy-document";
import { registerEmbedProducts } from "./tools/embed-products";

// The factory. The handler in index.ts calls this on EVERY request, so each
// request gets its own McpServer. Never create the McpServer at module level:
// a shared instance would be connected to several concurrent requests at once.
export async function createServer(): Promise<McpServer> {
  const server = new McpServer({
    name: "learn-mcp-step-08",
    version: "0.1.0",
  });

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

  // Register the sales tools. create_order is the one write tool; the rest are read-only.
  // The older tools stay available for schema discovery and comparisons.
  registerDescribeSchema(server, store);
  registerAnswerBusinessQuestion(server, store);
  registerGetSalesSummary(server, store);
  registerListOrders(server, store);
  registerCreateOrder(server, store);
  registerCompareDesigns(server, store);
  registerListCompanyMembers(server, identity, directory);
  registerListMyCompanies(server, identity, directory);
  registerGetCompanySettings(server, identity, tenantCtx, settingsCache);
  registerUpdateCompanySettings(server, identity, tenantCtx, settingsCache);
  registerInviteMember(server, identity, auth);
  registerRemoveMember(server, identity, auth);
  registerLinkCompanySsoProvider(server, identity, auth);

  // Semantic search tools: search policies and products by meaning.
  registerSearchSalesPolicy(server, tenantCtx);
  registerFindProducts(server, tenantCtx);
  registerAddPolicyDocument(server, identity, tenantCtx);
  registerEmbedProducts(server, identity, tenantCtx);

  return server;
}
