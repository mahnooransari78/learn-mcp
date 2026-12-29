import { env } from "cloudflare:workers";
import { runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { tenantObjectName } from "../src/tenant";
import { READ_LIMIT, WRITE_LIMIT } from "../src/user-state/rate-limit";
import { callTool, directory, textOf, toolResult } from "./helpers";

// The monthly plan allowance is charged only for calls the per-minute limits allow.
// A read refused by the 120/minute window or a write refused by the 20/minute window
// must leave the company's monthly Durable Object counter untouched.

type MonthlyCounter = { period: string; count: number };

function userStateFor(orgId: string, userId: string) {
  return env.USER_STATE.getByName(tenantObjectName({ orgId, userId }));
}

async function monthlyCount(orgId: string): Promise<number> {
  return runInDurableObject(
    env.USER_STATE.getByName(`org:${orgId}`),
    async (_instance, state) =>
      (await state.storage.get<MonthlyCounter>("monthly-tool-calls"))?.count ?? 0,
  );
}

describe("per-minute refusals never spend monthly quota", () => {
  it("does not charge the monthly counter for a read refused by the read limit", async () => {
    const org = "org_monthly_read_limit";
    const user = "user_monthly_read_limit";
    const caller = { user, org };
    directory.add(org, user, "member");

    const userState = userStateFor(org, user);
    const spent = await runInDurableObject(userState, async (instance) => {
      let allowed = 0;
      for (let call = 1; call <= READ_LIMIT; call += 1) {
        if ((await instance.consumeRead()).allowed) allowed += 1;
      }
      const denied = await instance.consumeRead();
      return { allowed, denied: denied.allowed };
    });
    expect(spent.allowed).toBe(READ_LIMIT);
    expect(spent.denied).toBe(false);

    const response = await callTool(1, "get_company_settings", {}, caller);
    expect(response.body?.error, response.raw).toBeUndefined();
    const result = toolResult(response.body);
    expect(result?.isError, response.raw).toBe(true);
    expect(textOf(result)).toMatch(/Rate limit reached/);
    expect(textOf(result)).toMatch(/120 read calls per minute/);
    expect(await monthlyCount(org)).toBe(0);
  });

  it("counts twenty simultaneous tool calls one at a time without passing the limit", async () => {
    const org = "org_monthly_concurrent";
    const nowMs = Date.parse("2026-12-15T12:00:00.000Z");
    const companyState = env.USER_STATE.getByName(`org:${org}`);

    // Twenty calls arrive at once against a limit of five. The Durable Object must count
    // them one at a time: exactly five allowed, the stored count five, never more.
    const results = await Promise.all(
      Array.from({ length: 20 }, () => companyState.consumeMonthlyToolCall(5, nowMs)),
    );

    const allowed = results.filter((result) => result.allowed);
    expect(allowed).toHaveLength(5);
    expect(allowed.map((result) => result.used).sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5]);
    expect(results.filter((result) => !result.allowed)).toHaveLength(15);
    expect(await monthlyCount(org)).toBe(5);
  });

  it("does not charge the monthly counter for a write refused by the write limit", async () => {
    const org = "org_monthly_write_limit";
    const user = "user_monthly_write_limit";
    const caller = { user, org };
    directory.add(org, user, "member");

    // One allowed write spends one monthly call (and one write-window slot).
    const first = await callTool(1, "add_to_draft", { source_ref: "PO-MONTHLY-1" }, caller);
    expect(first.body?.error, first.raw).toBeUndefined();
    expect(toolResult(first.body)?.isError, first.raw).not.toBe(true);
    expect(await monthlyCount(org)).toBe(1);

    // Fill the remaining write-window slots directly in the user's object, then make the
    // next write through the real tool path. It is refused by the 20/minute write limit.
    const userState = userStateFor(org, user);
    const filled = await runInDurableObject(userState, async (instance) => {
      let allowed = 0;
      for (let call = 2; call <= WRITE_LIMIT; call += 1) {
        if ((await instance.consumeWrite()).allowed) allowed += 1;
      }
      return allowed;
    });
    expect(filled).toBe(WRITE_LIMIT - 1);

    const denied = await callTool(2, "add_to_draft", { source_ref: "PO-MONTHLY-2" }, caller);
    expect(denied.body?.error, denied.raw).toBeUndefined();
    const result = toolResult(denied.body);
    expect(result?.isError, denied.raw).toBe(true);
    expect(textOf(result)).toMatch(/Rate limit reached/);
    expect(textOf(result)).toMatch(/20 write calls per minute/);

    // The refused write must not have spent a second monthly call.
    expect(await monthlyCount(org)).toBe(1);
  });
});
