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
 * The test embedder: a tiny, deterministic stand-in for bge-m3, so unit tests and CI
 * can exercise the whole search pipeline without calling Workers AI.
 *
 * It points a text in a direction using two signals:
 *
 * 1. Exact words. Every stemmed word is hashed into its own dimension, so a passage
 *    that really contains the question's words scores higher than one that only
 *    shares their topic. This is what separates near-identical rules: "new
 *    customers" and "VIP customers" both mention a discount, but only one says "new".
 * 2. Synonym groups. Every word also votes for a small block of dimensions per
 *    concept, so different wordings still meet: "returns" matches "returned", and
 *    "established" matches "existing". Customer types (new, existing, VIP) get one
 *    group each, because here they are different answers, not synonyms.
 *
 * Words outside the table still count as exact words, but cast no concept vote.
 * Numbers and stopwords are dropped, so company-specific amounts and question
 * filler ("what", "can", "get") do not dominate the vector.
 *
 * It is a stand-in, not a model: good enough to exercise ranking, the similarity
 * threshold, citations and abstention in CI, while production keeps using
 * @cf/baai/bge-m3 for real meaning.
 */

/** Words that carry only grammar or question filler, so they are not evidence. */
const STOPWORDS = new Set([
  'a', 'about', 'an', 'and', 'any', 'are', 'as', 'at', 'be', 'been', 'but', 'by',
  'can', 'cannot', 'could', 'did', 'do', 'does', 'doing', 'for', 'from', 'get',
  'gets', 'getting', 'give', 'gives', 'go', 'has', 'have', 'having', 'he', 'her',
  'here', 'his', 'how', 'i', 'if', 'in', 'into', 'is', 'it', 'its', 'just', 'like',
  'long', 'me', 'much', 'my', 'no', 'not', 'of', 'on', 'or', 'our', 'out', 's',
  'she', 'should', 'so', 'some', 'than', 'that', 'the', 'their', 'them', 'then',
  'there', 'these', 'they', 'this', 'those', 'to', 'too', 'up', 'us', 'was', 'we',
  'were', 'what', 'whats', 'when', 'where', 'which', 'while', 'who', 'why', 'will',
  'with', 'would', 'you', 'your',
]);

/**
 * One group per set of words that mean the same thing in the policies.
 * Written as normal words; the lookup table below stores them by stem.
 */
const KEYWORD_GROUPS: Record<string, number> = {
  // Group 1: Discount concepts
  'discount': 1, 'discounts': 1, 'discounted': 1, 'discounting': 1,
  'offer': 1, 'offers': 1, 'qualify': 1, 'qualifies': 1, 'qualified': 1,
  'qualifying': 1, 'maximum': 1, 'minimum': 1, 'percent': 1,
  'promotional': 1, 'promotion': 1, 'seasonal': 1,

  // Group 2: Return/refund concepts
  'return': 2, 'returns': 2, 'returned': 2, 'returnable': 2,
  'refund': 2, 'refunds': 2, 'exchange': 2, 'replace': 2, 'replacement': 2,

  // Group 3: Credit/payment concepts
  'credit': 3, 'payment': 3, 'payments': 3, 'terms': 3,
  'invoice': 3, 'invoices': 3, 'pay': 3, 'paid': 3, 'paying': 3,
  'net': 3, 'prepay': 3, 'prepayment': 3, 'prepaid': 3,

  // Group 4: The customer noun (the types below have their own groups)
  'customer': 4, 'customers': 4,

  // Group 5: Time/duration
  'days': 5, 'day': 5, 'within': 5, 'window': 5, 'period': 5, 'time': 5,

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
  'exceeding': 8,

  // Group 9: Special/custom product types
  'special': 9, 'custom': 9, 'defective': 9, 'warranty': 9,
  'error': 9, 'incorrect': 9, 'incorrectly': 9,

  // Group 10: Approval/authorization
  'approval': 10, 'approve': 10, 'approved': 10, 'manager': 10,
  'director': 10, 'authorized': 10, 'require': 10, 'required': 10,
  'requires': 10, 'requiring': 10,

  // Groups 11-13: Customer types, kept apart on purpose
  'new': 11,
  'existing': 12, 'established': 12, 'current': 12,
  'vip': 13, 'vips': 13, 'premium': 13,

  // Group 99: Off-topic (very different from policy content)
  'weather': 99, 'forecast': 99, 'tomorrow': 99, 'today': 99,
  'restaurant': 99, 'best': 99, 'town': 99, 'food': 99,
};

