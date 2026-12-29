import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Client } from 'pg';
import type { McpServer } from '@modelcontextprotocol/server';
import { SalesStore } from '../../src/sales/store.js';
import { isSafeId, parseRole, resolveIdentity, tenantEnvelope, tenantKey, tenantObjectName } from '../../src/tenant.js';
import type { Directory } from '../../src/tenant.js';
import { forTenant } from '../../src/db/tenant.js';
import { readCompanyPlaybook, writeCompanyPlaybook } from '../../src/company-playbook-store.js';
import { createConfirmationService } from '../../src/confirmation.js';
import { registerUpdateCompanyPlaybook } from '../../src/tools/company-playbook.js';

const databaseUrl = process.env.APP_DATABASE_URL;
if (!databaseUrl) throw new Error('APP_DATABASE_URL must point at the app_connector role (step-07 shared branch).');
const enterpriseDatabaseUrl = process.env.ENTERPRISE_APP_DATABASE_URL ?? databaseUrl;

const ORG_A = '00000000000000000000000000000001';
const ORG_B = '00000000000000000000000000000002';

// ---------- RLS: query with its WHERE clause removed (must still block) ----------
test('RLS blocks cross-tenant rows even when WHERE clause is removed (shared DB)', async () => {
  const db = new Client({ connectionString: databaseUrl });
  await db.connect();
  try {
    // As company A, select WITHOUT any WHERE org_id filter — RLS must still only return A rows.
    await db.query('BEGIN');
    await db.query("SELECT set_config('app.tenant_id', $1, true)", [ORG_A]);
    const orders = await db.query('SELECT org_id, order_id::text FROM public.orders');
    const items = await db.query('SELECT org_id, order_id::text, line_number FROM public.order_items');
    const customers = await db.query('SELECT org_id, customer_id::text, email FROM public.customers');
    const products = await db.query('SELECT org_id, product_id::text FROM public.products');
    const categories = await db.query('SELECT org_id, category_id::text FROM public.categories');
    const settings = await db.query('SELECT org_id FROM public.company_settings');
    await db.query('COMMIT');

    for (const row of orders.rows as any[]) assert.equal(row.org_id, ORG_A, 'orders leaked across tenants without WHERE');
    for (const row of items.rows as any[]) assert.equal(row.org_id, ORG_A, 'order_items leaked across tenants without WHERE');
    for (const row of customers.rows as any[]) assert.equal(row.org_id, ORG_A, 'customers leaked across tenants without WHERE');
    for (const row of products.rows as any[]) assert.equal(row.org_id, ORG_A, 'products leaked across tenants without WHERE');
    for (const row of categories.rows as any[]) assert.equal(row.org_id, ORG_A, 'categories leaked across tenants without WHERE');
    for (const row of settings.rows as any[]) assert.equal(row.org_id, ORG_A, 'company_settings leaked across tenants without WHERE');
    assert.ok(orders.rows.length > 0, 'sanity: A has orders');
  } finally {
    await db.end();
  }
});

test('RLS blocks cross-tenant rows even when WHERE clause is removed (dedicated DB)', async () => {
  const db = new Client({ connectionString: enterpriseDatabaseUrl });
  await db.connect();
  const org = randomUUID().replace(/-/g, '').slice(0, 32);
  const other = randomUUID().replace(/-/g, '').slice(0, 32);
  try {
    // seed two orgs in the dedicated DB
    for (const id of [org, other]) {
      await db.query('BEGIN');
      await db.query("SELECT set_config('app.tenant_id', $1, true)", [id]);
      await db.query(`INSERT INTO public.categories (org_id,name) VALUES ($1,$2)`, [id, `cat-${id.slice(0,6)}`]);
      await db.query(`INSERT INTO public.customers (org_id,name,email,city) VALUES ($1,$2,$3,'X')`, [id, `C-${id.slice(0,4)}`, `${id.slice(0,6)}@ex.com`]);
      await db.query('COMMIT');
    }
    // query as org without WHERE - must not see other
    await db.query('BEGIN');
    await db.query("SELECT set_config('app.tenant_id', $1, true)", [org]);
    const cats = await db.query('SELECT org_id FROM public.categories');
    const cust = await db.query('SELECT org_id FROM public.customers');
    await db.query('COMMIT');
    for (const row of cats.rows as any[]) assert.equal(row.org_id, org);
    for (const row of cust.rows as any[]) assert.equal(row.org_id, org);
    assert.equal((cats.rows as any[]).some((r) => r.org_id === other), false);
  } finally {
    // cleanup
    for (const id of [org, other]) {
      await db.query('BEGIN');
      await db.query("SELECT set_config('app.tenant_id', $1, true)", [id]);
      await db.query('DELETE FROM public.customers WHERE org_id=$1', [id]);
      await db.query('DELETE FROM public.categories WHERE org_id=$1', [id]);
      await db.query('COMMIT');
    }
    await db.end();
  }
});

