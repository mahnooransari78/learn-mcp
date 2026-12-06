import { McpServer } from "@modelcontextprotocol/server";
import { env } from "cloudflare:workers";
import { requestContext } from "./context";
import { SalesStore } from "./sales/store";
import { registerAnswerBusinessQuestion } from "./tools/answer-business-question";
import { registerCompareDesigns } from "./tools/compare-designs";
import { registerCreateOrder } from "./tools/create-order";
import { registerDescribeSchema } from "./tools/describe-schema";
import { registerGetSalesSummary } from "./tools/get-sales-summary";
import { registerListCompanyMembers } from "./tools/list-company-members";
import { registerListOrders } from "./tools/list-orders";

// The factory. The handler in index.ts calls this on EVERY request, so each
// request gets its own McpServer. Never create the McpServer at module level:
// a shared instance would be connected to several concurrent requests at once.
export function createServer(): McpServer {
  const server = new McpServer({
    name: "learn-mcp-step-06",
    version: "0.1.0",
  });

  // WHO is calling comes from the verified access token (see context.ts), never from tool
  // input. The store is scoped to that company, so none of the tools below can
  // reach another company's data.
  const { identity, directory } = requestContext();

  // Deployed, Hyperdrive supplies the pooled connection string to the production branch.
  // Locally, Wrangler's Hyperdrive binding points at step-06-dev. APP_DATABASE_URL is the
  // fallback for running the store outside Wrangler (for example the tests).
  //
  // DATABASE_URL is deliberately NOT a fallback: it is the owner role used by migrations,
  // and it has BYPASSRLS, so using it here would skip every policy.
  const connectionString = env.HYPERDRIVE?.connectionString ?? env.APP_DATABASE_URL;
  if (!connectionString) {
    throw new Error(
      "No database connection: bind Hyperdrive, or set APP_DATABASE_URL for local use.",
    );
  }
  const store = new SalesStore(connectionString, identity.orgId);

  // Register the sales tools. create_order is the one write tool; the rest are read-only.
  // The older tools stay available for schema discovery and comparisons.
  registerDescribeSchema(server, store);
  registerAnswerBusinessQuestion(server, store);
  registerGetSalesSummary(server, store);
  registerListOrders(server, store);
  registerCreateOrder(server, store);
  registerCompareDesigns(server, store);
  registerListCompanyMembers(server, identity, directory);

  return server;
}
