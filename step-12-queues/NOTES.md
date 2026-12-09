https://learn-mcp-step-12.learn-mcp-step01.workers.dev/mcp

# Step 12 notes

## Looking ahead: File Uploads

Today `bulk_import_orders` takes the whole CSV as text in the tool call, so the file has to
be small (200,000 bytes and 1,000 rows) and its bytes pass through the model's context.

MCP's [File Uploads extension](https://github.com/modelcontextprotocol/experimental-ext-file-uploads)
(an experimental draft) flips that around: the server returns an upload target, usually a
pre-signed URL, and the client PUTs the file straight to storage over HTTPS. The bytes never
touch the model, so the size limit can be much higher.

With that extension, `bulk_import_orders` would change like this:

1. The tool returns a pre-signed upload URL for Cloudflare R2 under an `org:<orgId>:` key,
   for example `org:<orgId>:imports:<importId>.csv`, so the object is already tenant-scoped
   and cannot collide with another company's upload.
2. The client uploads the CSV directly to R2 and tells the server it is done.
3. The tool (or a small follow-up call) queues an `order-import.batch` message that points at
   the R2 object instead of carrying 50 rows in the message body.
4. The consumer reads the object from R2, runs the same CSV validation and per-row import
   logic, and deletes the object when the import finishes.

The tenant envelope, the queue, the retries, the dead-letter queue and `get_import_status`
stay exactly the same; only where the CSV bytes live changes.

## Demo: import the sample CSV

A small file with good and deliberately bad rows is committed at
[`data/sample-orders.csv`](data/sample-orders.csv). It assumes the company has the demo
customers and products that `npm run seed -- <org_id>` copies from org 1, so `alice@example.com`,
`bob@example.com`, `carol@example.com` and `david@example.com` exist, and so do `Laptop`, `Mouse`,
`Desk Chair`, `Coffee Maker` and `Keyboard`. `Hoverboard` does not exist on purpose.

What the file contains:

- `SO-1001` is one order with two lines (a Laptop and a Mouse), which proves that rows sharing a
  `source_ref` become one order.
- `SO-1002` and `SO-1003` are ordinary good orders.
- `SO-1004` names a customer that does not exist, so that row should fail with
  `No customer with email ...` and the rest of the import should still finish.
- `SO-1005` names a product that does not exist, so that row should fail with
  `Unknown product: Hoverboard.`

Expected result: 5 orders queued, 3 done, 2 failed, and `get_import_status` lists both reasons.

If you want to see the other failure mode, edit one quantity to `0` and import again: the whole
CSV is refused before anything is queued, because that is a file-level problem, not a bad row.
Re-importing the same file unchanged also shows per-row failures with
`source_ref "..." is already used by another order in this company.`

### Prompt for Claude

```text
Read data/sample-orders.csv and call bulk_import_orders with its exact text.
Then call get_import_status with the returned import_id every few seconds until finished is true.
Tell me how many orders were done and how many failed, and show me the failure reasons.
```

### Prompt for ChatGPT

```text
Use the bulk_import_orders tool with this CSV (keep the header and every line exactly as written):

<paste the contents of data/sample-orders.csv here>

Then call get_import_status with the import_id it returns, repeating until finished is true.
Summarise the rows done, the rows failed, and why each failed row was rejected.
```

## Checking the queue and the dead-letter queue

1. Open the [Cloudflare dashboard](https://dash.cloudflare.com/) and choose your account.
2. Go to **Workers & Pages > Queues**. You should see `order-imports` and `order-imports-dlq`.
3. Open **order-imports**. The overview shows messages sent, queued, in flight, retried and
   acknowledged, plus the consumer (`learn-mcp-step-12`). After a successful import, messages
   sent and acknowledged should match and the queue should drain to roughly zero.
4. Open **order-imports-dlq**. It should stay empty in the demo. A message lands here only after
   the consumer throws five times (`max_retries: 5`, `retry_delay: 60`), for example while Neon
   is unreachable. A non-empty DLQ means some batches never finished; check the Worker logs and
   `get_import_status` for the affected import.
5. To watch retries, stop the database from being reachable (for example by pausing the Neon
   branch), import the CSV, and watch **Retries** rise on `order-imports`. Restore the branch
   before the fifth attempt and the batch still completes, because the writes are idempotent.
