import type { McpServer, ScopeChallengeHandler } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import type { Directory, Identity } from "../tenant";

// The company comes from the verified token (the connection is bound to one company for its
// whole life). This tool never switches company; it tells the user how to reconnect for another.
export function registerListMyCompanies(server: McpServer, identity: Identity, directory: Directory, scopeChallenge?: ScopeChallengeHandler): void {
  server.registerTool(
    "list_my_companies",
    {
      title: "List my companies",
      description:
        "Shows the company this connection is using right now and your role in it. " +
        "This server is bound to one company per connection: to work in another company, remove this connector and add it again, then choose that company during sign-in. " +
        "No tool can switch the company a token speaks for. Read-only.",
      inputSchema: z.object({}),
      outputSchema: z.object({
        current_company: z.object({ org_id: z.string(), role: z.enum(["member", "admin"]), tier: z.enum(["shared", "dedicated"]) }),
        how_to_switch: z.string(),
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      scopeChallenge,
    },
    async () => {
      // Re-confirm membership/role is still current (request context already did; this is defensive and keeps the message accurate).
      const role = await directory.roleOf(identity.orgId, identity.userId);
      const activeRole = role ?? identity.role;
      const text =
        `Current company (this connection): ${identity.orgId}\n` +
        `Your role: ${activeRole}\n` +
        `Tier: ${identity.tier}\n\n` +
        `To work in another company, remove this connector and add it again, then choose that company when you connect. ` +
        `For security, no tool can switch the company a token speaks for.`;
      return {
        content: [{ type: "text" as const, text }],
        structuredContent: {
          current_company: { org_id: identity.orgId, role: activeRole, tier: identity.tier },
          how_to_switch: "Remove this connector and add it again, then choose the other company during sign-in. No tool can switch companies.",
        },
      };
    },
  );
}
