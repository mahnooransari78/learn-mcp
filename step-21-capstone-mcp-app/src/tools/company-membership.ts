import type { McpServer, ScopeChallengeHandler } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import { inviteMember, removeMember } from "../auth/admin";
import type { AuthLike } from "../auth/types";
import {
  CONFIRMATION_WORD_TOOL_NOTE,
  confirmableOutput,
  confirmationTokenSchema,
  confirmationWordSchema,
  type ConfirmationService,
} from "../confirmation";
import type { Identity } from "../tenant";
import { safeErrorDetails, toolError } from "./errors";
import { enforceWriteLimit } from "./write-limit";

const emailSchema = z.string().trim().email().max(320);
const roleSchema = z.enum(["staff", "manager"]);

export function registerInviteMember(
  server: McpServer,
  identity: Identity,
  auth: AuthLike,
  scopeChallenge?: ScopeChallengeHandler,
): void {
  server.registerTool(
    "invite_member",
    {
      title: "Invite a member",
      description:
        "Manager-only. Creates a pending invitation for a person to join the current company (the company this connection was made for). " +
        "Takes an email and role (staff or manager). No company id is accepted. Staff get a 403 error.",
      inputSchema: z.object({
        email: emailSchema.describe("Email address of the person to invite."),
        role: roleSchema.default("staff").describe("Role to grant when they accept (staff or manager)."),
      }),
      outputSchema: z.object({
        invitation_id: z.string(),
        email: z.string(),
        role: roleSchema,
        status: z.string(),
        org_id: z.string(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      scopeChallenge,
    },
    async ({ email, role }) => {
      // Authority first: staff get the 403 even if the limiter is unavailable.
      if (identity.role !== "manager") {
        return toolError("403: only company managers can invite members to this company.");
      }

      const limited = await enforceWriteLimit("invite_member");
      if (limited) return limited;

      try {
        const result = await inviteMember(auth, identity.orgId, identity.userId, email, role);
        const text = `Invited ${result.email} to ${identity.orgId} as ${result.role} (invitation ${result.invitationId}, status ${result.status}).`;
        return {
          content: [{ type: "text" as const, text }],
          structuredContent: {
            invitation_id: result.invitationId,
            email: result.email,
            role: result.role,
            status: result.status,
            org_id: identity.orgId,
          },
        };
      } catch (error) {
        const message = error instanceof Error ? error.message : "";
        if (message === "ALREADY_MEMBER") return toolError("That person is already a member of this company.");
        // The auth provider's error can quote the request body (an email) or a token. Log
        // only the operation and safe identifiers, never the error object or its message.
        console.error("invite_member failed", {
          operation: "invite_member",
          ...safeErrorDetails(error),
        });
        return toolError("Failed to create the invitation. Try again in a moment.");
      }
    },
  );
}

export function registerRemoveMember(
  server: McpServer,
  confirmation: ConfirmationService,
  identity: Identity,
  auth: AuthLike,
  scopeChallenge?: ScopeChallengeHandler,
): void {
  server.registerTool(
    "remove_member",
    {
      title: "Remove a member",
      description:
        "Manager-only. Removes a person from the current company by email. The company comes from this connection (no company id is accepted). " +
        "A removed member loses access on their next call because membership is re-checked on every request. Staff get a 403 error. " +
        "The person is asked to confirm, and to type the member's email back, before anything changes. " +
        CONFIRMATION_WORD_TOOL_NOTE,
      inputSchema: z.object({
        email: emailSchema.describe("Email address of the member to remove from this company."),
        confirmation_token: confirmationTokenSchema,
        confirmation_word: confirmationWordSchema,
      }),
      outputSchema: confirmableOutput(
        z.object({
          removed_user_id: z.string(),
          email: z.string(),
          org_id: z.string(),
        }),
      ),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
      scopeChallenge,
    },
    async ({ email, confirmation_token, confirmation_word }, ctx) => {
      // Authority first: staff get the 403 even if the limiter is unavailable.
      if (identity.role !== "manager") {
        return toolError("403: only company managers can remove members from this company.");
      }

      // Then confirmation, before the write is attempted or a quota is spent: removing a
      // member cannot be undone from this server.
      const gate = await confirmation.check({
        ctx,
        token: confirmation_token,
        confirmationWord: confirmation_word,
        action: {
          tool: "remove_member",
          args: { email },
          summary:
            `Remove ${email} from ${identity.orgId}. They lose access on their next call. ` +
            "This cannot be undone here: a manager would have to invite them again.",
          word: email,
          wordLabel: "Member email",
        },
      });
      if (!gate.confirmed) return gate.result;

      const limited = await enforceWriteLimit("remove_member");
      if (limited) return limited;

      try {
        const result = await removeMember(auth, identity.orgId, email, identity.userId);
        const text = `Removed ${result.email} (${result.removedUserId}) from ${identity.orgId}. They will lose access on their next call.`;
        return {
          content: [{ type: "text" as const, text }],
          structuredContent: { removed_user_id: result.removedUserId, email: result.email, org_id: identity.orgId },
        };
      } catch (error) {
        const message = error instanceof Error ? error.message : "";
        if (message === "MEMBER_NOT_FOUND") return toolError("No member with that email was found in this company.");
        if (message === "CANNOT_REMOVE_SELF") return toolError("You cannot remove yourself from the company.");
        if (message === "LAST_MANAGER") return toolError("You cannot remove the last manager of the company.");
        // Same rule as invite_member: the error can carry the member's email or a token.
        console.error("remove_member failed", {
          operation: "remove_member",
          ...safeErrorDetails(error),
        });
        return toolError("Failed to remove the member. Try again in a moment.");
      }
    },
  );
}
