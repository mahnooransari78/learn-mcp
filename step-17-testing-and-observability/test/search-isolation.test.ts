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
import type { Client } from "pg";
import { searchSalesPolicies } from "../src/search.js";
import { forTenant } from "../src/db/tenant.js";

const APP_DATABASE_URL = process.env.APP_DATABASE_URL!;
const ENTERPRISE_DATABASE_URL = process.env.ENTERPRISE_APP_DATABASE_URL || APP_DATABASE_URL;

const ORG_BRIGHTLINE = "org_brightline_001";
const ORG_CEDAR_RIDGE = "org_cedarridge_001";

// The passages on this branch hold real @cf/baai/bge-m3 vectors, and this test compares a
// question against them. The deterministic test embedder lives in a different vector space,
// so every similarity would fall under the threshold and the search would abstain for the
// wrong reason. Fail loudly rather than let the test pass or fail on a mismatch.
if (process.env.EMBEDDINGS_MODE !== "production") {
  throw new Error(
    "search-isolation needs EMBEDDINGS_MODE=production: the stored passages are bge-m3 " +
      "vectors. Set it in .dev.vars; do not re-embed the data with the test embedder.",
  );
}

/**
 * Reads a passage's real embedding as a number[].
 *
 * The row is read through the tenant's own transaction, so row-level security applies:
 * a company can only ever load its own vector.
 */
async function storedEmbedding(
  client: Client,
  documentId: string,
  lineStart: number,
): Promise<number[]> {
  const { rows } = await client.query<{ embedding: string }>(
    `SELECT embedding::text AS embedding
       FROM policy_passages
      WHERE org_id = current_setting('app.tenant_id', true)
        AND document_id = $1
        AND line_start = $2
      LIMIT 1`,
    [documentId, lineStart],
  );
  const stored = rows[0]?.embedding;
  assert.ok(stored, `no passage ${documentId} line ${lineStart} for this company`);
  return JSON.parse(stored) as number[];
}

/**
 * Stands in for the Workers AI binding, which Node cannot reach.
 *
 * It returns the production bge-m3 vector of the question taken from the branch's own data,
 * so search keeps its real code path: cosine distance, the threshold and citations all
 * behave exactly as they do in the deployed Worker.
 */
function aiReturning(vector: number[]): Ai {
  return {
    run: async (_model: string, input: { text: string[] }) => ({
      data: input.text.map(() => vector),
    }),
  } as unknown as Ai;
}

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
        // The question vector is the real bge-m3 vector of Brightline's own 10% new-customer
        // rule, read under Brightline's tenant. It matches this question's meaning.
        const questionVector = await storedEmbedding(client, "discount-policy", 3);
        return await searchSalesPolicies(client, aiReturning(questionVector), query);
      },
    );

    // Search as Cedar Ridge
    const cedarRidgeResult = await forTenant(
      { connectionString: ENTERPRISE_DATABASE_URL, orgId: ORG_CEDAR_RIDGE },
      async (client) => {
        const questionVector = await storedEmbedding(client, "discount-policy", 3);
        return await searchSalesPolicies(client, aiReturning(questionVector), query);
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
      /new customer[s]?.*15%/i,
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
