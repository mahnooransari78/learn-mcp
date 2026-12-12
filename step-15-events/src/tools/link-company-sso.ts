import type { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import { linkCompanyOidcProvider } from "../auth/admin";
import type { AuthLike } from "../auth/types";
import type { Identity } from "../tenant";
import { toolError } from "./errors";
import { enforceWriteLimit } from "./write-limit";

// Admin-only. Links THIS company's OIDC identity provider to THIS company (organization).
// The company comes from the verified token; no org_id is accepted.
export function registerLinkCompanySsoProvider(server: McpServer, identity: Identity, auth: AuthLike): void {
  server.registerTool(
    "link_company_oidc_provider",
    {
      title: "Link company OIDC provider (SSO)",
      description:
        "Admin-only. Links an OIDC identity provider to the current company (organization) so staff who sign in through it land in this company with the member role. " +
        "The company is taken from this connection (no company id input). " +
        "This configures enterprise SSO (Better Auth SSO plugin) for the company; it is different from the MCP connector OAuth sign-in. " +
        "Returns a clear error for members.",
      inputSchema: z.object({
        provider_id: z.string().trim().min(3).max(64).regex(/^[a-z0-9-]+$/).describe("Stable provider id (lowercase letters, numbers, hyphens)."),
        issuer: z.string().url().describe("OIDC issuer URL (e.g. https://accounts.google.com or your IdP issuer)."),
        domain: z.string().trim().min(3).max(255).describe("Email domain for this company (e.g. acme.com)."),
        client_id: z.string().trim().min(1).describe("OIDC client id from the IdP."),
        client_secret: z.string().trim().min(1).describe("OIDC client secret from the IdP (handled as a secret; do not log)."),
        discovery_endpoint: z.string().url().optional().describe("Optional OIDC discovery URL; defaults to <issuer>/.well-known/openid-configuration."),
      }),
      outputSchema: z.object({
        provider_id: z.string(),
        org_id: z.string(),
        status: z.string(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async (input) => {
      // Authority first: a member gets the 403 even if the limiter is unavailable.
      if (identity.role !== "admin") {
        return toolError("403: only company admins can link an SSO identity provider for this company.");
      }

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
        console.error("link_company_oidc_provider failed:", { message: msg });
        return toolError("Failed to link the OIDC provider. Check the issuer/domain/client values and try again.");
      }
    },
  );
}
