/**
 * Cross-tenant isolation test for semantic search.
 *
 * Book lesson 19.13: search by meaning must respect tenant boundaries just like any other query.
 * This test proves that Company A's search never returns Company B's passages, even when
 * Company B's policies use similar words.
 */

import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import { Pool } from "@neondatabase/serverless";
import { searchSalesPolicies } from "../src/search.js";
import { forTenant } from "../src/db/tenant.js";

const APP_DATABASE_URL = process.env.APP_DATABASE_URL!;
const ENTERPRISE_DATABASE_URL = process.env.ENTERPRISE_APP_DATABASE_URL || APP_DATABASE_URL;

const ORG_BRIGHTLINE = "org_brightline_001";
const ORG_CEDAR_RIDGE = "org_cedarridge_001";

describe("Semantic search: cross-tenant isolation", () => {
  it("Company A's search never returns Company B's passages", async () => {
    // Both companies have discount policies, but with different limits:
    // - Brightline: 10% (new), 15% (existing), 20% (VIP)
    // - Cedar Ridge: 15% (new), 20% (existing), 25% (VIP)

    const query = "What discount can I give to a new customer?";

    // Search as Brightline
    const brightlineResult = await forTenant(
      { connectionString: APP_DATABASE_URL, orgId: ORG_BRIGHTLINE },
      async (client) => {
        return await searchSalesPolicies(client, null, query); // null = test embedder
      },
    );

    // Search as Cedar Ridge
    const cedarRidgeResult = await forTenant(
      { connectionString: ENTERPRISE_DATABASE_URL, orgId: ORG_CEDAR_RIDGE },
      async (client) => {
        return await searchSalesPolicies(client, null, query);
      },
    );

    // Both searches should succeed (not abstain)
    assert.equal(brightlineResult.abstained, false, "Brightline search should find passages");
    assert.equal(cedarRidgeResult.abstained, false, "Cedar Ridge search should find passages");

    // Brightline should see only its 10% new customer limit
    const brightlinePassages = brightlineResult.passages!;
    assert.ok(brightlinePassages.length > 0, "Brightline should have passages");

    const brightlineText = brightlinePassages.map((p) => p.content).join(" ");
    assert.match(
      brightlineText,
      /10%/,
      "Brightline should see its 10% new customer discount"
    );
    assert.doesNotMatch(
      brightlineText,
      /15%.*new customer/i,
      "Brightline should NOT see Cedar Ridge's 15% new customer discount"
    );

    // Cedar Ridge should see only its 15% new customer limit
    const cedarRidgePassages = cedarRidgeResult.passages!;
    assert.ok(cedarRidgePassages.length > 0, "Cedar Ridge should have passages");

    const cedarRidgeText = cedarRidgePassages.map((p) => p.content).join(" ");
    assert.match(
      cedarRidgeText,
      /15%.*new customer/i,
      "Cedar Ridge should see its 15% new customer discount"
    );
    assert.doesNotMatch(
      cedarRidgeText,
      /10%.*new customer/i,
      "Cedar Ridge should NOT see Brightline's 10% new customer discount"
    );

    // Verify file paths confirm tenant isolation
    brightlinePassages.forEach((p) => {
      assert.match(
        p.file,
        /brightline/,
        `Brightline passage should come from brightline files, got: ${p.file}`
      );
    });

    cedarRidgePassages.forEach((p) => {
      assert.match(
        p.file,
        /cedar-ridge/,
        `Cedar Ridge passage should come from cedar-ridge files, got: ${p.file}`
      );
    });
  });

  it("Search returns no results when company has no policies", async () => {
    // Create a tenant context for a company that doesn't exist in policy_passages
    const fakeOrgId = "org_fake_999";

    const result = await forTenant(
      { connectionString: APP_DATABASE_URL, orgId: fakeOrgId },
      async (client) => {
        return await searchSalesPolicies(client, null, "What is the discount policy?");
      },
    );

    assert.equal(result.abstained, true, "Should abstain when company has no policies");
    assert.match(
      result.message || "",
      /no policy/i,
      "Message should explain no policies found"
    );
  });

  it("Search abstains when question is off-topic (below threshold)", async () => {
    // A completely unrelated question should return low similarity
    const query = "What is the weather forecast for tomorrow?";

    const result = await forTenant(
      { connectionString: APP_DATABASE_URL, orgId: ORG_BRIGHTLINE },
      async (client) => {
        return await searchSalesPolicies(client, null, query);
      },
    );

    // Should abstain because nothing is relevant
    assert.equal(result.abstained, true, "Should abstain for off-topic questions");
    assert.match(
      result.message || "",
      /policies do not answer/i,
      "Message should say policies don't cover it"
    );
  });
});
