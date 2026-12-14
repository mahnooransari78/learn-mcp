import type { McpServer, ScopeChallengeHandler } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import { linkCompanyOidcProvider } from "../auth/admin";
import type { AuthLike } from "../auth/types";
import { confirmableOutput, confirmationTokenSchema, type ConfirmationService } from "../confirmation";
import { assertSafeFetchUrl } from "../safe-fetch-url";
import type { Identity } from "../tenant";
import { safeErrorDetails, toolError } from "./errors";
import { enforceWriteLimit } from "./write-limit";

// Admin-only. Links THIS company's OIDC identity provider to THIS company (organization).
// The company comes from the verified token; no org_id is accepted.
export function registerLinkCompanySsoProvider(server: McpServer, confirmation: ConfirmationService, identity: Identity, auth: AuthLike, scopeChallenge?: ScopeChallengeHandler): void {
  server.registerTool(
    "link_company_oidc_provider",
    {
      title: "Link company OIDC provider (SSO)",
      description:
        "Admin-only. Links an OIDC identity provider to the current company (organization) so staff who sign in through it land in this company with the member role. " +
        "The company is taken from this connection (no company id input). " +
        "This configures enterprise SSO (Better Auth SSO plugin) for the company; it is different from the MCP connector OAuth sign-in. " +
        "Returns a clear error for members. The person is asked to confirm, and to type LINK SSO back, before the provider is linked.",
      inputSchema: z.object({
        provider_id: z.string().trim().min(3).max(64).regex(/^[a-z0-9-]+$/).describe("Stable provider id (lowercase letters, numbers, hyphens)."),
        issuer: z.string().url().max(2048).describe("OIDC issuer URL (e.g. https://accounts.google.com or your IdP issuer)."),
        domain: z.string().trim().min(3).max(255).describe("Email domain for this company (e.g. acme.com)."),
        client_id: z.string().trim().min(1).max(512).describe("OIDC client id from the IdP."),
        client_secret: z.string().trim().min(1).max(2048).describe("OIDC client secret from the IdP (handled as a secret; do not log)."),
        discovery_endpoint: z.string().url().max(2048).optional().describe("Optional OIDC discovery URL; defaults to <issuer>/.well-known/openid-configuration."),
        confirmation_token: confirmationTokenSchema,
      }),
      outputSchema: confirmableOutput(
        z.object({
          provider_id: z.string(),
          org_id: z.string(),
          status: z.string(),
        }),
      ),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
      scopeChallenge,
    },
    async (input, ctx) => {
      // Authority first: a member gets the 403 even if the limiter is unavailable.
      if (identity.role !== "admin") {
        return toolError("403: only company admins can link an SSO identity provider for this company.");
      }

      // Better Auth fetches the issuer and the discovery document, so both are an SSRF
      // surface (R2). Refuse the shapes an attacker uses before asking the person to confirm:
      // https, a public hostname, no credentials, the standard port.
      for (const [label, value] of [
        ["The OIDC issuer", input.issuer],
        ["The OIDC discovery endpoint", input.discovery_endpoint],
      ] as const) {
        if (value === undefined) continue;
        try {
          assertSafeFetchUrl(value, label);
        } catch (error) {
          return toolError(
            error instanceof Error ? error.message : `${label} is not an allowed address.`,
          );
        }
      }

      // Confirmation before the write. The summary never repeats the client secret: a form is
      // not a place for secrets, and the person is confirming the link, not the credential.
      const gate = await confirmation.check({
        ctx,
        token: input.confirmation_token,
        action: {
          tool: "link_company_oidc_provider",
          args: input,
          summary:
            `Link the OIDC provider "${input.provider_id}" to ${identity.orgId}: issuer ` +
            `${input.issuer}, email domain ${input.domain}. Staff who sign in through it ` +
            "join this company as members. The client secret you sent is stored with the " +
            "provider and is not shown here.",
          word: "LINK SSO",
          wordLabel: "Confirmation word",
        },
      });
      if (!gate.confirmed) return gate.result;

      const limited = await enforceWriteLimit("link_company_oidc_provider");
      if (limited) return limited;

      try {
        const result = await linkCompanyOidcProvider(auth, {
          orgId: identity.orgId,
          providerId: input.provider_id,
          issuer: input.issuer,
          domain: input.domain,
          clientId: input.client_id,
          clientSecret: input.client_secret,
          discoveryEndpoint: input.discovery_endpoint,
        });
        const text =
          `Linked OIDC provider ${result.providerId} to company ${result.orgId}. ` +
          `Staff who sign in through this provider can be provisioned into this company as members (per SSO org provisioning).`;
        return {
          content: [{ type: "text" as const, text }],
          structuredContent: { provider_id: result.providerId, org_id: result.orgId, status: "linked" },
        };
      } catch (error) {
        const msg = error instanceof Error ? error.message : "";
        if (msg === "SSO_PROVIDER_API_UNAVAILABLE") {
          return toolError(
            "SSO provider registration API is not available. Ensure @better-auth/sso is installed and the sso() plugin is enabled, then register the provider via the Better Auth SSO registration endpoint/API.",
          );
        }
        // A provider error can quote the issuer/discovery URL or the client credentials.
        // Log only the operation and safe identifiers, never the message.
        console.error("link_company_oidc_provider failed", {
          operation: "link_company_oidc_provider",
          ...safeErrorDetails(error),
        });
        return toolError("Failed to link the OIDC provider. Check the issuer/domain/client values and try again.");
      }
    },
  );
}
