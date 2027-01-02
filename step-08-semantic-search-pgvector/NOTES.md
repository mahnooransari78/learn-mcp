# Step 08: Semantic Search with pgvector — Notes

Live `/mcp` URL: https://learn-mcp-step-08.learn-mcp-step21.workers.dev/mcp

## Client testing (Claude and ChatGPT)

On 2027-01-02 all test prompts in `TEST-PROMPTS.md` (Tests 1–7) passed in both
**Claude** and **ChatGPT** connected to the live `/mcp` URL above:

- Policy questions returned cited passages with document and line numbers.
- Off-topic questions abstained.
- Product search by meaning returned relevant products.
- Same question in different companies returned each company's own rules (tenant isolation).
- Natural-language, multiple-passage and abstention-boundary tests passed.
- Cross-client testing checklist passed in both Claude and ChatGPT.

## Retrieval evaluation (Part 7)

`evals/retrieval.json` holds 12 questions, 6 per company (Brightline and Cedar Ridge):
5 the policies answer and 1 off-topic, each with an expected document and line or
`abstain`.

`npm run eval:retrieval` reports found-in-the-top-three (expected document **and** line)
and correct abstentions.

### Real bge-m3

| Metric | Result |
|---|---:|
| On-topic found in the top 3 | 10/10 (100%) |
| Off-topic correctly abstained | 2/2 (100%) |
| Lowest correct-passage score | 61.31% |
| Highest off-topic top hit | 35.71% |

Per-question expected-passage scores:

| Company | Query | Expected | Score |
|---|---|---|---:|
| brightline | What discount can a new customer get? | `discount-policy:3` | 71.97% |
| brightline | How long do I have to return an unopened product? | `returns-policy:3` | 76.54% |
| brightline | What are the payment terms for established customers? | `credit-terms:3` | 73.71% |
| brightline | Is there an early payment discount? | `credit-terms:5` | 70.28% |
| brightline | What's the restocking fee for opened returns? | `returns-policy:4` | 71.05% |
| brightline | What's the weather like today? | abstain | top hit 35.71% |
| cedar-ridge | What discount do VIP customers qualify for? | `discount-policy:5` | 75.52% |
| cedar-ridge | Can I return custom orders? | `returns-policy:5` | 72.76% |
| cedar-ridge | What payment terms do new customers get? | `credit-terms:4` | 61.76% |
| cedar-ridge | When do late payment charges apply? | `credit-terms:6` | 76.82% |
| cedar-ridge | What's the volume discount threshold? | `discount-policy:7` | 61.31% |
| cedar-ridge | Where's the best restaurant in town? | abstain | top hit 31.73% |

### Test embedder (CI)

With no `EVAL_EMBED_URL`, `npm run eval:retrieval` copies the two companies' policy rows
into session-local temporary tables, re-embeds the copies with the deterministic test
embedder, and evaluates those. The public tables are only read, never written, and no
network is used. The temporary tables disappear when the session ends.

| Metric | Result | CI floor |
|---|---:|---:|
| On-topic found in the top 3 | 8/10 (80%) | 80% |
| Off-topic correctly abstained | 2/2 (100%) | 100% |

The two test-embedder misses are line-level only. Brightline's "new customer discount" and
Cedar Ridge's "VIP discount" both return the right document in the top three, but a
sibling rule ranks first. At document level the test embedder is 10/10.

## Similarity threshold

Chosen: `SIMILARITY_THRESHOLD = 0.50` in `src/search.ts`.

Real bge-m3 puts every answerable question at 61.31% or above and both off-topic
questions at 35.71% or below, so any value in **0.36–0.61** gives 10/10 on-topic and
2/2 abstentions. `0.50` is close to the midpoint (48.5%) and leaves about 11 points of
margin on the answer side and 14 points on the abstention side. The test embedder also
works at 0.50: found passages score 66.71% or above and off-topic top hits stay under 1%.

