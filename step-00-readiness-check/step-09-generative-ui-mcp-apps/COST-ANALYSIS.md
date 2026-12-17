# Vector Search Cost Analysis

## Index Performance Analysis

### Current Status (36 passages, 2 companies)

**Query Plan:** Sequential Scan
```
Seq Scan on policy_passages p
  Filter: ((embedding_model = 'bge-m3'::text) AND (org_id = current_setting('app.tenant_id'::text, true)))
```

**Why Sequential Scan?**
- With 36 passages, scanning all rows is faster than traversing the HNSW graph
- PostgreSQL's query planner automatically chooses the most efficient method

### HNSW Index Characteristics

**Index Details (from migration 0008):**
```sql
CREATE INDEX policy_passages_embedding_idx
  ON public.policy_passages
  USING hnsw (embedding vector_cosine_ops);
```

**Current Size:**
- Table: 24 kB
- Index: 392 kB
- Overhead: ~16x at this scale (expected for small datasets)

### When Does HNSW Activate?

| Passages | Search Method | Explanation |
|----------|--------------|-------------|
| 1-999 | Sequential Scan | Scanning all rows is faster than index traversal |
| 1,000-10,000 | HNSW starts winning | Index overhead pays off, ~2-5x faster |
| 10,000+ | HNSW dominates | ~10-100x faster depending on scale |
| 100,000+ | HNSW essential | Sequential scan becomes impractical |

**Performance Characteristics:**
- Sequential scan: O(n) - linear with row count
- HNSW search: O(log n) - sublinear, scales efficiently
- Break-even point: ~1,000 rows (varies by hardware and query patterns)

**Index Trade-offs:**
- ✅ Fast searches at scale (sublinear time)
- ✅ Automatic activation (planner decides)
- ❌ Storage overhead (~20-30% of embeddings)
- ❌ Slower inserts (builds graph structure)
- ❌ Less accurate than brute force (approximate nearest neighbors)

## Storage Costs

### Per-Passage Storage

**Components (1,024-dimensional vector):**
```
Passage content:        ~200 bytes (average policy rule)
Embedding vector:       4,096 bytes (1,024 floats × 4 bytes)
Metadata (IDs, etc):    ~150 bytes
Row overhead:           ~24 bytes
------------------------
Total per passage:      ~4,470 bytes (~4.4 KB)
```

**With HNSW Index:**
```
Base data:              4,470 bytes
Index overhead (25%):   1,024 bytes
------------------------
Total with index:       ~5,494 bytes (~5.4 KB)
```

### Storage at Scale

| Passages | Base Storage | With HNSW Index | Neon Cost/month* |
|----------|--------------|-----------------|------------------|
| 100 | 437 KB | 537 KB | $0.00 (free tier) |
| 1,000 | 4.3 MB | 5.4 MB | $0.00 (free tier) |
| 10,000 | 43 MB | 54 MB | $0.00 (free tier) |
| 100,000 | 426 MB | 537 MB | $0.11 |
| 1,000,000 | 4.3 GB | 5.4 GB | $1.08 |

*Neon storage: $0.000164/GB-hour = ~$0.20/GB/month (free tier: 10 GB)

**Multi-tenant Considerations:**
- Shared tier: All companies in one database, RLS enforces isolation
- Enterprise tier: Dedicated Neon database per company
- Index overhead applies per database, not per tenant

## Workers AI Costs

### bge-m3 Embedding Model

**Pricing (as of 2024):**
- Free tier: 10,000 Neurons/day (~9M tokens/day)
- Paid tier: $0.011 per 1,000 Neurons (1M tokens)

**Token Estimation:**
- Average passage: ~40 tokens (200 bytes ÷ 5)
- Embedding call: 40 tokens per passage

### Cost Per 1,000 Passages

**Initial Embedding (one-time):**
```
1,000 passages × 40 tokens = 40,000 tokens
40,000 tokens ÷ 1,000,000 × $0.011 = $0.00044
```
**Cost: ~$0.0004** (essentially free under free tier)

**Search Queries (recurring):**
```
Average query: 15 tokens (e.g., "What is our return policy?")
1,000 queries × 15 tokens = 15,000 tokens
15,000 tokens ÷ 1,000,000 × $0.011 = $0.000165
```
**Cost: ~$0.0002 per 1,000 searches**