test('the company playbook is tenant-scoped and changes its version on update', async () => {
  const ctxA = { connectionString: databaseUrl, orgId: ORG_A };
  const ctxB = { connectionString: databaseUrl, orgId: ORG_B };

  // Start clean, so the first write is an INSERT and its version is predictable.
  for (const ctx of [ctxA, ctxB]) {
    await forTenant(ctx, async (client) => {
      await client.query('DELETE FROM public.company_playbook WHERE org_id = $1', [ctx.orgId]);
    });
  }

  const firstA = await writeCompanyPlaybook(ctxA, 'A target: $95,000');
  const firstB = await writeCompanyPlaybook(ctxB, 'B target: $120,000');
  assert.equal(firstA.version, 2, 'the first save moves the skill past the placeholder');
  assert.equal(firstB.version, 2);

  const readA = await readCompanyPlaybook(ctxA);
  const readB = await readCompanyPlaybook(ctxB);
  assert.equal(readA.content, 'A target: $95,000');
  assert.equal(readB.content, 'B target: $120,000');
  assert.notEqual(readA.content, readB.content);

  // The version changes on every save, which changes the skill digest (test/skills.test.ts).
  const updatedA = await writeCompanyPlaybook(ctxA, 'A target: $100,000');
  assert.equal(updatedA.version, firstA.version + 1);

  for (const ctx of [ctxA, ctxB]) {
    await forTenant(ctx, async (client) => {
      await client.query('DELETE FROM public.company_playbook WHERE org_id = $1', [ctx.orgId]);
    });
  }
});

test('a member cannot update the company playbook', async () => {
  type Handler = (input: { content: string }, ctx?: unknown) => Promise<{
    isError?: boolean;
    content: { text: string }[];
  }>;
  let captured: Handler | undefined;
  const fakeServer = {
    registerTool(_name: string, _definition: unknown, handler: Handler) {
      captured = handler;
    },
  } as unknown as McpServer;

  const member = { userId: 'user_member', orgId: ORG_A, role: 'member', tier: 'shared' } as const;
  registerUpdateCompanyPlaybook(
    fakeServer,
    createConfirmationService('tenancy-test-confirmation-secret-0123456789', member),
    member,
    { connectionString: databaseUrl, orgId: ORG_A },
  );

  const handler = captured;
  assert.ok(handler, 'update_company_playbook was not registered');
  // The role is checked before confirmation, so a member is refused without being asked.
  const result = await handler({ content: 'Sales target: $1' });
  assert.equal(result.isError, true);
  assert.match(result.content[0]?.text ?? '', /403/);
});

test('no-tenant context sees nothing (fail closed)', async () => {
  const db = new Client({ connectionString: databaseUrl });
  await db.connect();
  try {
    await db.query('BEGIN');
    await db.query("SELECT set_config('app.tenant_id', '', true)");
    const res = await db.query('SELECT count(*)::int AS n FROM public.orders');
    await db.query('ROLLBACK');
    assert.equal((res.rows[0] as any).n, 0);
  } finally { await db.end(); }
});

// ---------- switching to a company the user doesn't belong to ----------
test('switching to a company the user does not belong to is denied (identity layer)', async () => {
  const dir: Directory = {
    async roleOf(orgId, userId) {
      if (orgId === ORG_A && userId === 'user_alice') return 'admin';
      if (orgId === ORG_B && userId === 'user_bob') return 'member';
      return null; // not a member
    },
    async listMembers() { return []; },
    async tierOf(orgId) { return orgId === ORG_A ? 'shared' : 'shared'; },
  };

  // Alice belongs to A but tries to present token for B -> denied
  const denied = await resolveIdentity({ sub: 'user_alice', org_id: ORG_B }, dir);
  assert.equal(denied.ok, false);
  if (!denied.ok) {
    assert.equal(denied.status, 403);
    assert.match(denied.message, /not a member|Remove the connector/i);
  }

  // Bob belongs to B but tries A -> denied
  const denied2 = await resolveIdentity({ sub: 'user_bob', org_id: ORG_A }, dir);
  assert.equal(denied2.ok, false);

  // Valid membership works
  const ok = await resolveIdentity({ sub: 'user_alice', org_id: ORG_A }, dir);
  assert.equal(ok.ok, true);
  if (ok.ok) assert.equal(ok.identity.role, 'admin');
});

