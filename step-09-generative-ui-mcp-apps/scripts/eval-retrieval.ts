/**
 * Retrieval evaluation: measure semantic search quality.
 *
 * Runs the question set from evals/retrieval.json against the real search code,
 * reports found-in-the-top-three (expected document AND line) and correct abstentions,
 * and fails if either number drops below the CI baseline.
 *
 * Usage:
 *   npm run eval:retrieval
 *     Test embedder (deterministic, no network). Copies the two companies' policy
 *     rows into session-local temporary tables, re-embeds the copies with the test
 *     embedder, and evaluates against those. The public tables are never modified.
 *
 *   EVAL_EMBED_URL=http://127.0.0.1:8792 npm run eval:retrieval
 *     Real bge-m3. Point the URL at a local `wrangler dev` Worker that exposes the
 *     AI binding (POST { texts: string[] } -> { data: number[][] }) and run against a
 *     database whose passages were embedded with the real model.
 *
 * Book lesson 19.16 (measuring retrieval).
 */

import { Pool } from '@neondatabase/serverless';
import type { Client } from 'pg';
import { readFile } from 'fs/promises';
import { searchSalesPolicies } from '../src/search.js';
import { embed, EMBEDDING_MODEL, formatVector } from '../src/embeddings.js';

interface Question {
  company: string;
  orgId: string;
  query: string;
  expectedDocument: string;
  expectedLine: number | null;
  note: string;
}

interface EvalSet {
  description: string;
  version: string;
  questions: Question[];
}

interface EvalResult {
  query: string;
  company: string;
  expected: string;
  found: boolean;         // expected document AND line in the top three
  foundDocument: boolean; // expected document in the top three (line may differ)
  abstained: boolean;
  expectedSimilarity: number | null;
  topPassages: Array<{ document: string; line: number; similarity: number }>;
  note: string;
}

type EmbeddingBinding = Parameters<typeof searchSalesPolicies>[1];

// Real-model adapter: searchSalesPolicies takes an `Ai` binding, so a tiny object
// with the same `run` shape lets this Node script use the real model through a
// local Worker without changing the search code.
const EVAL_EMBED_URL = process.env.EVAL_EMBED_URL;

async function remoteEmbed(texts: string[]): Promise<number[][]> {
  const response = await fetch(EVAL_EMBED_URL!, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ texts }),
  });
  const body = (await response.json()) as { data?: number[][]; error?: string };
  if (!response.ok || !body.data) {
    throw new Error(body.error ?? `Embedding Worker returned ${response.status}`);
  }
  return body.data;
}

const realAi = EVAL_EMBED_URL
  ? ({
      run: async (_model: string, input: { text: string[] }) => ({
        data: await remoteEmbed(input.text),
      }),
    } as unknown as EmbeddingBinding)
  : null;

/**
 * Run one question through the real search implementation inside a tenant transaction.
 */