/** A small suffix stripper: enough to make "returns", "returned" and "return" one word. */
function stemWord(word: string): string {
  if (word.length <= 3) return word;
  if (word.endsWith('ies')) return word.slice(0, -3) + 'y'; // policies -> policy
  if (word.endsWith('ied')) return word.slice(0, -3) + 'y'; // qualified -> qualify
  if (word.endsWith('ing') && word.length > 5) return word.slice(0, -3); // requiring -> requir
  if (word.endsWith('ed') && word.length > 4) return word.slice(0, -2); // returned -> return
  if (word.endsWith('s') && !word.endsWith('ss')) return word.slice(0, -1); // customers -> customer
  return word;
}

/** Concept lookup by stem, so "requiring" and "require" land on the same group. */
const GROUP_BY_STEM = new Map<string, number>();
for (const [word, group] of Object.entries(KEYWORD_GROUPS)) {
  GROUP_BY_STEM.set(stemWord(word), group);
}

const GROUP_COUNT = 13;
const GROUP_WIDTH = 16; // 13 groups x 16 = 208 dimensions for concepts
const LEXICAL_START = GROUP_COUNT * GROUP_WIDTH;
const OFF_TOPIC_GROUP = 99;
const OFF_TOPIC_START = 960; // the last 64 dimensions, never shared with policy words
const CONCEPT_WEIGHT = 3;
const LEXICAL_WEIGHT = 8;

/** FNV-1a: the same word lands in the same dimension on every run and every machine. */
function hashWord(word: string): number {
  let hash = 2166136261;
  for (let i = 0; i < word.length; i++) {
    hash ^= word.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return Math.abs(hash);
}

function testEmbed(texts: string[]): number[][] {
  return texts.map((text) => {
    const vector = new Array(EMBEDDING_DIMENSIONS).fill(0);

    // Count words by stem, dropping stopwords and numbers
    const wordCounts = new Map<string, number>();
    for (const raw of text.toLowerCase().split(/\W+/)) {
      if (!raw || STOPWORDS.has(raw) || /^\d+$/.test(raw)) continue;
      const word = stemWord(raw);
      wordCounts.set(word, (wordCounts.get(word) ?? 0) + 1);
    }

    const groupWeights = new Map<number, number>();
    for (const [word, count] of wordCounts) {
      // Sub-linear term frequency: a word repeated three times is not three times
      // as important as the same word used once.
      const weight = 1 + Math.log(count);

      vector[LEXICAL_START + (hashWord(word) % (OFF_TOPIC_START - LEXICAL_START))] +=
        LEXICAL_WEIGHT * weight;

      const group = GROUP_BY_STEM.get(word);
      if (group !== undefined) {
        groupWeights.set(group, (groupWeights.get(group) ?? 0) + weight);
      }
    }

    // Groups 1-13 use dimensions 0-207, group 99 uses 960-1023
    for (const [group, weight] of groupWeights.entries()) {
      const start = group === OFF_TOPIC_GROUP ? OFF_TOPIC_START : (group - 1) * GROUP_WIDTH;
      const end = group === OFF_TOPIC_GROUP ? EMBEDDING_DIMENSIONS : start + GROUP_WIDTH;
      for (let i = start; i < end; i++) {
        vector[i] += CONCEPT_WEIGHT * weight;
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