test('missing/invalid token claims are rejected (no silent fallback)', async () => {
  const dir: Directory = { async roleOf() { return 'admin'; }, async listMembers() { return []; } };
  const noUser = await resolveIdentity({ org_id: ORG_A }, dir);
  assert.equal(noUser.ok, false);
  if (!noUser.ok) assert.equal(noUser.status, 401);
  const noOrg = await resolveIdentity({ sub: 'user_alice' }, dir);
  assert.equal(noOrg.ok, false);
  if (!noOrg.ok) assert.equal(noOrg.status, 403);
});

// ---------- access after removal / demotion ----------
test('access after removal: removed member is denied on next request (fresh DB check)', async () => {
  let member = true;
  const dir: Directory = {
    async roleOf(orgId, userId) { return (orgId === ORG_A && userId === 'user_bob' && member) ? 'member' : null; },
    async listMembers() { return []; },
    async tierOf() { return 'shared'; },
  };
  const before = await resolveIdentity({ sub: 'user_bob', org_id: ORG_A }, dir);
  assert.equal(before.ok, true);

  // remove member (simulates DELETE from member table)
  member = false;
  const after = await resolveIdentity({ sub: 'user_bob', org_id: ORG_A }, dir);
  assert.equal(after.ok, false);
  if (!after.ok) assert.equal(after.status, 403);
});

test('access after demotion: admin demoted to member loses admin on next request', async () => {
  let role: 'admin' | 'member' = 'admin';
  const dir: Directory = {
    async roleOf(orgId, userId) { return (orgId === ORG_A && userId === 'user_alice') ? role : null; },
    async listMembers() { return []; },
    async tierOf() { return 'shared'; },
  };
  const before = await resolveIdentity({ sub: 'user_alice', org_id: ORG_A }, dir);
  assert.equal(before.ok, true);
  if (before.ok) assert.equal(before.identity.role, 'admin');

  // demote
  role = 'member';
  const afterRes = await resolveIdentity({ sub: 'user_alice', org_id: ORG_A }, dir);
  assert.equal(afterRes.ok, true);
  if (afterRes.ok) {
    assert.equal(afterRes.identity.role, 'member'); // re-checked fresh, not cached admin
    assert.notEqual(afterRes.identity.role, 'admin');
  }
});

test('role parsing fails closed for unknown roles', () => {
  assert.equal(parseRole('owner'), 'admin');
  assert.equal(parseRole('admin'), 'admin');
  assert.equal(parseRole('member'), 'member');
  assert.equal(parseRole('OWNER,member'), 'admin');
  assert.equal(parseRole(''), null);
  assert.equal(parseRole('superuser'), null);
});

// ---------- KV keys / resource naming / no arg-based tenant switching ----------
test('KV keys and tenant object names are company-scoped (no cross-tenant key)', () => {
  const a = { orgId: ORG_A, userId: 'user_alice' };
  const b = { orgId: ORG_B, userId: 'user_alice' }; // same user, different company
  const ka = tenantKey(a, 'settings');
  const kb = tenantKey(b, 'settings');
  assert.equal(ka, `org:${ORG_A}:settings`);
  assert.equal(kb, `org:${ORG_B}:settings`);
  assert.notEqual(ka, kb);

  // simulated KV store: A write does not overwrite B
  const kv = new Map<string, string>();
  kv.set(ka, JSON.stringify({ currency: 'PKR' }));
  kv.set(kb, JSON.stringify({ currency: 'USD' }));
  assert.equal(kv.get(ka), JSON.stringify({ currency: 'PKR' }));
  assert.equal(kv.get(kb), JSON.stringify({ currency: 'USD' }));

  // note/resource key style (org-scoped)
  const noteA = tenantKey(a, 'notes', 'note-123');
  const noteB = tenantKey(b, 'notes', 'note-123');
  assert.notEqual(noteA, noteB);
  assert.ok(noteA.startsWith(`org:${ORG_A}:`));
  assert.ok(!noteA.includes(ORG_B));

  // durable object / session names scoped
  assert.notEqual(tenantObjectName(a), tenantObjectName(b));
  assert.equal(tenantObjectName(a), `org:${ORG_A}:user:user_alice`);

  // injection attempts rejected (key parts / ids). tenantKey validates parts; tenantEnvelope validates ids.
  assert.throws(() => tenantKey({ orgId: ORG_A }, '../orgB:settings'));
  assert.throws(() => tenantKey({ orgId: ORG_A }, 'settings/../../x'));
  assert.equal(isSafeId('bad:id'), false);
  assert.throws(() => tenantEnvelope({ orgId: 'bad:id', userId: 'user_alice' }, 'req-12345678'));
  assert.throws(() => tenantEnvelope({ orgId: ORG_A, userId: 'user_alice' }, 'bad req id'));
});

