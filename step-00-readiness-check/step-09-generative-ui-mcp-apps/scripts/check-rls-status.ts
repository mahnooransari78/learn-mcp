import { Pool } from '@neondatabase/serverless';

async function main() {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const client = await pool.connect();
  
  try {
    // Check if RLS is enabled
    const rlsStatus = await client.query(`
      SELECT 
        schemaname,
        tablename,
        rowsecurity
      FROM pg_tables
      WHERE tablename IN ('policy_documents', 'policy_passages')
    `);
    
    console.log('RLS status:');
    rlsStatus.rows.forEach(r => {
      console.log(`  ${r.tablename}: ${r.rowsecurity ? 'ENABLED' : 'DISABLED'}`);
    });
    
    // Check what current_setting returns as app_connector
    const pool2 = new Pool({ connectionString: process.env.APP_DATABASE_URL });
    const client2 = await pool2.connect();
    
    try {
      await client2.query("SELECT set_config('app.tenant_id', 'org_brightline_001', true)");
      const setting = await client2.query("SELECT current_setting('app.tenant_id', true) as tenant");
      console.log(`\nAs app_connector, current_setting returns: "${setting.rows[0].tenant}"`);
      
      // Check what role we're using
      const role = await client2.query("SELECT current_user");
      console.log(`Current role: ${role.rows[0].current_user}`);
      
      // Try a simple query
      const count = await client2.query(`
        SELECT COUNT(*) 
        FROM policy_passages 
        WHERE org_id = 'org_brightline_001'
      `);
      console.log(`Direct query for org_brightline_001: ${count.rows[0].count} rows`);
      
    } finally {
      client2.release();
      await pool2.end();
    }
    
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch(console.error);
