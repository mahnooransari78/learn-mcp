import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CsvValidationError, parseOrderImportCsv } from '../src/imports/csv.js';
import { packOrderImportBatches } from '../src/imports/messages.js';
import type { ParsedOrder } from '../src/imports/csv.js';
import type { TenantEnvelope } from '../src/tenant.js';

const HEADER = 'source_ref,customer_email,order_date,product_name,quantity';

function csv(...rows: string[]): string {
  return [HEADER, ...rows].join('\n');
}

function isCsvError(pattern: RegExp) {
  return (error: unknown) => error instanceof CsvValidationError && pattern.test(error.message);
}

test('groups rows with the same source_ref into one order', () => {
  const parsed = parseOrderImportCsv(
    csv(
      'PO-1,buyer@example.com,2025-03-31,Widget,3',
      'PO-1,buyer@example.com,2025-03-31,Gadget,1',
      'PO-2,ops@example.com,2025-04-01,Widget,10',
    ),
  );

  assert.equal(parsed.orders.length, 2);
  assert.equal(parsed.totalRows, 3);

  const first = parsed.orders[0];
  assert.equal(first.sourceRef, 'PO-1');
  assert.equal(first.rowNumber, 2);
  assert.equal(first.lastRowNumber, 3);
  assert.equal(first.rowCount, 2);
  assert.deepEqual(first.lines, [
    { productName: 'Widget', quantity: 3 },
    { productName: 'Gadget', quantity: 1 },
  ]);
});

test('accepts the header in any column order and quoted commas', () => {
  const parsed = parseOrderImportCsv(
    [
      'quantity,product_name,order_date,customer_email,source_ref',
      '2,"Widget, large",2025-03-31,buyer@example.com,PO-9',
    ].join('\r\n'),
  );

  assert.equal(parsed.orders.length, 1);
  assert.deepEqual(parsed.orders[0].lines, [{ productName: 'Widget, large', quantity: 2 }]);
});

test('rejects a header with a missing column', () => {
  assert.throws(
    () => parseOrderImportCsv(['source_ref,customer_email,order_date,product_name', 'PO-1,a@b.co,2025-03-31,Widget'].join('\n')),
    isCsvError(/missing the "quantity" column/),
  );
});

test('rejects a repeated product in one order', () => {
  assert.throws(
    () =>
      parseOrderImportCsv(
        csv(
          'PO-1,buyer@example.com,2025-03-31,Widget,3',
          'PO-1,buyer@example.com,2025-03-31,Widget,4',
        ),
      ),
    isCsvError(/appears twice/),
  );
});

test('rejects lines of one order that disagree on the date', () => {
  assert.throws(
    () =>
      parseOrderImportCsv(
        csv(
          'PO-1,buyer@example.com,2025-03-31,Widget,3',
          'PO-1,buyer@example.com,2025-04-01,Gadget,1',
        ),
      ),
    isCsvError(/different order_date/),
  );
});

test('rejects impossible dates and bad quantities with row numbers', () => {
  assert.throws(
    () => parseOrderImportCsv(csv('PO-1,buyer@example.com,2025-02-30,Widget,3')),
    isCsvError(/Row 2: order_date/),
  );
  assert.throws(
    () => parseOrderImportCsv(csv('PO-1,buyer@example.com,2025-03-31,Widget,1.5')),
    isCsvError(/Row 2: quantity/),
  );
});

test('rejects an unclosed quoted value', () => {
  assert.throws(
    () => parseOrderImportCsv(csv('PO-1,buyer@example.com,2025-03-31,"Widget,3')),
    isCsvError(/quoted value is not closed/),
  );
});

test('rejects more than 1,000 data rows', () => {
  const rows = Array.from({ length: 1_001 }, (_, index) =>
    `PO-${index + 1},buyer@example.com,2025-03-31,Widget,1`,
  );
  assert.throws(() => parseOrderImportCsv(csv(...rows)), isCsvError(/limit is 1,000/));
});

test('packs 51 orders into two messages of at most 50', () => {
  const orders: ParsedOrder[] = Array.from({ length: 51 }, (_, index) => ({
    rowNumber: index + 2,
    lastRowNumber: index + 2,
    rowCount: 1,
    sourceRef: `PO-${index + 1}`,
    customerEmail: 'buyer@example.com',
    orderDate: '2025-03-31',
    lines: [{ productName: 'Widget', quantity: 1 }],
  }));
  const tenant: TenantEnvelope = { orgId: 'org_a', userId: 'user_a', requestId: 'request_123' };

  const messages = packOrderImportBatches(orders, tenant, 'import_1');

  assert.equal(messages.length, 2);
  assert.equal(messages[0].batch.orders.length, 50);
  assert.equal(messages[1].batch.orders.length, 1);
  assert.equal(messages[0].batch.ordinal, 0);
  assert.equal(messages[1].batch.ordinal, 1);
  assert.equal(messages[0].batch.rowFrom, 2);
  assert.equal(messages[0].batch.rowTo, 51);
  assert.equal(messages[1].batch.rowFrom, 52);
  assert.deepEqual(messages[0].tenant, tenant);
});

test('does not split an order to fill a 50-row batch', () => {
  const orders: ParsedOrder[] = [
    {
      rowNumber: 2,
      lastRowNumber: 41,
      rowCount: 40,
      sourceRef: 'PO-1',
      customerEmail: 'buyer@example.com',
      orderDate: '2025-03-31',
      lines: [{ productName: 'Widget', quantity: 1 }],
    },
    {
      rowNumber: 42,
      lastRowNumber: 61,
      rowCount: 20,
      sourceRef: 'PO-2',
      customerEmail: 'buyer@example.com',
      orderDate: '2025-03-31',
      lines: [{ productName: 'Widget', quantity: 1 }],
    },
  ];
  const tenant: TenantEnvelope = { orgId: 'org_a', userId: 'user_a', requestId: 'request_123' };

  const messages = packOrderImportBatches(orders, tenant, 'import_1');

  assert.equal(messages.length, 2);
  assert.equal(messages[0].batch.orders[0].sourceRef, 'PO-1');
  assert.equal(messages[1].batch.orders[0].sourceRef, 'PO-2');
});
