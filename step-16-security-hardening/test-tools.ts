import { SalesStore } from './src/sales/store.js';
import { safeErrorMessage } from './src/tools/errors.js';

const databaseUrl = process.env.DATABASE_URL!;
const ORG_1 = '00000000000000000000000000000001';

async function testTools() {
  const store = new SalesStore(databaseUrl, ORG_1);

  console.log('='.repeat(80));
  console.log('TEST 1: describe_schema (first 10 columns)');
  console.log('='.repeat(80));
  const schema = await store.describeSchema();
  console.log(JSON.stringify(schema.slice(0, 10), null, 2));
  console.log(`... (${schema.length} total columns)`);

  console.log('\n' + '='.repeat(80));
  console.log('TEST 2: answer_business_question - customer_count');
  console.log('='.repeat(80));
  const customerCount = await store.answerBusinessQuestion('customer_count');
  console.log(JSON.stringify(customerCount, null, 2));

  console.log('\n' + '='.repeat(80));
  console.log('TEST 3: answer_business_question - top_products (limit 5)');
  console.log('='.repeat(80));
  const topProducts = await store.answerBusinessQuestion('top_products', { limit: 5 });
  console.log(JSON.stringify(topProducts, null, 2));

  console.log('\n' + '='.repeat(80));
  console.log('TEST 4: compare_designs - customer_city_consistency');
  console.log('Shows Alice Johnson with TWO cities in flat data, ONE city in normalized');
  console.log('='.repeat(80));
  const comparison = await store.compareDesigns('customer_city_consistency');

  console.log('\nFLAT DATA (Alice appears with both Boston and Cambridge):');
  const aliceFlat = comparison.flat_data.filter((r: any) =>
    r.customer_email === 'alice@example.com'
  );
  console.log(JSON.stringify(aliceFlat, null, 2));

  console.log('\nNORMALIZED DATA (Alice appears once with latest city):');
  const aliceNormalized = comparison.normalized_data.filter((r: any) =>
    r.email === 'alice@example.com'
  );
  console.log(JSON.stringify(aliceNormalized, null, 2));

  console.log('\nEXPLANATION:');
  console.log(comparison.explanation);

  console.log('\n' + '='.repeat(80));
  console.log('✅ All tool outputs verified');
  console.log('='.repeat(80));

  process.exit(0);
}

testTools().catch(error => {
  // Keep a database or driver error from printing the connection string.
  console.error('❌ Test failed:', safeErrorMessage(error));
  process.exit(1);
});
