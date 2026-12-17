/**
 * Analyze whether the HNSW vector index is being used.
 *
 * Shows EXPLAIN output for vector searches at different data sizes.
 * pgvector uses sequential scan for small tables and switches to HNSW
 * when it becomes more efficient (typically around 1000+ rows).
 */

import { Pool } from '@neondatabase/serverless';

async function analyzeIndexUsage() {
  const pool = new Pool({
    connectionString: process.env.APP_DATABASE_URL,
  });

  try {
    const client = await pool.connect();

    // Set a tenant context (required by RLS)
    await client.query("SELECT set_config('app.tenant_id', $1, true)", ['org_cedar_ridge']);

    console.log('='.repeat(80));
    console.log('VECTOR INDEX ANALYSIS');
    console.log('='.repeat(80));

    // Count passages
    const countResult = await client.query(`
      SELECT
        COUNT(*) as total,
        COUNT(DISTINCT org_id) as orgs
      FROM policy_passages
    `);
    console.log(`\nTotal passages: ${countResult.rows[0].total}`);
    console.log(`Companies: ${countResult.rows[0].orgs}\n`);

    // Get index size
    const indexResult = await client.query(`
      SELECT
        pg_size_pretty(pg_relation_size('policy_passages_embedding_idx')) as index_size,
        pg_size_pretty(pg_relation_size('policy_passages')) as table_size
    `);
    console.log(`Table size: ${indexResult.rows[0].table_size}`);
    console.log(`HNSW index size: ${indexResult.rows[0].index_size}\n`);

    // Create a sample query vector (all 0.1 for testing)
    const sampleVector = Array(1024).fill(0.1).join(',');

    // Run EXPLAIN (without ANALYZE to avoid actual execution cost)
    console.log('Query plan for vector search:\n');
    const explainResult = await client.query(`
      EXPLAIN (COSTS, BUFFERS)
      SELECT
        d.title,
        p.content,
        p.embedding <=> $1::vector AS distance
      FROM policy_passages p
      JOIN policy_documents d
        ON d.org_id = p.org_id
        AND d.document_id = p.document_id
      WHERE p.org_id = current_setting('app.tenant_id', true)
        AND p.embedding_model = 'bge-m3'
      ORDER BY p.embedding <=> $1::vector
      LIMIT 3
    `, [`[${sampleVector}]`]);

    explainResult.rows.forEach(row => {
      console.log(row['QUERY PLAN']);
    });

    console.log('\n' + '='.repeat(80));
    console.log('INTERPRETATION');
    console.log('='.repeat(80));
    console.log(`
When pgvector uses the HNSW index:
  You'll see: "Index Scan using policy_passages_embedding_idx"

When it uses sequential scan:
  You'll see: "Seq Scan on policy_passages p"

pgvector automatically chooses the fastest method:
- Small tables (< ~1000 rows): Sequential scan is faster
- Large tables (1000+ rows): HNSW index becomes more efficient
- The planner estimates costs and picks the winner

HNSW index benefits:
- Sublinear search time: O(log n) instead of O(n)
- Matters at scale: 10K rows = 10x faster, 100K rows = 100x faster
- Storage cost: ~20-30% overhead on the embeddings
- Build time: Slower inserts (builds the graph structure)

Current recommendation:
${parseInt(countResult.rows[0].total) < 1000
  ? '✓ Sequential scan is optimal at this size (< 1000 rows)'
  : '✓ HNSW index should activate at this size (1000+ rows)'}
`);

    client.release();
  } finally {
    await pool.end();
  }
}

analyzeIndexUsage().catch(console.error);
