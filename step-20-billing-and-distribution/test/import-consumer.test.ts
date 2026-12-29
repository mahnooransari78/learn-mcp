import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import type { TenantContext } from '../src/db/tenant.js';
import type { TenantRoute } from '../src/db/router.js';
import { applyOrderImportBatch, refuseOrderImport } from '../src/imports/apply.js';
import type { ParsedOrder } from '../src/imports/csv.js';
import { ORDER_IMPORT_BATCH_KIND, type OrderImportBatchMessage } from '../src/imports/messages.js';
import { handleOrderImportsQueue, type ImportQueueDeps } from '../src/imports/queue.js';
import { getImportStatus } from '../src/imports/status.js';
import { createImport } from '../src/imports/store.js';

// These tests act as app_connector, the role the Worker really uses. The owner role has
// BYPASSRLS, so using it would stop proving that the consumer cannot cross companies.
function requireDatabaseUrl(): string {
  const url = process.env.APP_DATABASE_URL;
  if (!url) {
    throw new Error(
      'APP_DATABASE_URL must point at app_connector on the step-12 branch. ' +
        'The owner role has BYPASSRLS and cannot prove tenant isolation.',
    );
  }
  return url;
}

const databaseUrl = requireDatabaseUrl();

const db = new Client({ connectionString: databaseUrl });
await db.connect();
after(async () => {
  await db.end().catch(() => undefined);
});

const RUN = randomUUID().replace(/-/g, '').slice(0, 10);
let fixtureCount = 0;

async function withTenant<T>(orgId: string, fn: () => Promise<T>): Promise<T> {
  await db.query('BEGIN');
  await db.query("SELECT set_config('app.tenant_id', $1, true)", [orgId]);
  try {
    const result = await fn();
    await db.query('COMMIT');
    return result;
  } catch (error) {
    await db.query('ROLLBACK').catch(() => undefined);
    throw error;
  }
}

interface Fixture {
  orgId: string;
  email: string;
  product: string;
  otherProduct: string;
  ctx: TenantContext;
}

// One isolated company with one customer and two products. Source refs, emails and names
// are unique per run, so repeated local runs never collide or inherit old rows.
async function makeFixture(): Promise<Fixture> {
  fixtureCount += 1;
  const orgId = `test_import_${RUN}_${fixtureCount}`;
  const email = `buyer_${RUN}_${fixtureCount}@example.com`;
  const product = `Widget ${RUN} ${fixtureCount}`;
  const otherProduct = `Gadget ${RUN} ${fixtureCount}`;

  await withTenant(orgId, async () => {
    const category = await db.query<{ category_id: string }>(
      `INSERT INTO public.categories (org_id, name)
       VALUES ($1, $2)
       RETURNING category_id::text AS category_id`,
      [orgId, `Category ${RUN} ${fixtureCount}`],
    );
    const categoryId = category.rows[0]?.category_id;
    assert.ok(categoryId, 'fixture category was not created');

    await db.query(
      `INSERT INTO public.customers (org_id, name, email, city)
       VALUES ($1, $2, $3, $4)`,
      [orgId, `Buyer ${fixtureCount}`, email, 'Lahore'],
    );

    for (const name of [product, otherProduct]) {
      await db.query(
        `INSERT INTO public.products (org_id, category_id, name, current_price, description)
         VALUES ($1, $2::uuid, $3, $4, $5)`,
        [orgId, categoryId, name, '12.50', `${name} - fixture product`],
      );
    }
  });

  return { orgId, email, product, otherProduct, ctx: { connectionString: databaseUrl, orgId } };
}

async function dropFixture(fixture: Fixture): Promise<void> {
  await withTenant(fixture.orgId, async () => {
    await db.query('DELETE FROM public.order_items WHERE org_id = $1', [fixture.orgId]);
    await db.query('DELETE FROM public.orders WHERE org_id = $1', [fixture.orgId]);
    await db.query('DELETE FROM public.imports WHERE org_id = $1', [fixture.orgId]);
    await db.query('DELETE FROM public.products WHERE org_id = $1', [fixture.orgId]);
    await db.query('DELETE FROM public.customers WHERE org_id = $1', [fixture.orgId]);
    await db.query('DELETE FROM public.categories WHERE org_id = $1', [fixture.orgId]);
  });
}

