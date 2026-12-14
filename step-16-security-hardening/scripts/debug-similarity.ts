import { Pool } from '@neondatabase/serverless';
import { embed, distanceToSimilarity } from '../src/embeddings.js';

async function main() {
  const pool = new Pool({ connectionString: process.env.APP_DATABASE_URL });
  const client = await pool.connect();
  
  try {
    await client.query('BEGIN');
    await client.query("SELECT set_config('app.tenant_id', 'org_brightline_001', true)");
    
    const passagesCheck = await client.query(`
      SELECT COUNT(*) 
      FROM policy_passages 
      WHERE org_id = current_setting('app.tenant_id', true)
    `);
    console.log(`Passages visible with tenant context: ${passagesCheck.rows[0].count}\n`);
    
    const query = 'What discount can a new customer get?';
    console.log(`Query: "${query}"\n`);
    
    const [queryEmb] = await embed(null, [query]);
    const vectorStr = '[' + queryEmb.join(',') + ']';
    
    const searchResult = await client.query(`
      SELECT
        d.title,
        d.file,
        p.line_start,
        LEFT(p.content, 60) as content,
        p.embedding <=> $1::vector AS distance
      FROM policy_passages p
      JOIN policy_documents d ON d.org_id = p.org_id AND d.document_id = p.document_id
      WHERE p.org_id = current_setting('app.tenant_id', true)
      ORDER BY p.embedding <=> $1::vector
      LIMIT 5
    `, [vectorStr]);
    
    console.log(`Results found: ${searchResult.rows.length}\n`);
    
    searchResult.rows.forEach(r => {
      const sim = distanceToSimilarity(r.distance);
      console.log(`${(sim * 100).toFixed(1)}% - ${r.file} line ${r.line_start}`);
      console.log(`  ${r.content}...`);
    });
    
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('Error:', error instanceof Error ? error.message : String(error));
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch(console.error);
