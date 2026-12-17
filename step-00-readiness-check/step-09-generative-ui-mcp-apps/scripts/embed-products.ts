/**
 * Embed product descriptions with Workers AI.
 *
 * This script is RESUMABLE: it only embeds products where description_embedding IS NULL.
 * It processes products in small batches (10 at a time) with retry logic.
 *
 * Since Workers AI is not available in Node.js, this script uses test embeddings.
 * To generate REAL embeddings with Workers AI, use the deployed Worker's
 * embed_products tool via MCP Inspector.
 *
 * Usage: npm run embed:products
 */

import { Pool } from '@neondatabase/serverless';
import { embed, EMBEDDING_MODEL, formatVector } from '../src/embeddings.js';

const BATCH_SIZE = 10;
const MAX_RETRIES = 3;
const RETRY_DELAY_MS = 1000;

interface Product {
  org_id: string;
  product_id: string;
  name: string;
  description: string;
}

/**
 * Sleep for a given number of milliseconds.
 */
function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * Get products that need embeddings, grouped by organization.
 */
async function getProductsNeedingEmbeddings(pool: Pool): Promise<Product[]> {
  const result = await pool.query<Product>(`
    SELECT org_id, product_id, name, description
    FROM products
    WHERE description_embedding IS NULL
    ORDER BY org_id, product_id
  `);

  return result.rows;
}

/**
 * Embed and save a batch of products for one organization.
 */
async function embedProductBatch(
  pool: Pool,
  products: Product[],
  ai: Ai | null,
  retryCount = 0
): Promise<void> {
  if (products.length === 0) return;

  const orgId = products[0].org_id;

  try {
    // Generate embeddings for the batch
    const descriptions = products.map(p => p.description);
    const embeddings = await embed(ai, descriptions);

    if (embeddings.length !== products.length) {
      throw new Error(`Expected ${products.length} embeddings but got ${embeddings.length}`);
    }

    // Update products with embeddings in a transaction
    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      // Set tenant context for RLS
      await client.query('SELECT set_config($1, $2, true)', ['app.tenant_id', orgId]);

      // Update each product
      for (let i = 0; i < products.length; i++) {
        const product = products[i];
        const embedding = embeddings[i];

        await client.query(
          `UPDATE products
           SET description_embedding = $1, embedding_model = $2
           WHERE org_id = $3 AND product_id = $4 AND description_embedding IS NULL`,
          [formatVector(embedding), EMBEDDING_MODEL, orgId, product.product_id]
        );
      }

      await client.query('COMMIT');
      console.log(`    ✅ Batch of ${products.length} products embedded`);
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  } catch (error) {
    if (retryCount < MAX_RETRIES) {
      const delay = RETRY_DELAY_MS * Math.pow(2, retryCount);
      console.log(`    ⚠️  Batch failed, retrying in ${delay}ms (attempt ${retryCount + 1}/${MAX_RETRIES})...`);
      await sleep(delay);
      return embedProductBatch(pool, products, ai, retryCount + 1);
    } else {
      console.error(`    ❌ Batch failed after ${MAX_RETRIES} retries:`, error);
      throw error;
    }
  }
}

/**
 * Report embedding status per organization.
 */
async function reportStatus(pool: Pool, label: string): Promise<void> {
  const result = await pool.query(`
    SELECT
      org_id,
      COUNT(*) as total,
      COUNT(description_embedding) as embedded,
      COUNT(*) FILTER (WHERE description_embedding IS NULL) as missing
    FROM products
    GROUP BY org_id
    ORDER BY org_id
  `);

  console.log(`\n${label}:`);
  console.log('');

  if (result.rows.length === 0) {
    console.log('  (no products found)');
  } else {
    result.rows.forEach(r => {
      const percent = r.total > 0 ? Math.round((Number(r.embedded) / Number(r.total)) * 100) : 0;
      console.log(`  ${r.org_id}: ${r.embedded}/${r.total} embedded (${r.missing} missing, ${percent}%)`);
    });
  }

  const total = await pool.query(`
    SELECT
      COUNT(*) as total,
      COUNT(description_embedding) as embedded,
      COUNT(*) FILTER (WHERE description_embedding IS NULL) as missing
    FROM products
  `);

  const totalPercent = Number(total.rows[0].total) > 0
    ? Math.round((Number(total.rows[0].embedded) / Number(total.rows[0].total)) * 100)
    : 0;

  console.log(`\nOverall: ${total.rows[0].embedded}/${total.rows[0].total} embedded (${total.rows[0].missing} missing, ${totalPercent}%)`);
}

async function main() {
  if (!process.env.DATABASE_URL) {
    console.error('❌ DATABASE_URL not set in .dev.vars');
    process.exit(1);
  }

  const mode = process.env.EMBEDDINGS_MODE;

  if (mode === 'production') {
    console.log('⚠️  EMBEDDINGS_MODE=production is set, but Workers AI is NOT available in Node.js.');
    console.log('   This script will use TEST embeddings.');
    console.log('   To generate REAL embeddings with Workers AI:');
    console.log('   1. Deploy the Worker: npm run deploy');
    console.log('   2. Use the embed_products tool via MCP Inspector');
    console.log('');
  }

  console.log('🧪 Using test embedder (deterministic, no network)');
  console.log(`📦 Batch size: ${BATCH_SIZE} products per batch`);
  console.log(`🔄 Max retries: ${MAX_RETRIES} with exponential backoff`);
  console.log('');

  const pool = new Pool({ connectionString: process.env.DATABASE_URL });

  try {
    // Report status before
    await reportStatus(pool, 'Product embeddings BEFORE');

    // Get all products needing embeddings
    const productsToEmbed = await getProductsNeedingEmbeddings(pool);

    if (productsToEmbed.length === 0) {
      console.log('\n✅ All products already have embeddings. Nothing to do.');
      return;
    }

    console.log(`\n🚀 Starting to embed ${productsToEmbed.length} products...`);
    console.log('');

    // Group products by organization
    const productsByOrg = new Map<string, Product[]>();
    for (const product of productsToEmbed) {
      const orgProducts = productsByOrg.get(product.org_id) || [];
      orgProducts.push(product);
      productsByOrg.set(product.org_id, orgProducts);
    }

    // Process each organization
    let totalProcessed = 0;
    for (const [orgId, products] of productsByOrg.entries()) {
      console.log(`📋 Processing ${products.length} products for org: ${orgId}`);

      // Process in batches
      for (let i = 0; i < products.length; i += BATCH_SIZE) {
        const batch = products.slice(i, Math.min(i + BATCH_SIZE, products.length));
        const batchNum = Math.floor(i / BATCH_SIZE) + 1;
        const totalBatches = Math.ceil(products.length / BATCH_SIZE);

        console.log(`  Batch ${batchNum}/${totalBatches}: Embedding ${batch.length} products...`);

        await embedProductBatch(pool, batch, null); // null = use test embedder
        totalProcessed += batch.length;

        // Small delay between batches to avoid overwhelming the system
        if (i + BATCH_SIZE < products.length) {
          await sleep(100);
        }
      }

      console.log(`  ✅ Completed ${products.length} products for ${orgId}`);
      console.log('');
    }

    console.log(`✅ Successfully embedded ${totalProcessed} products`);

    // Report status after
    await reportStatus(pool, 'Product embeddings AFTER');

  } catch (error) {
    console.error('\n❌ Failed to embed products:', error);
    process.exit(1);
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error('❌ Unexpected error:', error);
  process.exit(1);
});