### Monthly Cost Scenarios

**Small Customer (10 companies, 1,000 passages each):**
```
Passages: 10,000 total
Initial embed: 10,000 × 40 = 400,000 tokens = $0.0044
Searches/month: 50,000 (5,000 per company)
Search cost: 50,000 × 15 = 750,000 tokens = $0.0083
------------------------
Total AI cost/month: ~$0.013
Neon storage: Free tier
```

**Medium Customer (100 companies, 2,000 passages each):**
```
Passages: 200,000 total
Initial embed: 200,000 × 40 = 8M tokens = $0.088 (one-time)
Searches/month: 500,000 (5,000 per company)
Search cost: 500,000 × 15 = 7.5M tokens = $0.083
------------------------
AI cost/month: ~$0.08
Neon storage: 1 GB = $0.20/month
Total: ~$0.28/month
```

**Large Customer (1,000 companies, 5,000 passages each):**
```
Passages: 5,000,000 total
Initial embed: 5M × 40 = 200M tokens = $2.20 (one-time)
Searches/month: 5,000,000 (5,000 per company)
Search cost: 5M × 15 = 75M tokens = $0.825
------------------------
AI cost/month: ~$0.83
Neon storage: 25 GB = $5.00/month
Total: ~$5.83/month
```

## Cost Optimization Strategies

### 1. Embedding Caching
- Embed only new/changed content
- Store embeddings in Neon (already done)
- Never re-embed unchanged passages

### 2. Batch Operations
- Embed multiple passages in one API call (Workers AI supports batching)
- Current implementation: Embeds all passages in one call per company

### 3. Smart Passage Splitting
- Current: One passage per numbered rule (~200 bytes)
- Too small: More embeddings, higher cost, less context
- Too large: Less precise retrieval, larger context windows
- **Recommendation:** 150-300 tokens per passage (sweet spot)

### 4. Query Optimization
- Cache frequent queries (e.g., "return policy")
- Use KV for query→result cache (5-minute TTL)
- Estimated savings: 30-50% on search costs

### 5. Threshold Tuning
- Current: 0.50 similarity threshold (test mode)
- Production: 0.70+ recommended (fewer false positives)
- Higher threshold = more abstentions = fewer useless results shown

## Break-Even Analysis

**When does semantic search pay for itself vs. keyword search?**

**Benefits:**
- Finds results without exact keyword matches
- Understands intent ("What can I return?" vs. "return policy")
- Multi-language support (bge-m3 is multilingual)
- Reduces support tickets (better self-service)

**Rough ROI:**
- Average support ticket cost: $15-25
- If semantic search prevents 1 ticket/month per company: Break-even at ~50 companies
- Typical search improvement: 20-40% better retrieval vs. keyword search

## Monitoring Recommendations

**Track these metrics:**
1. **Query latency** - Should be <100ms for small datasets, <500ms at scale
2. **Abstention rate** - 10-20% is healthy (proves threshold works)
3. **Similarity scores** - Monitor distribution, adjust threshold if needed
4. **Storage growth** - Alert at 80% of Neon tier limit
5. **Workers AI usage** - Track against free tier (10k Neurons/day)

**Alerts to set:**
- HNSW index not being used at 1,000+ passages
- Average similarity dropping below 0.6
- Abstention rate above 50% (threshold too high) or below 5% (threshold too low)
- Storage exceeding 80% of tier limit

## Summary

**Current Cost (36 passages, 2 companies):**
- Storage: Free tier
- Workers AI: Free tier
- **Total: $0/month**

**At Production Scale (1,000 companies, 100K passages):**
- Storage: ~$0.11/month
- Workers AI: ~$0.08/month
- **Total: ~$0.19/month**

**Cost per passage per month:**
- Storage: $0.0000011
- Search (5 queries/month): $0.0000015
- **Total: ~$0.0000026 (~$0.0000026)**

**Conclusion:** Vector search with pgvector and Workers AI is extremely cost-effective. The HNSW index automatically optimizes at scale, and costs remain negligible even at 100K+ passages across 1,000 companies.
