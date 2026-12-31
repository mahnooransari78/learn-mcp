import { Client } from 'pg';
import fs from 'fs';
const env = fs.readFileSync('.dev.vars', 'utf8');
const get = (k) => {
  const m = env.match(new RegExp('^' + k + '=(.*)$', 'm'));
  return m ? m[1].trim() : '';
};

const url = get('DATABASE_URL');
if (!url) {
  console.log('company: no owner database url');
  process.exit(1);
}

const client = new Client({ connectionString: url });
await client.connect();
try {
  await client.query('GRANT SELECT, INSERT, UPDATE ON TABLE public.company_settings TO app_connector');
  console.log('company_settings: granted to app_connector');
} finally {
  await client.end();
}
