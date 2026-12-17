/**
 * Semantic search: find policy passages and products by meaning.
 *
 * Book lessons 19.13 (retrieval from zero), 19.14 (pgvector), 19.15 (cite or abstain),
 * and 19.16 (measuring retrieval). Search by cosine distance within the signed-in company,
 * return passages with citations, and abstain when nothing is close enough.
 */

import type { Client } from 'pg';
import { embed, EMBEDDING_MODEL, distanceToSimilarity } from './embeddings.js';

/**
 * Similarity threshold: the minimum score we accept before abstaining.
 * Below this, the tool says the policies don't cover the question.
 *
 * Measured on this step's question set (evals/retrieval.json):
 *   Real bge-m3: on-topic expected passages scored 61.3%+, off-topic top hit 35.7%,
 *   so every answerable question and both abstentions work anywhere from 0.36 to 0.61.
 *   Test embedder (CI): found passages scored 66.7%+, off-topic top hit stayed under 1%.
 *   0.50 sits in the middle of the real-model range, leaving room on both sides.
 *   Product search shares this threshold: correct products scored 52.6%+, while
 *   off-topic product queries topped out at 48.0%.
 * The domain expert (not the builder) sets this threshold based on the eval results.
 */
const SIMILARITY_THRESHOLD = 0.50;

export interface PolicyPassage {
  document: string;
  file: string;
  line: number;
  content: string;
  similarity: number;
}

export interface PolicySearchResult {
  abstained: boolean;
  message?: string;
  passages?: PolicyPassage[];
}

export interface Product {
  productId: string;
  name: string;
  categoryName: string;
  currentPrice: number;
  similarity: number;
}

/**
 * Search sales policies by meaning within the signed-in company.
 *
 * Returns the top 3 passages above the threshold, or abstains if nothing is close enough.
 * The company comes from the transaction context (set_config), never from tool input.
 *
 * @param client - Database client with tenant context already set
 * @param ai - Workers AI binding for embeddings
 * @param query - The user's question
 * @returns Passages with citations, or abstention message
 */
export async function searchSalesPolicies(
  client: Client,
  ai: Ai | null,
  query: string,
): Promise<PolicySearchResult> {
  // Embed the question with the same model as the passages
  const [questionEmbedding] = await embed(ai, [query]);
  const vectorStr = '[' + questionEmbedding.join(',') + ']';

  // Search within the signed-in company only. The company is set by the transaction
  // (set_config('app.tenant_id', orgId, true)) and enforced by row-level security.
  // We never take org_id from tool input - it comes from the verified token.
  const result = await client.query<{
    title: string;
    file: string;
    line_start: number;
    content: string;
    distance: number;
  }>(
    `SELECT
       d.title,
       d.file,
       p.line_start,
       p.content,
       p.embedding <=> $1::vector AS distance
     FROM policy_passages p
     JOIN policy_documents d
       ON d.org_id = p.org_id
       AND d.document_id = p.document_id
     WHERE p.org_id = current_setting('app.tenant_id', true)
       AND p.embedding_model = $2
     ORDER BY p.embedding <=> $1::vector
     LIMIT 3`,
    [vectorStr, EMBEDDING_MODEL],
  );

  // If no passages, or top passage is below threshold, abstain
  if (result.rows.length === 0) {
    return {
      abstained: true,
      message: 'No policy passages found for this company.',
    };
  }

  const topSimilarity = distanceToSimilarity(result.rows[0].distance);
  if (topSimilarity < SIMILARITY_THRESHOLD) {
    return {
      abstained: true,
      message:
        'No policy passage is close enough to this question. ' +
        'Say that the policies do not answer it, and suggest asking a manager or the policy owner.',
    };
  }

  // Return passages above threshold with citations
  const passages: PolicyPassage[] = result.rows
    .map((row) => ({
      document: row.title,
      file: row.file,
      line: row.line_start,
      content: row.content,
      similarity: distanceToSimilarity(row.distance),
    }))
    .filter((p) => p.similarity >= SIMILARITY_THRESHOLD);

  return {
    abstained: false,
    passages,
  };
}

/**
 * Find products by meaning (search product descriptions).
 *
 * Returns products above the threshold, scoped to the signed-in company.
 *
 * @param client - Database client with tenant context already set
 * @param ai - Workers AI binding for embeddings
 * @param query - What the user is looking for (e.g. "something for cold storage")
 * @param limit - Maximum number of products to return
 * @returns Products with similarity scores
 */
export async function findProductsByMeaning(
  client: Client,
  ai: Ai | null,
  query: string,
  limit: number = 10,
): Promise<Product[]> {
  // Embed the query
  const [queryEmbedding] = await embed(ai, [query]);
  const vectorStr = '[' + queryEmbedding.join(',') + ']';

  // Search within the signed-in company only
  const result = await client.query<{
    product_id: string;
    name: string;
    category_name: string;
    current_price: string;
    distance: number;
  }>(
    `SELECT
       p.product_id,
       p.name,
       c.name AS category_name,
       p.current_price,
       p.description_embedding <=> $1::vector AS distance
     FROM products p
     JOIN categories c
       ON c.org_id = p.org_id
       AND c.category_id = p.category_id
     WHERE p.org_id = current_setting('app.tenant_id', true)
       AND p.description_embedding IS NOT NULL
       AND p.embedding_model = $2
     ORDER BY p.description_embedding <=> $1::vector
     LIMIT $3`,
    [vectorStr, EMBEDDING_MODEL, limit],
  );

  // Filter by threshold and return
  return result.rows
    .map((row) => ({
      productId: row.product_id,
      name: row.name,
      categoryName: row.category_name,
      currentPrice: parseFloat(row.current_price),
      similarity: distanceToSimilarity(row.distance),
    }))
    .filter((p) => p.similarity >= SIMILARITY_THRESHOLD);
}
