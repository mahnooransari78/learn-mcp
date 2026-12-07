/**
 * Embedding service: generates vectors from text using bge-m3 on Workers AI.
 *
 * Book lesson 19.13 (passages and embeddings) and field guide F4 (bge-m3 specs).
 * The model produces 1,024-dimensional vectors. Each embedding is verified to have
 * exactly 1,024 numbers before being stored, so a model mismatch or API change
 * fails loudly instead of storing corrupt vectors.
 *
 * Two modes:
 * - Production: calls Workers AI with @cf/baai/bge-m3
 * - Test: deterministic fake embedder for unit tests and CI (no network)
 */

export const EMBEDDING_MODEL = '@cf/baai/bge-m3';
export const EMBEDDING_DIMENSIONS = 1024;

/**
 * Test embedder: deterministic, no network, for unit tests and CI.
 * Groups semantically related keywords to produce reasonable similarities.
 * Good enough to verify wiring (tenant isolation, citations, threshold) in CI.
 */
function testEmbed(texts: string[]): number[][] {
  // Semantic keyword groups - questions and passages with shared keywords get similar vectors
  const keywordGroups: Record<string, number> = {
    // Group 1: Discount concepts
    'discount': 1, 'discounts': 1, 'discounted': 1, 'discounting': 1,
    'offer': 1, 'give': 1, 'qualify': 1, 'qualifies': 1, 'qualified': 1,
    'maximum': 1, 'minimum': 1, 'percent': 1, 'get': 1, 'can': 1,

    // Group 2: Return/refund concepts
    'return': 2, 'returns': 2, 'returned': 2, 'returnable': 2,
    'refund': 2, 'refunds': 2, 'exchange': 2, 'replace': 2, 'replacement': 2,

    // Group 3: Credit/payment concepts
    'credit': 3, 'payment': 3, 'payments': 3, 'terms': 3,
    'invoice': 3, 'invoices': 3, 'pay': 3, 'paid': 3, 'paying': 3,
    'net': 3, 'prepay': 3, 'prepayment': 3,

    // Group 4: Customer types
    'new': 4, 'existing': 4, 'established': 4, 'vip': 4,
    'customer': 4, 'customers': 4,

    // Group 5: Time/duration
    'days': 5, 'day': 5, 'within': 5, 'window': 5, 'period': 5,
    'long': 5, 'how': 5, 'much': 5, 'when': 5, 'time': 5,

    // Group 6: Product/order states
    'opened': 6, 'unopened': 6, 'open': 6, 'packaging': 6, 'original': 6,
    'product': 6, 'products': 6, 'item': 6, 'items': 6,
    'order': 6, 'orders': 6, 'delivery': 6,

    // Group 7: Fees and charges
    'fee': 7, 'fees': 7, 'restocking': 7, 'charge': 7, 'charges': 7,
    'early': 7, 'late': 7, 'finance': 7,

    // Group 8: Volume/amount concepts
    'volume': 8, 'amount': 8, 'over': 8, 'under': 8,
    'threshold': 8, 'limit': 8, 'limits': 8, 'annual': 8, 'spend': 8,

    // Group 9: Special/custom product types
    'special': 9, 'custom': 9, 'defective': 9, 'warranty': 9,
    'error': 9, 'incorrect': 9,

    // Group 10: Approval/authorization
    'approval': 10, 'approve': 10, 'approved': 10, 'manager': 10,
    'director': 10, 'authorized': 10, 'require': 10, 'required': 10,
    'requires': 10, 'requiring': 10,

    // Group 99: Off-topic (very different from policy content)
    'weather': 99, 'forecast': 99, 'tomorrow': 99, 'today': 99,
    'restaurant': 99, 'best': 99, 'town': 99, 'food': 99,
  };

  return texts.map((text) => {
    const vector = new Array(EMBEDDING_DIMENSIONS).fill(0);
    const words = text.toLowerCase().split(/\W+/).filter(Boolean);

    // Count keyword occurrences
    const groupWeights = new Map<number, number>();
    for (const word of words) {
      const group = keywordGroups[word];
      if (group !== undefined) {
        groupWeights.set(group, (groupWeights.get(group) || 0) + 1);
      }
    }

    // Build vector from group weights
    // Groups 1-10 use dimensions 0-999, Group 99 uses dimensions 1000-1023
    for (const [group, weight] of groupWeights.entries()) {
      if (group === 99) {
        // Off-topic: use last 24 dimensions only (no overlap with policy groups)
        for (let i = 0; i < 24; i++) {
          vector[1000 + i] += weight * 10; // Higher weight for strong signal
        }
      } else {
        // Policy groups: spread across first 1000 dimensions
        for (let i = 0; i < 100; i++) {
          const idx = (group * 100 + i) % 1000;
          vector[idx] += weight;
        }
      }
    }

    // Add a small base signal for all text (prevents zero vectors)
    for (let i = 0; i < EMBEDDING_DIMENSIONS; i += 10) {
      vector[i] += 0.01;
    }

    // Normalize to unit length (like real embeddings)
    const magnitude = Math.sqrt(vector.reduce((sum, v) => sum + v * v, 0));
    return magnitude > 0 ? vector.map((v) => v / magnitude) : vector;
  });
}

/**
 * Generate embeddings from text using Workers AI or the test embedder.
 *
 * @param ai - Workers AI binding (env.AI), or null for test mode
 * @param texts - Array of texts to embed
 * @returns Array of 1,024-dimensional vectors
 * @throws If any vector doesn't have exactly 1,024 dimensions
 */
export async function embed(ai: Ai | null, texts: string[]): Promise<number[][]> {
  if (texts.length === 0) return [];

  // Use test embedder in test mode (no network, deterministic)
  const mode = typeof process !== 'undefined' ? process.env.EMBEDDINGS_MODE : undefined;
  if (mode === 'test' || ai === null) {
    return testEmbed(texts);
  }

  // Production: call Workers AI with bge-m3
  const result = await ai.run(EMBEDDING_MODEL, { text: texts });

  // The result shape varies by model, but embeddings models return arrays of vectors
  const embeddings = (result as { data?: number[][] }).data ?? [];

  // Verify every vector has exactly 1,024 dimensions
  for (let i = 0; i < embeddings.length; i++) {
    const vector = embeddings[i];
    if (!Array.isArray(vector) || vector.length !== EMBEDDING_DIMENSIONS) {
      throw new Error(
        `Embedding ${i} has ${vector?.length ?? 0} dimensions, expected ${EMBEDDING_DIMENSIONS}. ` +
        `Model: ${EMBEDDING_MODEL}. This usually means the model changed or the API returned an error.`
      );
    }
  }

  return embeddings;
}

/**
 * Format a vector for PostgreSQL: '[0.1,0.2,...]'
 */
export function formatVector(vector: number[]): string {
  return '[' + vector.join(',') + ']';
}

/**
 * Cosine similarity from cosine distance.
 * pgvector's <=> operator returns distance (0 = identical, 2 = opposite).
 * Similarity = 1 - distance, so 0 distance = 1.0 similarity.
 */
export function distanceToSimilarity(distance: number): number {
  return 1 - distance;
}
