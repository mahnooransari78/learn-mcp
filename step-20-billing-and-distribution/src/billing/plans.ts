// The three plans Stockroom sells, kept in one place so the Stripe setup script, the
// Checkout tool and (in the next step) the per-call plan check all read the same values.
//
// Prices are in whole US dollars per month; Stripe wants cents, and scripts/setup-stripe.ts
// converts them. `priceLookupKey` is the stable key the server uses to find the Price in
// Stripe, so no price IDs need to be copied into the Worker's configuration. The monthly
// tool-call limits are stored here now and enforced once usage counting is added.

export const PLAN_IDS = ["starter", "growth", "scale"] as const;
export type PlanId = (typeof PLAN_IDS)[number];

export interface PlanDefinition {
  id: PlanId;
  name: string;
  priceUsd: number;
  monthlyToolCalls: number;
  priceLookupKey: string;
  summary: string;
}

export const DEFAULT_PLAN_ID: PlanId = "starter";

export const PLANS: Record<PlanId, PlanDefinition> = {
  starter: {
    id: "starter",
    name: "Starter",
    priceUsd: 29,
    monthlyToolCalls: 2_000,
    priceLookupKey: "stockroom-starter-monthly",
    summary: "For one small distributor getting started with the sales assistant.",
  },
  growth: {
    id: "growth",
    name: "Growth",
    priceUsd: 99,
    monthlyToolCalls: 10_000,
    priceLookupKey: "stockroom-growth-monthly",
    summary: "For a busy sales team running regular reports and imports.",
  },
  scale: {
    id: "scale",
    name: "Scale",
    priceUsd: 299,
    monthlyToolCalls: 50_000,
    priceLookupKey: "stockroom-scale-monthly",
    summary: "For a larger distributor with heavy reporting and search usage.",
  },
};

export function isPlanId(value: unknown): value is PlanId {
  return typeof value === "string" && (PLAN_IDS as readonly string[]).includes(value);
}

export function planById(id: PlanId): PlanDefinition {
  return PLANS[id];
}

export function planByLookupKey(lookupKey: string): PlanDefinition | undefined {
  return PLAN_IDS.map((id) => PLANS[id]).find((plan) => plan.priceLookupKey === lookupKey);
}
