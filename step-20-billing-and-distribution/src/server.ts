import { McpServer } from "@modelcontextprotocol/server";
import { env } from "cloudflare:workers";
import { createConfirmationService } from "./confirmation";
import { installToolGuards } from "./audit";
import { installProtocolGuards } from "./protocol-limit";
import { installProtocolScopeGuard } from "./protocol-scope";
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
import { registerGetSalesKpis } from "./tools/get-sales-kpis";
import { registerGetImportStatus } from "./tools/get-import-status";
import { registerGetReportStatus } from "./tools/get-report-status";
import { registerStartSalesReport } from "./tools/start-sales-report";
import { registerApproveReport } from "./tools/approve-report";
import { registerGetCompanySettings, registerUpdateCompanySettings } from "./tools/company-settings";
import { registerInviteMember, registerRemoveMember } from "./tools/company-membership";
import { registerLinkCompanySsoProvider } from "./tools/link-company-sso";
import { registerListCompanyMembers } from "./tools/list-company-members";
import { registerListAuditLog } from "./tools/audit-log";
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
import { registerTasks } from "./tasks/register";
import { createEventEmitter } from "./events/emit";
import { registerEvents } from "./events/register";
import { registerListRecentEvents } from "./tools/list-recent-events";
import { PLAN_IDS, type PlanId } from "./billing/plans";
import { registerGetMyPlan } from "./tools/get-my-plan";
import { registerStartPlanCheckout } from "./tools/plan-checkout";
import { createStripeCheckoutGateway } from "./billing/stripe-gateway";
import { SCOPES } from "./auth/config";
import { requireScope } from "./auth/guard";
import { buildServerInstructions, resolveListingSurface } from "./listing-surface";

