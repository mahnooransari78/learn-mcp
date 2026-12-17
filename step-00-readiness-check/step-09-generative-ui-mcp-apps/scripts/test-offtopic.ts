import { Pool } from '@neondatabase/serverless';
import { embed, distanceToSimilarity } from '../src/embeddings.js';

async function main() {
  const pool = new Pool({ connectionString: process.env.APP_DATABASE_URL });
  const client = await pool.connect();
  
  try {
    await client.query('BEGIN');
    await client.query("SELECT set_config('app.tenant_id', 'org_brightline_001', true)");
    
    // Test off-topic question
    const query = 'What is the weather like today?';
    console.log(`Off-topic query: "${query}"\n`);
    
    const [queryEmb] = await embed(null, [query]);
    const vectorStr = '[' + queryEmb.join(',') + ']';
    
    const result = await client.query(`
      SELECT
        d.file,
        p.line_start,
        LEFT(p.content, 50) as content,
        p.embedding <=> $1::vector AS distance
      FROM policy_passages p
      JOIN policy_documents d ON d.org_id = p.org_id AND d.document_id = p.document_id  
      WHERE p.org_id = current_setting('app.tenant_id', true)
      ORDER BY p.embedding <=> $1::vector
      LIMIT 3
    `, [vectorStr]);
    
    console.log('Top 3 results:');
    result.rows.forEach(r => {
      const sim = distanceToSimilarity(r.distance);
      console.log(`${(sim * 100).toFixed(1)}% (dist: ${r.distance.toFixed(4)}) - ${r.file} line ${r.line_start}`);
      console.log(`  ${r.content}...`);
    });
    
    await client.query('COMMIT');
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch(console.error);