function orderAt(
  fixture: Fixture,
  sourceRef: string,
  rowNumber: number,
  lines: Array<{ productName: string; quantity: number }>,
): ParsedOrder {
  return {
    rowNumber,
    lastRowNumber: rowNumber + lines.length - 1,
    rowCount: lines.length,
    sourceRef: `PO-${RUN}-${sourceRef}`,
    customerEmail: fixture.email,
    orderDate: '2025-05-01',
    lines,
  };
}

function messageFor(
  orgId: string,
  importId: string,
  orders: ParsedOrder[],
  userId = 'user_import_test',
): OrderImportBatchMessage {
  return {
    kind: ORDER_IMPORT_BATCH_KIND,
    v: 1,
    tenant: { orgId, userId, requestId: 'request_import_test' },
    importId,
    batch: {
      ordinal: 0,
      rowFrom: orders[0]?.rowNumber ?? 2,
      rowTo: orders[orders.length - 1]?.lastRowNumber ?? 2,
      orders,
    },
  };
}

interface ImportState {
  status: string;
  reason: string | null;
  rows: Array<{
    row_number: number;
    source_ref: string;
    status: string;
    error: string | null;
    order_id: string | null;
  }>;
  orderCount: number;
  itemCount: number;
}

async function readImportState(orgId: string, importId: string): Promise<ImportState> {
  return withTenant(orgId, async () => {
    const header = await db.query<{ status: string; reason: string | null }>(
      `SELECT status, reason FROM public.imports
       WHERE org_id = $1 AND import_id = $2::uuid`,
      [orgId, importId],
    );
    const row = header.rows[0];
    assert.ok(row, 'the import row must still exist');

    const rows = await db.query<ImportState['rows'][number]>(
      `SELECT row_number, source_ref, status, error, order_id::text AS order_id
       FROM public.import_rows
       WHERE org_id = $1 AND import_id = $2::uuid
       ORDER BY row_number`,
      [orgId, importId],
    );
    const sourceRefs = rows.rows.map((entry) => entry.source_ref);

    const counts = await db.query<{ orders: number; items: number }>(
      `SELECT
         (SELECT COUNT(*)::int FROM public.orders o
          WHERE o.org_id = $1 AND o.source_ref = ANY($2::text[])) AS orders,
         (SELECT COUNT(*)::int FROM public.order_items oi
          JOIN public.orders o ON oi.org_id = o.org_id AND oi.order_id = o.order_id
          WHERE oi.org_id = $1 AND o.source_ref = ANY($2::text[])) AS items`,
      [orgId, sourceRefs],
    );
    const count = counts.rows[0];
    assert.ok(count, 'count query returned no row');

    return {
      status: row.status,
      reason: row.reason,
      rows: rows.rows,
      orderCount: count.orders,
      itemCount: count.items,
    };
  });
}

interface CapturedMessage {
  ack: number;
  retry: number;
}

function fakeQueueBatch(bodies: unknown[]): {
  batch: MessageBatch<unknown>;
  captured: CapturedMessage[];
} {
  const captured: CapturedMessage[] = bodies.map(() => ({ ack: 0, retry: 0 }));
  const messages = bodies.map((body, index) => ({
    id: `message-${index}`,
    timestamp: new Date(),
    body,
    attempts: 1,
    ack() {
      captured[index].ack += 1;
    },
    retry() {
      captured[index].retry += 1;
    },
  }));

  return {
    batch: {
      messages,
      queue: 'order-imports-step-20',
      metadata: { metrics: { backlogCount: 0, backlogBytes: 0 } },
      retryAll() {},
      ackAll() {},
    } as unknown as MessageBatch<unknown>,
    captured,
  };
}

function queueDeps(role: 'admin' | 'member' | null): ImportQueueDeps {
  return {
    directory: { roleOf: async () => role },
    resolveTenant: async (orgId) =>
      ({
        orgId,
        tier: 'shared',
        databaseBinding: 'HYPERDRIVE',
        connectionString: databaseUrl,
      }) satisfies TenantRoute,
  };
}

