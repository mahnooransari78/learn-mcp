import { McpServer } from "@modelcontextprotocol/server";
import { env } from "cloudflare:workers";
import { SCOPES } from "./auth/config";
import { requireScope } from "./auth/guard";
import { installToolGuards } from "./audit";
import { createConfirmationService } from "./confirmation";
import { requestContext } from "./context";
import { routeTenant } from "./db/router";
import { buildServerInstructions } from "./listing-surface";
import { installProtocolGuards } from "./protocol-limit";
import { installProtocolScopeGuard } from "./protocol-scope";
import { registerListAuditLog } from "./tools/audit-log";
import {
  registerGetImportStatus,
  registerResumeStockImport,
  registerStartStockImport,
} from "./tools/imports";
import { registerInviteMember, registerRemoveMember } from "./tools/company-membership";
import { registerGetCompanySettings, registerUpdateCompanySettings } from "./tools/company-settings";
import { registerListCompanyMembers } from "./tools/list-company-members";
import { registerListMyCompanies } from "./tools/list-my-companies";
import {
  registerCreateProduct,
  registerGetProduct,
  registerSearchProducts,
  registerUpdateProduct,
  registerUpdateReorderRules,
} from "./tools/products";
import {
  registerApprovePurchaseOrder,
  registerCancelPurchaseOrder,
  registerCreatePurchaseOrder,
  registerGetPurchaseOrder,
  registerListPurchaseOrders,
  registerReceivePurchaseOrder,
  registerSubmitPurchaseOrder,
} from "./tools/purchase-orders";
import {
  registerAdjustStock,
  registerGetInventoryKpis,
  registerGetStockLevels,
  registerSuggestReorder,
} from "./tools/stock";
import {
  registerCreateSupplier,
  registerListSuppliers,
  registerUpdateSupplier,
} from "./tools/suppliers";
import { registerWidgetResources } from "./ui/widgets";