// The factory. The handler in index.ts calls this on EVERY request, so each
// request gets its own McpServer. Never create the McpServer at module level:
// a shared instance would be connected to several concurrent requests at once.
export async function createServer(): Promise<McpServer> {
  // WHO is calling comes from the verified access token (see context.ts), never from tool
  // input. It is read first so the confirmation codec can bind its sealed state to this
  // caller before the server is built.
  const { identity, directory, auth, settingsCache, requestId, userState } = requestContext();

  // Destructive and irreversible tools ask this per-request service for confirmation (step
  // 16, prompt 4). The sealed state it mints is bound to this company and user, and the
  // server verifies any echoed state before a tool handler runs, so a state that is edited,
  // expired or offered by another person never reaches tool code. A missing or short
  // MCP_CONFIRMATION_SECRET makes every destructive tool refuse instead of running unasked.
  const confirmation = createConfirmationService(env.MCP_CONFIRMATION_SECRET, identity);
  // Offline Worker tests bind BILLING_TEST_PLAN so the plan check can run without Neon.
  // Production leaves it unset and always reads the plan from the database.
  const testPlan = (env as unknown as { BILLING_TEST_PLAN?: string }).BILLING_TEST_PLAN;
  const planIdOverride =
    testPlan && (PLAN_IDS as readonly string[]).includes(testPlan)
      ? (testPlan as PlanId)
      : undefined;

  const rawListingSurface: string | undefined = env.LISTING_SURFACE;
  if (
    rawListingSurface !== undefined &&
    rawListingSurface !== "" &&
    rawListingSurface !== "standard" &&
    rawListingSurface !== "chatgpt"
  ) {
    console.error("Unrecognised LISTING_SURFACE; using the ChatGPT-safe listing profile", {
      operation: "config.listing_surface",
    });
  }
  const chatgptListing = resolveListingSurface(rawListingSurface) === "chatgpt";

  const server = new McpServer(
    {
      name: "learn-mcp-step-20",
      version: "0.2.0",
    },
    {
      // Multi-round-trip integrity: the SDK calls this with the echoed `requestState` of a
      // retried tool call, before the handler runs, and answers `-32602 Invalid or expired
      // requestState` when it rejects.
      requestState: { verify: (state, ctx) => confirmation.verify(state, ctx) },
      // Shown to the client once, before any tool call. It maps each user intent to the
      // tool and approved widget that answers it, so the model does not have to infer the
      // routing from the tool descriptions alone.
      instructions: buildServerInstructions(chatgptListing),
    },
  );

  // The store is scoped to that company, so none of the tools below can reach another
  // company's data. Route the company to its database (shared tier -> shared Hyperdrive;
  // enterprise tier -> its own Hyperdrive). Tool code never knows which tier it is using.
  // DATABASE_URL (owner, BYPASSRLS) is deliberately never used here.
  const route = await routeTenant(identity.orgId, env);
  const store = new SalesStore(route.connectionString, identity.orgId);
  const tenantCtx = { connectionString: route.connectionString, orgId: identity.orgId };

  // Wrap registration once, before any tool is registered: every handler call is then
  // audited (user, company, tool, time, result, duration) and read/AI calls pass through a
  // per-user limit. Write tools keep their own limit inside the handler, after the role and
  // confirmation checks. See src/audit.ts.
  installToolGuards(
    server,
    tenantCtx,
    undefined,
    env.BETTER_AUTH_URL,
    planIdOverride,
    chatgptListing,
  );

  // The same per-user budget for the protocol faces that are not tools (events/*, tasks/*,
  // resources/*, skills/*). Installed before those handlers are registered below, so every
  // one of them passes through the counter. See src/protocol-limit.ts.
  installProtocolGuards(server);

  // Per-method scope challenges for those same protocol faces, so a read-only token cannot
  // subscribe to webhooks or update a task, and a write-only token cannot read events,
  // resources or skills. The SDK calls this resolver before the rate-limit wrapper and the
  // handler, so a refused call gets 403 insufficient_scope and spends no budget.
  installProtocolScopeGuard(server);

  // Events are emitted by enqueueing, never by delivering inside the tool call. The emitter
  // is bound to this request's verified identity, so every message carries the tenant
  // envelope from step 7.
  const emitter = createEventEmitter(env.EVENTS, identity, requestId, env.EVENTS_QUEUE_NAME);

  // Per-tool scope challenges: sales:read for read tools, sales:write for write tools,
  // admin:members for admin-only tools.
  const readScope = requireScope(SCOPES.SALES_READ);
  const writeScope = requireScope(SCOPES.SALES_WRITE);
  const adminScope = requireScope(SCOPES.ADMIN_MEMBERS);

  // Register the sales tools. create_order and submit_draft write to Neon; the summary,
  // listing and draft-viewing tools are read-only. The older tools stay available for
  // schema discovery and comparisons.
  registerDescribeSchema(server, store, identity, adminScope);
  registerAnswerBusinessQuestion(server, store, readScope);
  registerGetSalesSummary(server, store, readScope);
  registerGetSalesKpis(server, store, readScope);
  registerGetMyPlan(
    server,
    tenantCtx,
    env.BETTER_AUTH_URL,
    readScope,
    planIdOverride,
    chatgptListing,
  );
  registerListOrders(server, store, readScope);
  registerCreateOrder(server, store, emitter, writeScope);
  registerBulkImportOrders(
    server,
    confirmation,
    identity,
    tenantCtx,
    env.ORDER_IMPORTS,
    env.ORDER_IMPORTS_QUEUE_NAME,
    writeScope,
  );
  registerGetImportStatus(server, identity, tenantCtx, readScope);
  // A full-year report is one Workflow instance per call. Both tools take the binding from
  // here so the tool modules stay free of `cloudflare:workers` and can load in Node tests.
  registerStartSalesReport(
    server,
    confirmation,
    identity,
    tenantCtx,
    env.SALES_REPORT,
    writeScope,
    planIdOverride,
    chatgptListing,
  );
  registerGetReportStatus(server, identity, tenantCtx, env.SALES_REPORT, readScope);
  // A finished report waits for an admin's approval before it is published. The role is
  // checked here and again inside the run, just before publishing.
  registerApproveReport(server, confirmation, identity, tenantCtx, env.SALES_REPORT, adminScope);
  // MCP Tasks: expose the step 13 Workflow as standard MCP tasks. start_sales_report
  // returns a task handle when the client supports Tasks; tasks/get polls status;
  // tasks/update delivers approval; tasks/cancel terminates the run.
  registerTasks(server, identity, tenantCtx, env.SALES_REPORT);
  // MCP Events: advertise the extension, answer events/list and events/poll from the
  // company event log, and register webhook subscriptions in the user's Durable Object.
  // The Queue delivers; these handlers only read and record intent.
  registerEvents(server, identity, tenantCtx, userState, settingsCache);
  registerListRecentEvents(server, tenantCtx, readScope);
  registerDraftTools(server, confirmation, store, emitter, writeScope);
  registerShowOrderForm(server, store, readScope);
  registerCompareDesigns(server, store, readScope);
  registerListCompanyMembers(server, identity, directory, adminScope);
  registerListAuditLog(server, identity, tenantCtx, adminScope);
  registerListMyCompanies(server, identity, directory, readScope);
  registerGetCompanySettings(server, identity, tenantCtx, settingsCache, readScope);
  registerUpdateCompanySettings(server, confirmation, identity, tenantCtx, settingsCache, adminScope);
  // The per-company skill is the read path; these tools let an admin inspect and replace
  // the text, and let non-skill clients read it.
  registerGetCompanyPlaybook(server, tenantCtx, readScope);
  registerUpdateCompanyPlaybook(server, confirmation, identity, tenantCtx, adminScope);
  registerInviteMember(server, identity, auth, adminScope);
  registerRemoveMember(server, confirmation, identity, auth, adminScope);
  registerLinkCompanySsoProvider(server, confirmation, identity, auth, adminScope);
  // Standard profile only: the ChatGPT listing does not register the checkout tool at all.
  if (!chatgptListing) {
    // Billing: a company owner or admin starts a Stripe Checkout session; the plan changes
    // only when Stripe's signed webhook (POST /stripe/webhook) confirms it.
    registerStartPlanCheckout(
      server,
      identity,
      tenantCtx,
      {
        baseUrl: env.BETTER_AUTH_URL,
        gateway: () => createStripeCheckoutGateway(env.STRIPE_SECRET_KEY),
      },
      adminScope,
      confirmation,
    );
  }

  // Semantic search tools: search policies and products by meaning.
  registerSearchSalesPolicy(server, tenantCtx, readScope);
  registerFindProducts(server, tenantCtx, readScope);
  registerAddPolicyDocument(server, confirmation, identity, tenantCtx, adminScope);
  registerEmbedProducts(server, confirmation, identity, tenantCtx, adminScope);

  // Interactive widgets (MCP Apps). The KPI, chart, table, form and task-status tools
  // point at these with _meta.ui.resourceUri; this serves the bundled HTML itself.
  registerWidgetResources(server);

  // Skills over MCP: the shared procedure for a monthly sales review (inlined at build
  // time) and this company's own playbook, rendered from its Neon row on every request.
  registerSkills(server, identity, tenantCtx);

  return server;
}