test('imports a batch once, and a redelivered message creates no duplicates', async () => {
  const fixture = await makeFixture();
  try {
    const importId = randomUUID();
    const orders = [
      orderAt(fixture, 'multi', 2, [
        { productName: fixture.product, quantity: 2 },
        { productName: fixture.otherProduct, quantity: 1 },
      ]),
      orderAt(fixture, 'single', 4, [{ productName: fixture.otherProduct, quantity: 3 }]),
    ];

    await createImport(fixture.ctx, {
      importId,
      userId: 'user_import_test',
      totalRows: 3,
      totalOrders: 2,
      orders,
    });

    const first = await applyOrderImportBatch(fixture.ctx, messageFor(fixture.orgId, importId, orders));
    assert.equal(first.importStatus, 'complete');
    assert.equal(first.done, 2);
    assert.equal(first.failed, 0);
    assert.equal(first.skipped, 0);

    const afterFirst = await readImportState(fixture.orgId, importId);
    assert.equal(afterFirst.status, 'complete');
    assert.deepEqual(afterFirst.rows.map((row) => row.status), ['done', 'done']);
    assert.ok(afterFirst.rows.every((row) => row.order_id !== null));
    assert.equal(afterFirst.orderCount, 2);
    assert.equal(afterFirst.itemCount, 3);

    // At-least-once delivery: the same message arrives again.
    const replay = await applyOrderImportBatch(fixture.ctx, messageFor(fixture.orgId, importId, orders));
    assert.equal(replay.done, 0);
    assert.equal(replay.skipped, 2);

    const afterReplay = await readImportState(fixture.orgId, importId);
    assert.equal(afterReplay.orderCount, 2, 'a replay must not create a second set of orders');
    assert.equal(afterReplay.itemCount, 3, 'a replay must not duplicate order lines');
    assert.deepEqual(afterReplay.rows.map((row) => row.status), ['done', 'done']);
  } finally {
    await dropFixture(fixture);
  }
});

test('records a bad row with a reason and imports the valid rows beside it', async () => {
  const fixture = await makeFixture();
  try {
    const importId = randomUUID();
    const orders = [
      orderAt(fixture, 'good', 2, [{ productName: fixture.product, quantity: 1 }]),
      orderAt(fixture, 'bad', 3, [{ productName: `Missing ${RUN}`, quantity: 1 }]),
    ];

    await createImport(fixture.ctx, {
      importId,
      userId: 'user_import_test',
      totalRows: 2,
      totalOrders: 2,
      orders,
    });

    const outcome = await applyOrderImportBatch(fixture.ctx, messageFor(fixture.orgId, importId, orders));
    assert.equal(outcome.importStatus, 'complete');
    assert.equal(outcome.done, 1);
    assert.equal(outcome.failed, 1);

    const state = await readImportState(fixture.orgId, importId);
    assert.deepEqual(state.rows.map((row) => row.status), ['done', 'failed']);
    assert.equal(state.rows[0]?.order_id !== null, true);
    assert.match(state.rows[1]?.error ?? '', /Unknown product/);

    // The import is finished rather than stuck running: failed rows count as handled.
    assert.equal(state.status, 'complete');
    assert.equal(state.orderCount, 1);
    assert.equal(state.itemCount, 1);

    const report = await getImportStatus(fixture.ctx, 'user_import_test', importId);
    assert.ok(report);
    assert.equal(report.status, 'complete');
    assert.equal(report.finished, true);
    assert.equal(report.total_rows, 2);
    assert.equal(report.rows_done, 1);
    assert.equal(report.rows_failed, 1);
    assert.equal(report.rows_pending, 0);
    assert.equal(report.failures.length, 1);
    assert.match(report.failures[0]?.reason ?? '', /Unknown product/);
    assert.equal(report.more_failures, 0);
  } finally {
    await dropFixture(fixture);
  }
});

test('a message from another company cannot touch the import', async () => {
  const fixture = await makeFixture();
  try {
    const importId = randomUUID();
    const orders = [orderAt(fixture, 'cross', 2, [{ productName: fixture.product, quantity: 1 }])];
    await createImport(fixture.ctx, {
      importId,
      userId: 'user_import_test',
      totalRows: 1,
      totalOrders: 1,
      orders,
    });

    const otherOrg = `test_import_${RUN}_other`;
    const { batch, captured } = fakeQueueBatch([
      messageFor(otherOrg, importId, orders),
    ]);
    await handleOrderImportsQueue(batch, queueDeps('admin'));

    assert.equal(captured[0].ack, 1);
    assert.equal(captured[0].retry, 0);

    const state = await readImportState(fixture.orgId, importId);
    assert.equal(state.status, 'queued', 'the real company import must be untouched');
    assert.deepEqual(state.rows.map((row) => row.status), ['pending']);
    assert.equal(state.orderCount, 0);
  } finally {
    await dropFixture(fixture);
  }
});

