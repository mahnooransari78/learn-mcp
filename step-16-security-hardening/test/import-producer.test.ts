import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import type { ParsedOrder } from '../src/imports/csv.js';
import { createImport } from '../src/imports/store.js';

// The connector role, exactly as the Worker uses it. Never the owner role: that one
// has BYPASSRLS, so it would stop proving the tenant policy on the import tables.
const databaseUrl = process.env.APP_DATABASE_URL;
if (!databaseUrl) {
  throw new Error('APP_DATABASE_URL must point at the app_connector role on the step-12 branch.');
}

const ORG = `test_import_${randomUUID().replace(/-/g, '').slice(0, 16)}`;

test('producer records the import and its row ledger in one tenant transaction', async () => {
  const importId = randomUUID();
  const orders: ParsedOrder[] = [
    {
      rowNumber: 2,
      lastRowNumber: 3,
      rowCount: 2,
      sourceRef: 'PO-1',
      customerEmail: 'buyer@example.com',
      orderDate: '2025-03-31',
      lines: [
        { productName: 'Widget', quantity: 1 },
        { productName: 'Gadget', quantity: 2 },
      ],
    },
    {
      rowNumber: 4,
      lastRowNumber: 4,
      rowCount: 1,
      sourceRef: 'PO-2',
      customerEmail: 'buyer@example.com',
      orderDate: '2025-04-01',
      lines: [{ productName: 'Widget', quantity: 3 }],
    },
  ];

  await createImport(
    { connectionString: databaseUrl, orgId: ORG },
    { importId, userId: 'user_test', totalRows: 3, totalOrders: 2, orders },
  );

  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    await client.query('BEGIN');
    await client.query("SELECT set_config('app.tenant_id', $1, true)", [ORG]);

    const importRow = (
      await client.query(
        `SELECT status, total_rows, total_orders, user_id
         FROM public.imports
         WHERE org_id = $1 AND import_id = $2::uuid`,
        [ORG, importId],
      )
    ).rows[0] as
      | { status: string; total_rows: number; total_orders: number; user_id: string }
      | undefined;

    assert.ok(importRow, 'the import row must exist');
    assert.equal(importRow.status, 'queued');
    assert.equal(importRow.total_rows, 3);
    assert.equal(importRow.total_orders, 2);
    assert.equal(importRow.user_id, 'user_test');

    const rows = (
      await client.query(
        `SELECT row_number, row_count, source_ref, status
         FROM public.import_rows
         WHERE org_id = $1 AND import_id = $2::uuid
         ORDER BY row_number`,
        [ORG, importId],
      )
    ).rows as Array<{ row_number: number; row_count: number; source_ref: string; status: string }>;

    assert.deepEqual(
      rows.map((row) => ({ row_number: row.row_number, row_count: row.row_count, source_ref: row.source_ref })),
      [
        { row_number: 2, row_count: 2, source_ref: 'PO-1' },
        { row_number: 4, row_count: 1, source_ref: 'PO-2' },
      ],
    );
    assert.ok(rows.every((row) => row.status === 'pending'));

    await client.query('COMMIT');

    // The transaction-local company setting is gone after COMMIT. With no company set,
    // forced RLS must hide the rows rather than return them.
    const hidden = await client.query(
      'SELECT COUNT(*)::int AS count FROM public.imports WHERE org_id = $1',
      [ORG],
    );
    assert.equal((hidden.rows[0] as { count: number }).count, 0);
  } finally {
    await client.query('BEGIN');
    await client.query("SELECT set_config('app.tenant_id', $1, true)", [ORG]);
    await client.query('DELETE FROM public.imports WHERE org_id = $1', [ORG]);
    await client.query('COMMIT');
    await client.end().catch(() => undefined);
  }
});
