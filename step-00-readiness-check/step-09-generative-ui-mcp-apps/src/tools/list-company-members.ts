import type { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import type { Directory, Identity } from "../tenant";
import { toolError } from "./errors";

const memberSchema = z.object({
  name: z.string(),
  email: z.string(),
  role: z.enum(["member", "admin"]),
});

// Admin-only. It takes NO input: the company is the one this connection was made for, taken
// from the verified token, so there is nothing for the model (or anyone steering it) to aim
// at another company. A member gets an ordinary 403-style tool error, not a step-up
// challenge, because consenting to more scopes cannot make someone an admin.
export function registerListCompanyMembers(server: McpServer, identity: Identity, directory: Directory): void {
  server.registerTool(
    "list_company_members",
    {
      title: "List company members",
      description:
        "Lists the people in the company this connection was made for, with their name, email and role (member or admin). " +
        "Only company admins may use it; a member gets a 403 error. It takes no input and cannot show any other company. " +
        "Read-only: it does not change anyone's access.",
      inputSchema: z.object({}),
      outputSchema: z.object({
        members: z.array(memberSchema),
        total: z.number().int().describe("How many members the company has."),
      }),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async () => {
      if (identity.role !== "admin") {
        return toolError(
          "403: only company admins can list the company's members. Ask an admin of this company, " +
            "or use the notes tools, which any member can use.",
        );
      }
      try {
        const found = await directory.listMembers(identity.orgId);
        const members = found.map(({ name, email, role }) => ({ name, email, role }));
        const lines = members.map((m) => `${m.name} | ${m.email} | ${m.role}`);
        const text =
          members.length === 0
            ? "This company has no members."
            : `${members.length} members (name | email | role):\n${lines.join("\n")}`;
        return { content: [{ type: "text" as const, text }], structuredContent: { members, total: members.length } };
      } catch (error) {
        console.error("Listing company members failed:", error);
        return toolError("The member list is temporarily unavailable. Try the same call again in a moment.");
      }
    },
  );
}