test('an envelope naming a different user is acknowledged without writing', async () => {
  const fixture = await makeFixture();
  try {
    const importId = randomUUID();
    const orders = [orderAt(fixture, 'mismatch', 2, [{ productName: fixture.product, quantity: 1 }])];
    await createImport(fixture.ctx, {
      importId,
      userId: 'user_import_test',
      totalRows: 1,
      totalOrders: 1,
      orders,
    });

    const { batch, captured } = fakeQueueBatch([
      messageFor(fixture.orgId, importId, orders, 'user_somebody_else'),
    ]);
    await handleOrderImportsQueue(batch, queueDeps('admin'));

    assert.equal(captured[0].ack, 1);
    assert.equal(captured[0].retry, 0);

    const state = await readImportState(fixture.orgId, importId);
    assert.equal(state.status, 'queued');
    assert.deepEqual(state.rows.map((row) => row.status), ['pending']);
  } finally {
    await dropFixture(fixture);
  }
});

test('refuses and stops the import when the starter is no longer a member', async () => {
  const fixture = await makeFixture();
  try {
    const importId = randomUUID();
    const orders = [orderAt(fixture, 'removed', 2, [{ productName: fixture.product, quantity: 1 }])];
    await createImport(fixture.ctx, {
      importId,
      userId: 'user_import_test',
      totalRows: 1,
      totalOrders: 1,
      orders,
    });

    const { batch, captured } = fakeQueueBatch([
      messageFor(fixture.orgId, importId, orders),
    ]);
    await handleOrderImportsQueue(batch, queueDeps(null));

    assert.equal(captured[0].ack, 1);
    assert.equal(captured[0].retry, 0);

    const state = await readImportState(fixture.orgId, importId);
    assert.equal(state.status, 'refused');
    assert.match(state.reason ?? '', /no longer a member/);
    assert.deepEqual(state.rows.map((row) => row.status), ['failed']);
    assert.equal(state.orderCount, 0);

    const report = await getImportStatus(fixture.ctx, 'user_import_test', importId);
    assert.ok(report);
    assert.equal(report.status, 'refused');
    assert.equal(report.finished, true);
    assert.match(report.reason ?? '', /no longer a member/);
    assert.equal(report.rows_done, 0);
  } finally {
    await dropFixture(fixture);
  }
});

test('refuses an import when the starter was demoted from admin', async () => {
  const fixture = await makeFixture();
  try {
    const importId = randomUUID();
    const orders = [orderAt(fixture, 'demoted', 2, [{ productName: fixture.product, quantity: 1 }])];
    await createImport(fixture.ctx, {
      importId,
      userId: 'user_import_test',
      totalRows: 1,
      totalOrders: 1,
      orders,
    });

    // The database now says "member": still a member, but no longer allowed to import.
    const { batch, captured } = fakeQueueBatch([
      messageFor(fixture.orgId, importId, orders),
    ]);
    await handleOrderImportsQueue(batch, queueDeps('member'));

    assert.equal(captured[0].ack, 1);
    const state = await readImportState(fixture.orgId, importId);
    assert.equal(state.status, 'refused');
    assert.match(state.reason ?? '', /no longer a company admin/);
    assert.equal(state.orderCount, 0);
  } finally {
    await dropFixture(fixture);
  }
});

test('refuses and stops a queued import when the subscription is cancelled', async () => {
  const fixture = await makeFixture();
  try {
    const importId = randomUUID();
    const orders = [
      orderAt(fixture, 'cancelled', 2, [{ productName: fixture.product, quantity: 1 }]),
    ];
    await createImport(fixture.ctx, {
      importId,
      userId: 'user_import_test',
      totalRows: 1,
      totalOrders: 1,
      orders,
    });

    // The import was queued, then the company's subscription was cancelled before the
    // batch ran. The stored plan row is cancelled, as the signed webhook would record it.
    await withTenant(fixture.orgId, async () => {
      await db.query(
        `INSERT INTO public.company_plans
           (org_id, plan_id, plan_applied_at, last_event_id, stripe_subscription_id,
            subscription_status, subscription_cancelled_at)
         VALUES ($1, 'starter', NOW(), $2, $3, 'cancelled', NOW())`,
        [
          fixture.orgId,
          `evt_test_${randomUUID().replace(/-/g, '')}`,
          `sub_test_${randomUUID().replace(/-/g, '')}`,
        ],
      );
    });

    const { batch, captured } = fakeQueueBatch([
      messageFor(fixture.orgId, importId, orders),
    ]);
    await handleOrderImportsQueue(batch, queueDeps('admin'));

    assert.equal(captured[0].ack, 1);
    assert.equal(captured[0].retry, 0);

    const state = await readImportState(fixture.orgId, importId);
    assert.equal(state.status, 'refused');
    assert.match(state.reason ?? '', /subscription was cancelled/);
    assert.deepEqual(state.rows.map((row) => row.status), ['failed']);
    assert.equal(state.orderCount, 0);
  } finally {
    await dropFixture(fixture);
  }
});