// The factory. The handler in index.ts calls this on EVERY request, so each
// request gets its own McpServer. Never create the McpServer at module level:
// a shared instance would be connected to several concurrent requests at once.
export async function createServer(): Promise<McpServer> {
  // WHO is calling comes from the verified access token (see context.ts), never from tool
  // input. It is read first so the confirmation codec can bind its sealed state to this
  // caller before the server is built.
  const { identity, directory, auth, rateLimit } = requestContext();

  // Destructive and irreversible tools ask this per-request service for confirmation. The
  // sealed state it mints is bound to this company and user, and the server verifies any
  // echoed state before a tool handler runs, so a state that is edited, expired or offered
  // by another person never reaches tool code. A missing or short MCP_CONFIRMATION_SECRET
  // makes every destructive tool refuse instead of running unasked.
  const confirmation = createConfirmationService(env.MCP_CONFIRMATION_SECRET, identity);

  const server = new McpServer(
    {
      name: "learn-mcp-step-21",
      version: "0.2.0",
    },
    {
      // Multi-round-trip integrity: the SDK calls this with the echoed `requestState` of a
      // retried tool call, before the handler runs, and answers `-32602 Invalid or expired
      // requestState` when it rejects.
      requestState: { verify: (state, ctx) => confirmation.verify(state, ctx) },
      // Shown to the client once, before any tool call.
      instructions: buildServerInstructions(),
    },
  );

  // Every company uses the same Neon branch through Hyperdrive, with row-level security
  // enforcing the company per transaction. DATABASE_URL (owner, BYPASSRLS) is deliberately
  // never used here.
  const route = await routeTenant(identity.orgId, env);
  const tenantCtx = { connectionString: route.connectionString, orgId: identity.orgId };

  // Wrap registration once, before any tool is registered: every handler call is then
  // audited (user, company, tool, time, result, duration) and read calls pass through a
  // per-user limit. Write tools keep their own write budget inside the handler, after the
  // role and confirmation checks. The consumer is built from the verified company and user
  // ids and the Worker's Rate Limiting bindings. See src/audit.ts and src/rate-limit.ts.
  installToolGuards(server, tenantCtx, () => rateLimit("read"));

  // The same per-user budget for the protocol faces that are not tools (resources/*).
  // Installed before those handlers are registered below, so every one of them passes
  // through the counter. See src/protocol-limit.ts.
  installProtocolGuards(server, {
    consumeRead: () => rateLimit("read"),
    consumeWrite: () => rateLimit("write"),
  });

  // Per-method scope challenges for those same protocol faces, so a token without
  // inventory:read cannot read widgets or resources.
  installProtocolScopeGuard(server);

  // Per-tool scope challenges: inventory:read for read tools, inventory:write for write
  // tools, admin:members for the carried auth/admin tools.
  const readScope = requireScope(SCOPES.INVENTORY_READ);
  const writeScope = requireScope(SCOPES.INVENTORY_WRITE);
  const adminScope = requireScope(SCOPES.ADMIN_MEMBERS);

  // Carried company administration tools. Every one takes the company from the verified
  // token and checks the caller's role in the database on this request.
  registerListCompanyMembers(server, identity, directory, adminScope);
  registerListAuditLog(server, identity, tenantCtx, adminScope);
  registerListMyCompanies(server, identity, directory, adminScope);
  registerGetCompanySettings(server, identity, tenantCtx, readScope);
  registerUpdateCompanySettings(server, confirmation, identity, tenantCtx, adminScope);
  registerInviteMember(server, identity, auth, adminScope);
  registerRemoveMember(server, confirmation, identity, auth, adminScope);

  // Core inventory read tools: products, suppliers, stock and purchase orders.
  registerSearchProducts(server, tenantCtx, readScope);
  registerGetProduct(server, tenantCtx, readScope);
  registerListSuppliers(server, tenantCtx, readScope);
  registerGetStockLevels(server, tenantCtx, readScope);
  registerSuggestReorder(server, tenantCtx, readScope);
  registerGetInventoryKpis(server, tenantCtx, readScope);
  registerListPurchaseOrders(server, tenantCtx, readScope);
  registerGetPurchaseOrder(server, identity, tenantCtx, readScope);
  registerGetImportStatus(server, identity, tenantCtx, readScope);

  // Core inventory write tools. Role checks run inside each handler; tools that spend money
  // or change/destroy stock or orders also pass through the confirmation gate.
  registerCreateProduct(server, identity, tenantCtx, writeScope);
  registerUpdateProduct(server, identity, tenantCtx, writeScope);
  registerUpdateReorderRules(server, identity, tenantCtx, writeScope);
  registerCreateSupplier(server, identity, tenantCtx, writeScope);
  registerUpdateSupplier(server, identity, tenantCtx, writeScope);
  registerAdjustStock(server, confirmation, identity, tenantCtx, writeScope);
  registerCreatePurchaseOrder(server, confirmation, identity, tenantCtx, writeScope);
  registerSubmitPurchaseOrder(server, identity, tenantCtx, env.PO_APPROVAL, writeScope);
  registerApprovePurchaseOrder(
    server,
    confirmation,
    identity,
    tenantCtx,
    env.PO_APPROVAL,
    writeScope,
  );
  registerReceivePurchaseOrder(
    server,
    confirmation,
    identity,
    tenantCtx,
    env.PO_APPROVAL,
    writeScope,
  );
  registerCancelPurchaseOrder(
    server,
    confirmation,
    identity,
    tenantCtx,
    env.PO_APPROVAL,
    writeScope,
  );
  registerStartStockImport(
    server,
    confirmation,
    identity,
    tenantCtx,
    env.STOCK_IMPORTS,
    writeScope,
  );
  registerResumeStockImport(
    server,
    confirmation,
    identity,
    tenantCtx,
    env.STOCK_IMPORTS,
    writeScope,
  );

  // Interactive widget resources (MCP Apps). Inventory tools will point at these with
  // _meta.ui.resourceUri; this serves the bundled HTML itself.
  registerWidgetResources(server);

  return server;
}
