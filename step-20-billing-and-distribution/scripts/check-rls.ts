import { Pool } from '@neondatabase/serverless';

async function main() {
  const pool = new Pool({ connectionString: process.env.APP_DATABASE_URL });
  const client = await pool.connect();
  
  try {
    // Check RLS policies
    console.log('Checking RLS policies on policy tables:\n');
    
    const policies = await client.query(`
      SELECT schemaname, tablename, policyname, permissive, roles, cmd, qual
      FROM pg_policies 
      WHERE tablename IN ('policy_documents', 'policy_passages')
      ORDER BY tablename, policyname
    `);
    
    console.log('RLS Policies:');
    if (policies.rows.length === 0) {
      console.log('  No RLS policies found');
    } else {
      policies.rows.forEach(p => {
        console.log(`\n  ${p.tablename}.${p.policyname}`);
        console.log(`    Command: ${p.cmd}`);
        console.log(`    Roles: ${p.roles}`);
        console.log(`    Using: ${p.qual}`);
      });
    }
    
    // Try querying with tenant context set
    console.log('\n\nQuerying WITH tenant context set:');
    await client.query("SELECT set_config('app.tenant_id', 'org_brightline_001', true)");
    
    const withContext = await client.query(`
      SELECT org_id, document_id, COUNT(*) as passage_count
      FROM policy_passages
      GROUP BY org_id, document_id
    `);
    
    console.log(`Found ${withContext.rows.length} document groups:`);
    withContext.rows.forEach(r => {
      console.log(`  ${r.org_id} / ${r.document_id}: ${r.passage_count} passages`);
    });
    
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch(console.error);
