import { Pool } from '@neondatabase/serverless';

async function main() {
  console.log('Checking database contents...\n');
  // Host only, never the connection string: the URL prefix carries the role and password.
  console.log('APP_DATABASE_URL host:', process.env.APP_DATABASE_URL ? new URL(process.env.APP_DATABASE_URL).hostname : 'unset');
  
  const pool = new Pool({ connectionString: process.env.APP_DATABASE_URL });
  const client = await pool.connect();
  
  try {
    // Check tables exist
    const tables = await client.query(`
      SELECT table_name 
      FROM information_schema.tables 
      WHERE table_schema = 'public' 
      AND table_name IN ('policy_documents', 'policy_passages')
    `);
    console.log('\nTables found:', tables.rows.map(r => r.table_name));
    
    // Check row counts
    const docCount = await client.query('SELECT COUNT(*) FROM policy_documents');
    const passageCount = await client.query('SELECT COUNT(*) FROM policy_passages');
    
    console.log('\nRow counts:');
    console.log('  policy_documents:', docCount.rows[0].count);
    console.log('  policy_passages:', passageCount.rows[0].count);
    
    // Check if there are any passages
    if (parseInt(passageCount.rows[0].count) > 0) {
      const sample = await client.query('SELECT org_id, document_id, passage_id FROM policy_passages LIMIT 3');
      console.log('\nSample passages:');
      sample.rows.forEach(r => console.log(`  ${r.org_id} / ${r.document_id} / ${r.passage_id}`));
    }
    
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch(console.error);