## Product search (`find_products`)

Measured against the 21-product org `00000000000000000000000000000001` with real bge-m3.

| Query | Correct product | Rank | Score |
|---|---|---:|---:|
| a machine to heat up my leftovers quickly | Microwave | 2 | 52.64% |
| a screen to plug into my computer | Monitor | 1 | 56.69% |
| something to type on at my desk | Keyboard | miss | — |
| a device to clean the floors in my house | Vacuum | 1 | 55.08% |
| a comfortable seat for working at my desk | Desk Chair | 1 | 68.88% |
| a portable computer I can carry to meetings | Laptop | 1 | 56.39% |

Correct products scored **52.64%–68.88%**. Five off-topic product queries topped out at
**47.96%** ("How do I return a defective product?"). At `0.50`, `find_products` returns
5/6 correct products and abstains on all 5 off-topic queries, so it can share the policy
threshold. No separate product threshold is needed.

The one miss is "something to type on at my desk" → Keyboard, which never reaches the top
five because its stored description is only `Keyboard - Electronics product`. Better
product descriptions, not a lower threshold, would fix it.

## Hybrid search check

| Query | Semantic top 1 | Keyword top 1 | Hybrid top 1 |
|---|---|---|---|
| USB Hub | USB Hub 80.0% | USB Hub | USB Hub |
| Pen Set | Pen Set 80.7% | Pen Set | Pen Set |
| Air Fryer | Air Fryer 82.2% | Air Fryer | Air Fryer |

Keyword search (Postgres full-text over name + description) and reciprocal-rank fusion
changed nothing: semantic search already put the exact product first at 80.0%–82.2%.
No hybrid search was added.

## Vector indexes and cost (Part 8)

### Does the planner use a vector index at this size?

No. At the time of measurement the shared database held 39 policy passages (18 each for
Brightline and Cedar Ridge, 3 for another company) and 109 products (21 for the demo org).
The enterprise database held 18 passages and 115 products. Both queries scanned every row
for the tenant and sorted the result:

| Search | Plan | Rows scanned | Execution |
|---|---|---:|---:|
| Policy (`searchSalesPolicies`) | `Seq Scan policy_passages` → `Hash Join` → `Sort` (top-N heapsort) → `Limit` | 18 | 0.193 ms |
| Product (`findProductsByMeaning`) | `Seq Scan products` → `Hash Join` → `Sort` (top-N heapsort) → `Limit` | 21 | 0.221 ms |

The policy plan read 3 shared buffers (49 including the join and sort) and did no disk
reads. The product plan read 4 buffers for `products` (76 total). Planning took under
0.5 ms for both.

After migration 0010 created the indexes, the plans were unchanged: 0.195 ms for policy
and 0.319 ms for products, still sequential scans. Forcing `enable_seqscan = off` did not
pick HNSW either; PostgreSQL chose the btree `policy_passages_org_document_idx` and
`products_org_id_category_id_idx` to filter by company, then sorted. The vector indexes
are valid, but at 18–21 rows per company an exact scan is cheaper than an approximate
graph walk.

### Migration 0010

`0009` is already taken by `0009_product_descriptions.sql`, and `0008_semantic_search.sql`
already created `policy_passages_embedding_idx`. The new migration is therefore
`db/migrations/0010_vector_indexes.sql`:

- re-declares `policy_passages_embedding_idx` with `IF NOT EXISTS`, so existing databases
  and fresh branches both end up with it;
- adds the missing `products_description_embedding_idx` on
  `products (description_embedding vector_cosine_ops)`;
- verifies that both indexes exist with `USING hnsw` and `vector_cosine_ops`, and raises
  an exception otherwise.

Applied with `npm run migrate` to the shared and enterprise databases (both pgvector
0.8.7). Measured index sizes:

| Database | `policy_passages_embedding_idx` | `products_description_embedding_idx` |
|---|---:|---:|
| shared | 528 kB (39 rows) | 472 kB (109 rows) |
| enterprise | 416 kB (18 rows) | 456 kB (115 rows) |

