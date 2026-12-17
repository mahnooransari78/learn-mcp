import { Client } from 'pg';
import fs from 'fs';
const env = fs.readFileSync('.dev.vars','utf8');
const get = (k) => { const m = env.match(new RegExp('^'+k+'=(.*)$','m')); return m ? m[1].trim() : ''; };
for (const [name, url] of [['shared', get('DATABASE_URL')], ['enterprise', get('ENTERPRISE_DATABASE_URL')]]) {
  if (!url) { console.log(name+': no url'); continue; }
  const c = new Client({ connectionString: url });
  await c.connect();
  await c.query('GRANT SELECT, INSERT, UPDATE ON TABLE public.company_settings TO app_connector');
  await c.end();
  console.log(name+': granted');
}
