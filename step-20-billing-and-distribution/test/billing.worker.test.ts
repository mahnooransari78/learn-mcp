import { describe, expect, it } from "vitest";
import { ALICE, BOB, callTool, testApp, textOf, toolResult } from "./helpers";

// Step 20 billing wiring, run in the real Workers runtime offline:
//   * the member refusal happens over HTTP before Stripe or Neon is touched;
//   * the Stripe webhook route is outside the OAuth guard, accepts only POST, and rejects
//     a missing or invalid signature with 400;
//   * the plans pages the Checkout success/cancel URLs point at are served.

const TIMEOUT = 60_000;

describe("billing wiring in the Worker", () => {
  it("refuses a member's upgrade before Stripe or the database is called", async () => {
    const { body } = await callTool(1, "start_plan_checkout", { plan: "growth" }, BOB);
    const result = toolResult(body);
    expect(result?.isError, JSON.stringify(body)).toBe(true);
    expect(textOf(result)).toMatch(/403/);
    expect(textOf(result)).toMatch(/owner or admin/i);
  }, TIMEOUT);

  it("keeps the Stripe webhook outside the token guard and requires a valid signature", async () => {
    const send = testApp();

    const missing = await send(
      new Request("http://localhost/stripe/webhook", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: "evt_test_unsigned" }),
      }),
    );
    expect(missing.status).toBe(400);
    expect(await missing.json()).toMatchObject({ error: "invalid_signature" });

    const invalid = await send(
      new Request("http://localhost/stripe/webhook", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "stripe-signature": "t=1,v1=not-a-valid-signature",
        },
        body: JSON.stringify({ id: "evt_test_bad_signature" }),
      }),
    );
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toMatchObject({ error: "invalid_signature" });

    const wrongMethod = await send(new Request("http://localhost/stripe/webhook"));
    expect(wrongMethod.status).toBe(405);
    expect(wrongMethod.headers.get("allow")).toBe("POST");
  }, TIMEOUT);

  it("serves the Checkout success and cancel pages", async () => {
    const send = testApp();
    for (const path of ["/billing/success", "/billing/cancel"]) {
      const response = await send(new Request(`http://localhost${path}`));
      expect(response.status, path).toBe(200);
      expect(await response.text()).toContain("<!doctype html>");
    }
  }, TIMEOUT);
});