test('tenant envelope binds org+user+request and rejects unsafe ids', () => {
  const env = tenantEnvelope({ orgId: ORG_A, userId: 'user_alice' }, 'req-12345678');
  assert.deepEqual(env, { orgId: ORG_A, userId: 'user_alice', requestId: 'req-12345678' });
  assert.throws(() => tenantEnvelope({ orgId: 'bad:id', userId: 'user_alice' }, 'req-12345678'));
});

test('no tool accepts a tenant/company/user identifier (static contract check)', () => {
  // Guards the invariant: tool INPUT schemas must not expose org_id/user_id/tenant/company_id.
  // (Output may echo the resolved tenant for transparency; input must never accept it.)
  const toolsDir = path.resolve(process.cwd(), 'src/tools');
  const files = fs.readdirSync(toolsDir).filter((f) => f.endsWith('.ts'));
  const forbidden = ['org_id', 'company_id', 'tenant_id', 'user_id', 'organization_id'];
  const offenders: string[] = [];
  for (const file of files) {
    const src = fs.readFileSync(path.join(toolsDir, file), 'utf8');
    // Only inspect the inputSchema block (between `inputSchema` and `outputSchema`/`annotations`/handler).
    const inputMatch = src.match(/inputSchema\s*:\s*z\.object\(\{([\s\S]*?)\}\)\s*,/m);
    const inputBlock = inputMatch ? inputMatch[1] : '';
    for (const name of forbidden) {
      const pattern = new RegExp(`\\b${name}\\s*:`, 'm');
      if (pattern.test(inputBlock)) offenders.push(`${file}:${name}`);
    }
  }
  assert.deepEqual(offenders, [], `Tool input schemas must not accept tenant identifiers: ${offenders.join(', ')}`);
});

test('MCP resources are static: widget bundles and the shared skill (no prompts)', () => {
  // Step 09 serves MCP Apps HTML from src/ui/widgets.ts. Those resources are build
  // output: the same bytes for every company, so they cannot leak a tenant's rows.
  // Step 10 adds the shared skill's files from src/skills/, which are static text too.
  const serverSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/server.ts'), 'utf8');
  assert.match(serverSrc, /registerWidgetResources\(server\)/);
  assert.match(serverSrc, /registerSkills\(server, identity, tenantCtx\)/);
  assert.equal(/registerPrompt/.test(serverSrc), false, 'server must not register prompts');

  const widgetsSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/ui/widgets.ts'), 'utf8');
  // The resource layer must stay static: no database, no store, no tenant resolution.
  assert.equal(
    /from ["'][^"']*(sales|db|tenant)\//.test(widgetsSrc),
    false,
    'widget resources must not read tenant data',
  );

  // The shared skill is served to every company unchanged, so its module may not reach
  // for a store or a tenant. The per-company skill is rendered in its own module from the
  // verified identity's row, under row-level security (src/skills/company-playbook.ts).
  const skillSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/skills/monthly-sales-review/skill.ts'),
    'utf8',
  );
  assert.equal(
    /from ["'][^"']*(sales|db|tenant|tools)\//.test(skillSrc),
    false,
    'the shared skill must not read tenant data',
  );

  const toolsDir = path.resolve(process.cwd(), 'src/tools');
  for (const file of fs.readdirSync(toolsDir).filter((f) => f.endsWith('.ts'))) {
    const src = fs.readFileSync(path.join(toolsDir, file), 'utf8');
    assert.equal(/registerResource|registerPrompt/.test(src), false, `${file} must not register resources/prompts`);
  }
});
