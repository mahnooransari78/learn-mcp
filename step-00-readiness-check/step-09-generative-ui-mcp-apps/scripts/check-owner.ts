import { Pool } from '@neondatabase/serverless';

async function main() {
  console.log('Using DATABASE_URL (owner role) to check raw data:\n');
  
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const client = await pool.connect();
  
  try {
    // Query as owner (bypasses RLS)
    const docs = await client.query('SELECT org_id, document_id FROM policy_documents');
    const passages = await client.query('SELECT org_id, document_id, passage_id FROM policy_passages LIMIT 5');
    
    console.log(`Documents: ${docs.rows.length}`);
    docs.rows.forEach(r => console.log(`  ${r.org_id} / ${r.document_id}`));
    
    console.log(`\nPassages: ${passages.rows.length} (showing first 5)`);
    passages.rows.forEach(r => console.log(`  ${r.org_id} / ${r.document_id} / ${r.passage_id}`));
    
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch(console.error);
