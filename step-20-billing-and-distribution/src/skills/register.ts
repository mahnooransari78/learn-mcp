import type { McpServer } from "@modelcontextprotocol/server";
import { SkillsExtension, type SkillSource } from "@modelcontextprotocol/server/ext/skills";
import type { Identity } from "../tenant.js";
import type { TenantContext } from "../db/tenant.js";
import { readCompanyPlaybook } from "../company-playbook-store.js";
import { DEFAULT_COMPANY_PLAYBOOK, type CompanyPlaybook } from "../company-playbook.js";
import {
  MONTHLY_SALES_REVIEW_FILES,
  monthlySalesReviewEntry,
  monthlySalesReviewFileUri,
} from "./monthly-sales-review/skill.js";
import {
  COMPANY_PLAYBOOK_URI,
  companyPlaybookEntry,
  renderCompanyPlaybook,
} from "./company-playbook.js";

/**
 * Serves the skills this server publishes, using the Skills over MCP extension
 * (io.modelcontextprotocol/skills).
 *
 * The extension is attached to the per-request McpServer that createServer() builds, so
 * the per-company source closes over THIS request's verified identity and tenant context.
 * No skill content is shared between requests: the monthly-sales-review skill is static,
 * and the company-playbook skill is rendered per request from the caller's Neon row.
 *
 * cacheHint is private with ttlMs 0. The catalogue differs by company, so it must never sit
 * in a shared cache; and approval is content-bound, so a client should fetch a fresh entry
 * rather than trust an old one after the text changes.
 */
export const SKILLS_CACHE_HINT = { ttlMs: 0, cacheScope: "private" } as const;

// Tests inject a fake reader so the wire test needs no database. Production uses the
// tenant-scoped store, which goes through row-level security.
export interface SkillDependencies {
  readPlaybook?: (ctx: TenantContext) => Promise<CompanyPlaybook>;
}

export function registerSkills(
  server: McpServer,
  identity: Identity,
  ctx: TenantContext,
  deps: SkillDependencies = {},
): void {
  const extension = new SkillsExtension({
    source: createSkillSource(identity, ctx, deps.readPlaybook ?? readCompanyPlaybook),
    cacheHint: SKILLS_CACHE_HINT,
  });
  extension.attach(server);
}

// One structured line per skills request, so `wrangler tail` shows which company loaded
// which skill. The skill text is served to the caller anyway, so only the method and URI
// are logged; no tool input, no rows. The per-company URI carries no company id.
function logSkillAccess(identity: Identity, event: string, uri?: string): void {
  console.log(
    JSON.stringify({ event, org: identity.orgId, ...(uri === undefined ? {} : { uri }) }),
  );
}

function createSkillSource(
  identity: Identity,
  ctx: TenantContext,
  readPlaybook: (ctx: TenantContext) => Promise<CompanyPlaybook>,
): SkillSource {
  // Read the caller's playbook at most once per request, so skills/list, skills/get and
  // resources/read in the same request all describe the same bytes (and the same digest).
  let playbook: Promise<CompanyPlaybook> | undefined;

  function loadPlaybook(): Promise<CompanyPlaybook> {
    playbook ??= readPlaybook(ctx).catch((error) => {
      // The shared skill must still load if the playbook row cannot be read. Serve the
      // placeholder (which tells the model not to guess) and leave a safe log line; never
      // log the content or a row value.
      const details = error as { code?: unknown; constraint?: unknown };
      console.error("Company playbook read failed; serving the placeholder", {
        operation: "skills.company_playbook",
        org: identity.orgId,
        code: typeof details?.code === "string" ? details.code : undefined,
        constraint: typeof details?.constraint === "string" ? details.constraint : undefined,
      });
      return { ...DEFAULT_COMPANY_PLAYBOOK };
    });
    return playbook;
  }

  return {
    async list() {
      logSkillAccess(identity, "skills.list");
      const [shared, company] = await Promise.all([
        monthlySalesReviewEntry(),
        loadPlaybook().then(companyPlaybookEntry),
      ]);
      return { skills: [shared, company] };
    },
    async get(uri) {
      logSkillAccess(identity, "skills.get", uri);
      if (uri === COMPANY_PLAYBOOK_URI) {
        return companyPlaybookEntry(await loadPlaybook());
      }
      const entry = await monthlySalesReviewEntry();
      return uri === entry.uri ? entry : undefined;
    },
    async read(uri) {
      // Serve only files listed in the manifest. The loops are over each skill's own file
      // map, so a URI for another file or another skill is simply not found.
      for (const [path, text] of Object.entries(MONTHLY_SALES_REVIEW_FILES)) {
        if (monthlySalesReviewFileUri(path) === uri) {
          logSkillAccess(identity, "skills.read", uri);
          return { text, mimeType: path.endsWith(".md") ? "text/markdown" : "text/plain" };
        }
      }
      if (uri === COMPANY_PLAYBOOK_URI) {
        logSkillAccess(identity, "skills.read", uri);
        return {
          text: renderCompanyPlaybook(await loadPlaybook()),
          mimeType: "text/markdown",
        };
      }
      return undefined;
    },
  };
}
