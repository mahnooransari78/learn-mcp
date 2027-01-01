import { Pool } from '@neondatabase/serverless';

async function main() {
  console.log('Checking embeddings without casting...\n');
  
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const client = await pool.connect();
  
  try {
    // Simple check
    const result = await client.query(`
      SELECT 
        org_id, 
        document_id, 
        passage_id,
        embedding IS NOT NULL as has_embedding,
        LEFT(content, 60) as content_preview
      FROM policy_passages
      LIMIT 5
    `);
    
    console.log('Sample passages:');
    result.rows.forEach(r => {
      console.log(`\n${r.org_id} / ${r.document_id}`);
      console.log(`  Passage: ${r.passage_id}`);
      console.log(`  Has embedding: ${r.has_embedding}`);
      console.log(`  Content: ${r.content_preview}...`);
    });
    
    // Count by org
    const counts = await client.query(`
      SELECT org_id, COUNT(*) as count
      FROM policy_passages
      WHERE embedding IS NOT NULL
      GROUP BY org_id
    `);
    
    console.log('\n\nPassages with embeddings by org:');
    counts.rows.forEach(r => {
      console.log(`  ${r.org_id}: ${r.count}`);
    });
    
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch(console.error);