async function evaluateQuestion(
  client: Client,
  question: Question,
  ai: EmbeddingBinding,
): Promise<EvalResult> {
  await client.query('BEGIN');
  try {
    // The company comes from the verified token in production; here the question set
    // names it explicitly, exactly as the old eval did.
    await client.query('SELECT set_config($1, $2, true)', [
      'app.tenant_id',
      question.orgId,
    ]);

    const searchResult = await searchSalesPolicies(client, ai, question.query);

    await client.query('COMMIT');

    const topPassages: Array<{ document: string; line: number; similarity: number }> = [];
    let found = false;
    let foundDocument = false;
    let expectedSimilarity: number | null = null;

    if (question.expectedDocument === 'abstain') {
      // Off-topic question: correct behaviour is to abstain
      found = searchResult.abstained;
    } else if (!searchResult.abstained && searchResult.passages) {
      for (const passage of searchResult.passages) {
        const documentName = passage.file.replace(/.*\//, '').replace('.md', '');
        topPassages.push({
          document: documentName,
          line: passage.line,
          similarity: passage.similarity,
        });

        if (documentName === question.expectedDocument) {
          foundDocument = true;
          if (passage.line === question.expectedLine) {
            found = true;
            expectedSimilarity = passage.similarity;
          }
        }
      }
    }

    return {
      query: question.query,
      company: question.company,
      expected:
        question.expectedDocument === 'abstain'
          ? 'abstain'
          : `${question.expectedDocument}:${question.expectedLine}`,
      found,
      foundDocument,
      abstained: searchResult.abstained,
      expectedSimilarity,
      topPassages,
      note: question.note,
    };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  }
}

function logResult(result: EvalResult) {
  const status = result.found ? '✅' : '❌';
  console.log(`${status} [${result.company}] ${result.query}`);
  console.log(`   expected: ${result.expected}`);
  if (result.topPassages.length === 0) {
    console.log('   got: abstained');
    return;
  }
  console.log(
    `   top3: ${result.topPassages
      .map((p) => `${p.document}:${p.line} ${(p.similarity * 100).toFixed(2)}%`)
      .join(' | ')}`,
  );
  if (result.expectedSimilarity !== null) {
    console.log(`   expected passage score: ${(result.expectedSimilarity * 100).toFixed(2)}%`);
  } else if (result.foundDocument) {
    console.log('   expected document found, but not the expected line');
  }
}

/**
 * CI mode: test embedder, no network, no writes to real tables.
 *
 * Temporary tables live only in this one session. They are created like the public
 * tables, filled through the real row-level security policies for each company, then
 * re-embedded with the deterministic test embedder. `searchSalesPolicies` reads them
 * because `pg_temp` comes first in the session's search_path.
 */
async function runTestEmbedderEval(evalSet: EvalSet): Promise<EvalResult[]> {
  const databaseUrl = process.env.APP_DATABASE_URL;
  if (!databaseUrl) throw new Error('APP_DATABASE_URL not set');

  // Guarantee the deterministic embedder even if the caller exported another mode.
  process.env.EMBEDDINGS_MODE = 'test';

  const pool = new Pool({ connectionString: databaseUrl });
  const client = await pool.connect();
  let tempTablesCreated = false;

  try {
    await client.query(
      'CREATE TEMP TABLE policy_documents (LIKE public.policy_documents INCLUDING ALL)',
    );
    await client.query(
      'CREATE TEMP TABLE policy_passages (LIKE public.policy_passages INCLUDING ALL)',
    );
    tempTablesCreated = true;
    await client.query('SET search_path TO pg_temp, public');

    // Copy each company's rows through the real RLS policies. The source tables are
    // only read, never written.
    const orgIds = [...new Set(evalSet.questions.map((q) => q.orgId))];
    for (const orgId of orgIds) {
      await client.query('BEGIN');
      try {
        await client.query('SELECT set_config($1, $2, true)', ['app.tenant_id', orgId]);
        await client.query(
          `INSERT INTO policy_documents
           SELECT * FROM public.policy_documents
           WHERE org_id = current_setting('app.tenant_id', true)`,
        );
        await client.query(
          `INSERT INTO policy_passages
           SELECT * FROM public.policy_passages
           WHERE org_id = current_setting('app.tenant_id', true)`,
        );
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        throw error;
      }
    }

    // Re-embed the copies. The public rows keep their real bge-m3 vectors.
    const passages = (
      await client.query<{ org_id: string; passage_id: string; content: string }>(
        'SELECT org_id, passage_id, content FROM policy_passages',
      )
    ).rows;
    const vectors = await embed(null, passages.map((p) => p.content));
    for (let i = 0; i < passages.length; i++) {
      await client.query(
        `UPDATE policy_passages
         SET embedding = $1, embedding_model = $2
         WHERE org_id = $3 AND passage_id = $4`,
        [
          formatVector(vectors[i]),
          EMBEDDING_MODEL,
          passages[i].org_id,
          passages[i].passage_id,
        ],
      );
    }

    console.log(
      `   Seeded ${passages.length} passages in a session-local temp schema with the test embedder\n`,
    );

    const results: EvalResult[] = [];
    for (const question of evalSet.questions) {
      results.push(await evaluateQuestion(client as unknown as Client, question, null));
    }
    return results;
  } finally {
    if (tempTablesCreated) {
      await client.query('DROP TABLE IF EXISTS pg_temp.policy_passages').catch(() => {});
      await client.query('DROP TABLE IF EXISTS pg_temp.policy_documents').catch(() => {});
    }
    client.release();
    await pool.end();
  }
}

/**
 * Real-model mode: query the database whose passages were embedded with bge-m3.
 */
async function runRealModelEval(evalSet: EvalSet): Promise<EvalResult[]> {
  const pool = new Pool({ connectionString: process.env.APP_DATABASE_URL });
  try {
    const results: EvalResult[] = [];
    for (const question of evalSet.questions) {
      const client = await pool.connect();
      try {
        results.push(await evaluateQuestion(client as unknown as Client, question, realAi));
      } finally {
        client.release();
      }
    }
    return results;
  } finally {
    await pool.end();
  }
}

async function main() {
  // Load question set
  const evalFile = await readFile('evals/retrieval.json', 'utf-8');
  const evalSet: EvalSet = JSON.parse(evalFile);

  console.log(`📊 ${evalSet.description}`);
  console.log(`   Version: ${evalSet.version}`);
  console.log(`   Questions: ${evalSet.questions.length}\n`);

  if (!process.env.APP_DATABASE_URL) {
    console.error('❌ APP_DATABASE_URL not set in .dev.vars');
    process.exit(1);
  }

  let results: EvalResult[];
  if (EVAL_EMBED_URL) {
    process.env.EMBEDDINGS_MODE = 'production';
    console.log(`🧪 Embeddings mode: production (real bge-m3 via ${EVAL_EMBED_URL})\n`);
    results = await runRealModelEval(evalSet);
  } else {
    console.log('🧪 Embeddings mode: test (deterministic, no network)\n');
    results = await runTestEmbedderEval(evalSet);
  }

  for (const result of results) logResult(result);

  // Calculate metrics
  console.log('\n📈 Results:');
  console.log('─'.repeat(60));

  // Split into on-topic and off-topic questions
  const onTopicResults = results.filter((r) => r.expected !== 'abstain');
  const offTopicResults = results.filter((r) => r.expected === 'abstain');

  const onTopicFound = onTopicResults.filter((r) => r.found).length;
  const onTopicTotal = onTopicResults.length;
  const onTopicRate = onTopicTotal > 0 ? onTopicFound / onTopicTotal : 0;

  const offTopicCorrect = offTopicResults.filter((r) => r.found).length;
  const offTopicTotal = offTopicResults.length;
  const offTopicRate = offTopicTotal > 0 ? offTopicCorrect / offTopicTotal : 0;

  console.log(`On-topic questions (expected document + line in top 3):`);
  console.log(`  ${onTopicFound}/${onTopicTotal} found (${(onTopicRate * 100).toFixed(1)}%)`);
  console.log();
  console.log(`Off-topic questions (should abstain):`);
  console.log(`  ${offTopicCorrect}/${offTopicTotal} abstained (${(offTopicRate * 100).toFixed(1)}%)`);
  console.log();

  // CI baseline, measured with the test embedder:
  //   found-in-top-three: 10/10 (100%)   correct abstentions: 2/2 (100%)
  // Real bge-m3 also scores 10/10 and 2/2, so the same floors hold.
  // The test embedder is deterministic, so every question can be a regression test:
  // one miss fails the build.
  const MIN_ON_TOPIC_RATE = 1.0; // every on-topic question must be found in the top 3
  const MIN_OFF_TOPIC_RATE = 1.0; // every off-topic question must abstain

  const onTopicPass = onTopicRate >= MIN_ON_TOPIC_RATE;
  const offTopicPass = offTopicRate >= MIN_OFF_TOPIC_RATE;

  if (!onTopicPass) {
    console.error(
      `❌ On-topic rate ${(onTopicRate * 100).toFixed(1)}% below threshold ${(MIN_ON_TOPIC_RATE * 100).toFixed(1)}%`,
    );
  }

  if (!offTopicPass) {
    console.error(
      `❌ Off-topic rate ${(offTopicRate * 100).toFixed(1)}% below threshold ${(MIN_OFF_TOPIC_RATE * 100).toFixed(1)}%`,
    );
  }

  if (onTopicPass && offTopicPass) {
    console.log('✅ All metrics pass');
    process.exit(0);
  } else {
    console.log('❌ Some metrics failed');
    process.exit(1);
  }
}

main().catch((error) => {
  console.error('❌ Evaluation failed:', error);
  process.exit(1);
});
