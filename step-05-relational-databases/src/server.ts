import { McpServer } from "@modelcontextprotocol/server";
import { env } from "cloudflare:workers";
import { requestContext } from "./context";
import { SalesStore } from "./sales/store";
import { registerAnswerBusinessQuestion } from "./tools/answer-business-question";
import { registerCompareDesigns } from "./tools/compare-designs";
import { registerDescribeSchema } from "./tools/describe-schema";
import { registerListCompanyMembers } from "./tools/list-company-members";

// The factory. The handler in index.ts calls this on EVERY request, so each
// request gets its own McpServer. Never create the McpServer at module level:
// a shared instance would be connected to several concurrent requests at once.
export function createServer(): McpServer {
  const server = new McpServer({
    name: "learn-mcp-step-05",
    version: "0.1.0",
  });

  // WHO is calling comes from the verified access token (see context.ts), never from tool
  // input. The store is scoped to that company, so none of the tools below can
  // reach another company's data.
  const { identity, directory } = requestContext();

  // Sales data store connects to Neon over HTTP with the company's org_id
  const store = new SalesStore(env.DATABASE_URL, identity.orgId);

  // Register the 4 tools: 3 sales tools + list_company_members
  registerDescribeSchema(server, store);
  registerAnswerBusinessQuestion(server, store);
  registerCompareDesigns(server, store);
  registerListCompanyMembers(server, identity, directory);

  return server;
}
