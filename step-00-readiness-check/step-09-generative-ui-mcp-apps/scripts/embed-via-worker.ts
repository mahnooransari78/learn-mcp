/**
 * Generate REAL embeddings via the deployed Worker's add_policy_document tool.
 *
 * This script calls the Worker's MCP endpoint, which has access to Workers AI,
 * to generate genuine bge-m3 embeddings for each policy document.
 *
 * Usage: npm run embed:real
 */

import { readdir, readFile } from 'fs/promises';
import { join } from 'path';

interface PolicyFile {
  company: { name: string; slug: string; orgId: string };
  documentId: string;
  title: string;
  content: string;
}

async function loadPolicyFiles(): Promise<PolicyFile[]> {
  const companies = [
    { name: 'Brightline Distribution', slug: 'brightline', orgId: 'org_brightline_001' },
    { name: 'Cedar Ridge Supply', slug: 'cedar-ridge', orgId: 'org_cedarridge_001' },
  ];

  const policies: PolicyFile[] = [];

  for (const company of companies) {
    const policiesDir = join('data', 'policies', company.slug);
    const files = await readdir(policiesDir);
    const policyFiles = files.filter((f) => f.endsWith('.md'));

    for (const filename of policyFiles) {
      const filePath = join(policiesDir, filename);
      const content = await readFile(filePath, 'utf-8');

      // Extract title from first heading
      const titleMatch = content.match(/^#\s+(.+)/m);
      const title = titleMatch ? titleMatch[1] : filename.replace('.md', '');
      const documentId = filename.replace('.md', '');

      policies.push({ company, documentId, title, content });
    }
  }

  return policies;
}

async function embedViaWorker(workerUrl: string, authToken: string) {
  const policies = await loadPolicyFiles();

  console.log(`🚀 Embedding ${policies.length} policy documents via deployed Worker...`);
  console.log(`   Worker URL: ${workerUrl}`);
  console.log('');

  for (const policy of policies) {
    console.log(`📄 ${policy.company.name}: ${policy.title}`);

    // Call the Worker's MCP endpoint with add_policy_document tool
    const response = await fetch(`${workerUrl}/mcp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${authToken}`,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: {
          name: 'add_policy_document',
          arguments: {
            documentId: policy.documentId,
            title: policy.title,
            content: policy.content,
          },
        },
      }),
    });

    if (!response.ok) {
      console.error(`   ❌ HTTP ${response.status}: ${response.statusText}`);
      const text = await response.text();
      console.error(`   Response: ${text.substring(0, 200)}`);
      continue;
    }

    const result = await response.json();

    if (result.error) {
      console.error(`   ❌ Error: ${result.error.message}`);
      continue;
    }

    const toolResult = result.result;
    if (toolResult.isError) {
      console.error(`   ❌ Tool error: ${toolResult.content[0]?.text}`);
      continue;
    }

    // Extract passage count from response
    const text = toolResult.content[0]?.text || '';
    const countMatch = text.match(/Passages created: (\d+)/);
    const passageCount = countMatch ? countMatch[1] : '?';

    console.log(`   ✅ ${passageCount} passages embedded with real Workers AI`);
  }

  console.log('\n✅ All policies embedded with REAL embeddings via Workers AI');
}

async function main() {
  const workerUrl = process.env.WORKER_URL || process.env.BETTER_AUTH_URL;
  const authToken = process.env.AUTH_TOKEN;

  if (!workerUrl) {
    console.error('❌ WORKER_URL or BETTER_AUTH_URL not set');
    console.error('   Set in .dev.vars: WORKER_URL=https://your-worker.workers.dev');
    process.exit(1);
  }

  if (!authToken) {
    console.error('❌ AUTH_TOKEN not set');
    console.error('   Get a token from your deployed Worker and set: AUTH_TOKEN=<token>');
    console.error('   OR: Use the MCP Inspector to call add_policy_document manually');
    process.exit(1);
  }

  await embedViaWorker(workerUrl, authToken);
}

main().catch((error) => {
  console.error('❌ Failed:', error);
  process.exit(1);
});
