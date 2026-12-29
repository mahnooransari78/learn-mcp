
/**
 * Embed and load sales policies into the database.
 *
 * Reads policy documents from data/policies/<company>/, splits each into one passage
 * per numbered rule, embeds them with bge-m3, and loads them for each company.
 *
 * Usage: npm run embed
 */

import { Pool } from '@neondatabase/serverless';
import { readdir, readFile } from 'fs/promises';
import { join } from 'path';
import { embed, EMBEDDING_MODEL, formatVector } from '../src/embeddings.js';

interface Company {
  orgId: string;
  name: string;
  slug: string;
  databaseUrl: string;
}

interface PolicyDocument {
  documentId: string;
  title: string;
  file: string;
  content: string;
}

interface Passage {
  passageId: string;
  lineStart: number;
  lineEnd: number;
  content: string;
}

/**
 * Split a markdown policy document into one passage per numbered rule.
 * Rules must start with a number followed by a period: "1. Rule text..."
 */
function splitIntoPassages(documentId: string, content: string): Passage[] {
  const lines = content.split('\n');
  const passages: Passage[] = [];
  let currentRule: { start: number; lines: string[] } | null = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineNumber = i + 1;

    // Check if line starts a new numbered rule
    const match = line.match(/^(\d+)\.\s+(.+)/);
    if (match) {
      // Save previous rule if any
      if (currentRule) {
        passages.push({
          passageId: `${documentId}-${String(passages.length + 1).padStart(3, '0')}`,
          lineStart: currentRule.start,
          lineEnd: lineNumber - 1,
          content: currentRule.lines.join('\n').trim(),
        });
      }
      // Start new rule
      currentRule = { start: lineNumber, lines: [line] };
    } else if (currentRule && line.trim()) {
      // Continuation of current rule
      currentRule.lines.push(line);
    }
  }

  // Save last rule
  if (currentRule) {
    passages.push({
      passageId: `${documentId}-${String(passages.length + 1).padStart(3, '0')}`,
      lineStart: currentRule.start,
      lineEnd: lines.length,
      content: currentRule.lines.join('\n').trim(),
    });
  }

  return passages;
}

/**
 * Load policies for one company.
 */
async function loadCompanyPolicies(company: Company, ai: Ai | null) {
  console.log(`\n📋 Loading policies for ${company.name}...`);

  const pool = new Pool({ connectionString: company.databaseUrl });
  const policiesDir = join('data', 'policies', company.slug);

  try {
    // Read all markdown files in the company's policies directory
    const files = await readdir(policiesDir);
    const policyFiles = files.filter((f) => f.endsWith('.md'));
    console.log(`  Found ${policyFiles.length} policy files`);

    for (const filename of policyFiles) {
      const filePath = join(policiesDir, filename);
      const content = await readFile(filePath, 'utf-8');

      // Extract title from first heading
      const titleMatch = content.match(/^#\s+(.+)/m);
      const title = titleMatch ? titleMatch[1] : filename.replace('.md', '');
      const documentId = filename.replace('.md', '');

      console.log(`  📄 ${filename}: ${title}`);

      // Split into passages (one per numbered rule)
      const passages = splitIntoPassages(documentId, content);
      console.log(`    Split into ${passages.length} passages`);

      // Embed all passages in one batch
      const texts = passages.map((p) => p.content);
      const embeddings = await embed(ai, texts);
      console.log(`    Embedded ${embeddings.length} passages`);

      // Insert document and passages in a transaction
      const client = await pool.connect();
      try {
        await client.query('BEGIN');

        // Set tenant context
        await client.query('SELECT set_config($1, $2, true)', ['app.tenant_id', company.orgId]);

        // Delete existing document and its passages (CASCADE handles passages)
        await client.query(
          'DELETE FROM policy_documents WHERE org_id = $1 AND document_id = $2',
          [company.orgId, documentId]
        );

        // Insert document
        await client.query(
          `INSERT INTO policy_documents (org_id, document_id, title, file)
           VALUES ($1, $2, $3, $4)`,
          [company.orgId, documentId, title, `${company.slug}/${filename}`]
        );

        // Insert passages
        for (let i = 0; i < passages.length; i++) {
          const passage = passages[i];
          const embedding = embeddings[i];

          await client.query(
            `INSERT INTO policy_passages
             (org_id, document_id, passage_id, line_start, line_end, content, embedding, embedding_model)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
            [
              company.orgId,
              documentId,
              passage.passageId,
              passage.lineStart,
              passage.lineEnd,
              passage.content,
              formatVector(embedding),
              EMBEDDING_MODEL,
            ]
          );
        }

        await client.query('COMMIT');
        console.log(`    ✅ Loaded ${passages.length} passages`);
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }
    }

    console.log(`  ✅ ${company.name} policies loaded`);
  } finally {
    await pool.end();
  }
}

async function main() {
  // Companies from step 7's seed data
  // For eval purposes, both use APP_DATABASE_URL so the eval script can query both
  const companies: Company[] = [
    {
      orgId: 'org_brightline_001',
      name: 'Brightline Distribution',
      slug: 'brightline',
      databaseUrl: process.env.APP_DATABASE_URL!,
    },
    {
      orgId: 'org_cedarridge_001',
      name: 'Cedar Ridge Supply',
      slug: 'cedar-ridge',
      databaseUrl: process.env.APP_DATABASE_URL!, // Use shared DB for eval testing
    },
  ];

  if (!process.env.APP_DATABASE_URL) {
    console.error('❌ APP_DATABASE_URL not set in .dev.vars');
    process.exit(1);
  }

  // Workers AI is not available in Node.js, so this script always uses test embeddings
  // for initial seeding. To get REAL embeddings with Workers AI:
  // 1. Deploy the Worker: npm run deploy
  // 2. Use the deployed Worker's add_policy_document tool via MCP Inspector
  //    OR call it programmatically with scripts/embed-via-worker.ts
  const mode = process.env.EMBEDDINGS_MODE;

  if (mode === 'production') {
    console.log('⚠️  EMBEDDINGS_MODE=production is set, but Workers AI is NOT available in Node.js.');
    console.log('   This script will use TEST embeddings for initial seeding.');
    console.log('   To generate REAL embeddings with Workers AI:');
    console.log('   1. Deploy the Worker: npm run deploy');
    console.log('   2. Use the add_policy_document tool via:');
    console.log('      - MCP Inspector connected to your deployed Worker');
    console.log('      - OR: scripts/embed-via-worker.ts (requires AUTH_TOKEN)');
    console.log('');
  }

  console.log('🧪 Using test embedder (deterministic, no network)');
  console.log('🚀 Starting policy embedding...');

  for (const company of companies) {
    await loadCompanyPolicies(company, null); // null = use test embedder
  }

  console.log('\n✅ All policies embedded and loaded successfully');
}

main().catch((error) => {
  console.error('❌ Failed to embed policies:', error);
  process.exit(1);
});