### When HNSW starts to matter

HNSW is an approximate nearest-neighbour index: it walks a graph instead of comparing the
query with every vector, trading a little recall for much lower latency as the table
grows. The planner only chooses it when its estimated cost beats an exact scan.

- At tens to a few thousand rows per query, an exact scan is already sub-millisecond and
  usually wins. That is the situation here.
- The crossover is typically in the **tens of thousands of rows per tenant**, and HNSW
  becomes essential at **hundreds of thousands to millions**. The exact point depends on
  row width, `shared_buffers`, filter selectivity, and `hnsw.ef_search` (default 40, which
  trades recall for speed).
- The tenant filter matters. These queries filter on `org_id`, but an HNSW index is built
  over the whole table, so it returns nearest neighbours first and the company filter is
  applied afterwards. A small tenant inside a large shared table may get little benefit
  and can lose recall; pgvector 0.8's iterative index scans
  (`hnsw.iterative_scan = relaxed_order`) help but cost more. A dedicated enterprise
  database keeps the index tenant-sized.
- Building the index is memory-heavy. Raise `maintenance_work_mem` for a large build, and
  budget roughly the vector size: 1,000,000 passages × 4 KiB is about 4 GB of vectors
  before graph links and page overhead.
- Keep running `EXPLAIN (ANALYZE)` as data grows. Creating an index does not guarantee the
  planner uses it.

### Storage estimate per 1,000 passages

A `vector(1024)` is 1,024 × 4 bytes = **4 KiB**, and the vector dominates the row.

| Part | Estimate per passage | Per 1,000 passages |
|---|---:|---:|
| Heap row (vector + ~110 B content + ids and tuple header) | ~4.3–5 KiB | ~5 MB |
| HNSW index (vector plus ~32 graph links at `m = 16`, page overhead) | ~4.3–5 KiB | ~4.5 MB |
| Btree indexes (`pkey`, `org_id, document_id`) | ~0.1–0.2 KiB | ~0.2 MB |
| **Total** | **~9–10 KiB** | **~10–12 MB** |

The measured 528 kB policy index for 39 rows works out to 13.5 KiB per row, but that is
inflated by page granularity at a tiny size; do not extrapolate it. The 109-row product
index (472 kB, 4.3 KiB per row) is closer to the asymptotic cost. Product descriptions are
much shorter (27 characters on average), so 1,000 products cost about the same as 1,000
passages, again because the 4 KiB vector dominates.

### Workers AI cost per 1,000 passages

bge-m3 on Workers AI is **$0.012 per million input tokens** (1,075 neurons per million
tokens), with a free allocation of 10,000 neurons per day.

The average passage in this step is 110 characters, about 28–30 tokens:

- 1,000 passages × 30 tokens = 30,000 tokens = 0.03 M tokens
- 0.03 × $0.012 = **$0.00036**, about **$0.0004 (0.04 US cents) per 1,000 passages**
- That is about **32 neurons**, so the free daily allocation covers roughly
  **310,000 passages per day**
- Longer passages scale linearly: 500-token chunks cost about $0.006 (0.6 cents) per 1,000

Query embeddings are negligible: a ~10-token question costs about $0.0000001, or roughly
$0.0001 per 1,000 searches.

## Commands

```powershell
# Apply migrations to the shared and enterprise databases
npm run migrate

# CI / local check: test embedder, temp tables, no network, no real-data writes
npm run eval:retrieval

# Real bge-m3: start a local `wrangler dev` Worker that exposes the AI binding,
# then point the eval at it.
$env:EVAL_EMBED_URL='http://127.0.0.1:8792/'; npm run eval:retrieval
```

Application code, existing migrations and `wrangler.jsonc` were not changed. Part 8 added
only `db/migrations/0010_vector_indexes.sql` and this notes file.