test('refuseOrderImport only changes the import of the named user', async () => {
  const fixture = await makeFixture();
  try {
    const importId = randomUUID();
    const orders = [orderAt(fixture, 'refuse', 2, [{ productName: fixture.product, quantity: 1 }])];
    await createImport(fixture.ctx, {
      importId,
      userId: 'user_import_test',
      totalRows: 1,
      totalOrders: 1,
      orders,
    });

    const wrongUser = await refuseOrderImport(
      fixture.ctx,
      importId,
      'user_somebody_else',
      'The user who started this import is no longer a member of this company.',
    );
    assert.equal(wrongUser, false);
    assert.equal((await readImportState(fixture.orgId, importId)).status, 'queued');

    const rightUser = await refuseOrderImport(
      fixture.ctx,
      importId,
      'user_import_test',
      'The user who started this import is no longer a member of this company.',
    );
    assert.equal(rightUser, true);
    const state = await readImportState(fixture.orgId, importId);
    assert.equal(state.status, 'refused');
    assert.match(state.reason ?? '', /no longer a member/);
  } finally {
    await dropFixture(fixture);
  }
});

test('status shows only the caller own imports and caps the failure list', async () => {
  const fixture = await makeFixture();
  try {
    const importId = randomUUID();
    const orders = Array.from({ length: 12 }, (_, index) =>
      orderAt(fixture, `many-${index + 1}`, index + 2, [
        { productName: `Missing ${RUN}`, quantity: 1 },
      ]),
    );

    await createImport(fixture.ctx, {
      importId,
      userId: 'user_import_test',
      totalRows: 12,
      totalOrders: 12,
      orders,
    });
    await applyOrderImportBatch(fixture.ctx, messageFor(fixture.orgId, importId, orders));

    const report = await getImportStatus(fixture.ctx, 'user_import_test', importId);
    assert.ok(report);
    assert.equal(report.status, 'complete');
    assert.equal(report.finished, true);
    assert.equal(report.rows_failed, 12);
    assert.equal(report.failures.length, 10, 'the list is capped');
    assert.equal(report.more_failures, 2);

    // The same company does not mean the same visibility: only the starter may read it.
    assert.equal(await getImportStatus(fixture.ctx, 'user_somebody_else', importId), null);

    // Neither does a different company, even with the right import id and user.
    const otherCtx = { connectionString: databaseUrl, orgId: `test_import_${RUN}_other` };
    assert.equal(await getImportStatus(otherCtx, 'user_import_test', importId), null);
  } finally {
    await dropFixture(fixture);
  }
});

test('acknowledges a malformed body and retries a database failure', async () => {
  const invalid = fakeQueueBatch([{ hello: 'not an import' }]);
  await handleOrderImportsQueue(invalid.batch, {
    directory: {
      roleOf: async () => {
        throw new Error('a malformed body must not reach the membership check');
      },
    },
    resolveTenant: async () => {
      throw new Error('a malformed body must not reach the router');
    },
  });
  assert.equal(invalid.captured[0].ack, 1);
  assert.equal(invalid.captured[0].retry, 0);

  const orders = [
    {
      rowNumber: 2,
      lastRowNumber: 2,
      rowCount: 1,
      sourceRef: 'PO-retry-1',
      customerEmail: 'buyer@example.com',
      orderDate: '2025-05-01',
      lines: [{ productName: 'Widget', quantity: 1 }],
    },
  ];
  const valid = fakeQueueBatch([
    messageFor('org_retry_test', randomUUID(), orders),
  ]);
  await handleOrderImportsQueue(valid.batch, {
    directory: { roleOf: async () => 'admin' },
    resolveTenant: async () => {
      throw new Error('Neon is asleep');
    },
  });
  assert.equal(valid.captured[0].ack, 0);
  assert.equal(valid.captured[0].retry, 1);
});
