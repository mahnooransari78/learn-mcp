import { env } from "cloudflare:workers";
import { runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { tenantObjectName } from "../src/tenant";
import { READ_LIMIT } from "../src/user-state/rate-limit";
import { COMPANY_A, directory, rpc } from "./helpers";

// The protocol guard end to end: the same Worker, router, identity lookup and real
// UserState Durable Object as a deployed request. A caller's read window is spent first
// through the object itself, then one protocol request proves the limit is enforced before
// the handler runs. Two registration forms are covered:
//   * resources/read   - registered by the SDK as (method, handler)
//   * events/list      - registered by src/events/register.ts as (method, schemas, handler)

function stateFor(orgId: string, userId: string) {
  return env.USER_STATE.getByName(tenantObjectName({ orgId, userId }));
}

async function spendReadBudget(caller: { org: string; user: string }) {
  const state = stateFor(caller.org, caller.user);
  // Spend the window in one activation instead of 120 round trips from the test isolate,
  // which can exceed the test timeout on a loaded machine. The real request below still
  // goes through the whole Worker and the object's counter.
  const spent = await runInDurableObject(state, async (instance) => {
    let allowed = 0;
    for (let call = 1; call <= READ_LIMIT; call += 1) {
      if ((await instance.consumeRead()).allowed) allowed += 1;
    }
    const denied = await instance.consumeRead();
    return { allowed, denied: denied.allowed };
  });
  expect(spent.allowed).toBe(READ_LIMIT);
  // The next call (the real request) must be the one that is refused.
  expect(spent.denied).toBe(false);
}

describe("protocol rate limits on the real server", () => {
  it("refuses resources/read once the caller's read window is spent", async () => {
    const caller = { user: "user_protocol_resources", org: COMPANY_A };
    directory.add(COMPANY_A, caller.user, "member");
    await spendReadBudget(caller);

    const response = await rpc(
      1,
      "resources/read",
      { uri: "ui://stockroom/sales-chart.html" },
      undefined,
      caller,
    );

    expect(response.body?.error, response.raw).toBeDefined();
    expect(String(response.body?.error?.message)).toContain("Rate limit reached");
  });

  it("refuses events/list once the read window is spent, even on the custom-method path", async () => {
    const caller = { user: "user_protocol_events", org: COMPANY_A };
    directory.add(COMPANY_A, caller.user, "member");
    await spendReadBudget(caller);

    const response = await rpc(1, "events/list", {}, undefined, caller, {
      clientCapabilities: { extensions: { "io.modelcontextprotocol/events": {} } },
    });

    expect(response.body?.error, response.raw).toBeDefined();
    expect(String(response.body?.error?.message)).toContain("Rate limit reached");
  });

  it("still serves a widget to a caller with read budget left", async () => {
    const caller = { user: "user_protocol_fresh", org: COMPANY_A };
    directory.add(COMPANY_A, caller.user, "member");

    const response = await rpc(
      1,
      "resources/read",
      { uri: "ui://stockroom/sales-chart.html" },
      undefined,
      caller,
    );

    expect(response.body?.error, response.raw).toBeUndefined();
    const contents = (response.body?.result as { contents?: Array<{ text?: string }> })?.contents;
    expect(contents?.length).toBeGreaterThan(0);
    expect(contents?.[0]?.text).toContain("<!doctype html>");
  });
});
