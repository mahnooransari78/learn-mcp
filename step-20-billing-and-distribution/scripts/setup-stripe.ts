// Creates (or finds) the Stripe test-mode products and monthly prices for the three plans.
//
// Run with:
//
//   npm run stripe:setup
//
// It reads STRIPE_SECRET_KEY from .dev.vars and refuses any key that is not a test-mode key
// (`sk_test_...`). The operation is idempotent: each plan's Price is found by its stable
// lookup_key, and the Product by the metadata this script writes, so re-running it never
// duplicates products or prices. The server resolves prices by that lookup_key, so nothing
// it prints has to be copied into the repository.
import Stripe from "stripe";
import { PLANS, PLAN_IDS } from "../src/billing/plans";
import { redactSecrets } from "../src/tools/errors";

const key = process.env.STRIPE_SECRET_KEY?.trim();
if (!key) {
  console.error("❌ STRIPE_SECRET_KEY is not set. Add your Stripe test-mode secret key to .dev.vars.");
  process.exit(1);
}
if (!key.startsWith("sk_test_")) {
  console.error("❌ STRIPE_SECRET_KEY must be a Stripe test-mode secret key starting with sk_test_.");
  process.exit(1);
}

const stripe = new Stripe(key);

interface PlanSetupResult {
  planId: string;
  planName: string;
  productId: string;
  priceId: string;
  amountCents: number;
  lookupKey: string;
  createdPrice: boolean;
}

async function ensureProduct(planId: (typeof PLAN_IDS)[number]): Promise<Stripe.Product> {
  const plan = PLANS[planId];
  const products = await stripe.products.list({ active: true, limit: 100 });
  const existing = products.data.find(
    (product) => product.metadata?.app === "stockroom-step-20" && product.metadata?.plan === plan.id,
  );
  if (existing) return existing;

  return stripe.products.create({
    name: `Stockroom ${plan.name}`,
    description: plan.summary,
    metadata: { app: "stockroom-step-20", plan: plan.id },
  });
}

async function ensureMonthlyPrice(
  planId: (typeof PLAN_IDS)[number],
  productId: string,
): Promise<{ price: Stripe.Price; created: boolean }> {
  const plan = PLANS[planId];
  const existing = await stripe.prices.list({
    lookup_keys: [plan.priceLookupKey],
    limit: 1,
  });
  if (existing.data[0]) {
    return { price: existing.data[0], created: false };
  }

  const price = await stripe.prices.create({
    product: productId,
    currency: "usd",
    unit_amount: plan.priceUsd * 100,
    recurring: { interval: "month" },
    lookup_key: plan.priceLookupKey,
    nickname: `${plan.name} monthly`,
    metadata: { app: "stockroom-step-20", plan: plan.id },
  });
  return { price, created: true };
}

async function main(): Promise<void> {
  console.log("🔄 Preparing Stripe test-mode products and prices...\n");

  const results: PlanSetupResult[] = [];
  for (const planId of PLAN_IDS) {
    const plan = PLANS[planId];
    let price = (
      await stripe.prices.list({ lookup_keys: [plan.priceLookupKey], limit: 1 })
    ).data[0];
    let createdPrice = false;
    let productId: string;

    if (price) {
      productId = typeof price.product === "string" ? price.product : price.product.id;
    } else {
      const product = await ensureProduct(planId);
      productId = product.id;
      const created = await ensureMonthlyPrice(planId, product.id);
      price = created.price;
      createdPrice = created.created;
    }

    const expectedCents = plan.priceUsd * 100;
    if (price.unit_amount !== expectedCents || price.currency !== "usd") {
      console.warn(
        `⚠️  ${plan.name}: existing price ${price.id} is ${price.currency} ` +
          `${price.unit_amount ?? "?"} cents, expected usd ${expectedCents} cents. ` +
          "Update the price in Stripe or adjust src/billing/plans.ts.",
      );
    }

    results.push({
      planId: plan.id,
      planName: plan.name,
      productId,
      priceId: price.id,
      amountCents: expectedCents,
      lookupKey: plan.priceLookupKey,
      createdPrice,
    });
  }

  console.log("✅ Stripe test-mode products and prices are ready:\n");
  for (const result of results) {
    console.log(
      `   ${result.planName.padEnd(7)} $${(result.amountCents / 100).toFixed(0).padStart(3)}/month | ` +
        `product ${result.productId} | price ${result.priceId} (${result.createdPrice ? "created" : "existing"}) ` +
        `| lookup_key ${result.lookupKey}`,
    );
  }
  console.log(
    "\nThe server finds each Price by its lookup_key, so no IDs need to be copied into .dev.vars.\n" +
      "start_plan_checkout creates a Checkout session link for the signed-in company on demand.",
  );
}

main().catch((error) => {
  // Never print the secret key; Stripe errors can include request details, so print only
  // the error class and a bounded message with credential-looking values redacted.
  const message = error instanceof Error ? error.message : "unknown error";
  console.error(`❌ Could not set up Stripe test-mode plans: ${redactSecrets(message)}`);
  process.exitCode = 1;
});
