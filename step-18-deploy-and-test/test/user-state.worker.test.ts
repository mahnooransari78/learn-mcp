import { env } from "cloudflare:workers";
import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import { tenantObjectName } from "../src/tenant";
import { DRAFT_TTL_MS, type Draft, type NewDraftLine } from "../src/user-state/draft";
import { COMPANY_A, callTool, directory, textOf, toolResult } from "./helpers";

// These tests run inside workerd against the real UserState class and its storage, so
// they exercise the object, the alarm and the tool wiring rather than only the pure rules.

function stateFor(orgId: string, userId: string) {
  return env.USER_STATE.getByName(tenantObjectName({ orgId, userId }));
}

function line(quantity = 1): NewDraftLine {
  return {
    product_id: "product_1",
    product_name: "Widget",
    unit_price: "10.00",
    quantity,
  };
}

function draft(updatedAt: number): Draft {
  return {
    customer_id: "customer_1",
    customer_name: "Acme",
    order_date: "2026-12-08",
    source_ref: "PO-1",
    items: [
      {
        product_id: "product_1",
        product_name: "Widget",
        unit_price: "10.00",
        quantity: 2,
      },
    ],
    updatedAt,
  };
}

describe("UserState rate limiting", () => {
  it("allows 20 writes and rejects the 21st for one user in one company", async () => {
    const stub = stateFor("org_rate", "user_limited");

    for (let call = 1; call <= 20; call += 1) {
      expect((await stub.consumeWrite()).allowed, `write ${call}`).toBe(true);
    }

    const denied = await stub.consumeWrite();
    expect(denied.allowed).toBe(false);
    if (denied.allowed) return;
    expect(denied.limit).toBe(20);
    expect(denied.retryAfterMs).toBeGreaterThan(0);

    // A denied call is not recorded, so it cannot extend the user's wait.
    const stored = await runInDurableObject(stub, async (_instance, state) =>
      state.storage.get<number[]>("write-limit"),
    );
    expect(stored).toHaveLength(20);
  });

  it("gives another user and another company their own budget", async () => {
    const limited = stateFor("org_rate", "user_shared");
    for (let call = 1; call <= 20; call += 1) {
      await limited.consumeWrite();
    }
    expect((await limited.consumeWrite()).allowed).toBe(false);

    expect((await stateFor("org_rate", "user_colleague").consumeWrite()).allowed).toBe(true);
    expect((await stateFor("org_rate_other", "user_shared").consumeWrite()).allowed).toBe(true);
  });

  it("rejects the 21st write tool call and leaves the draft unchanged", async () => {
    // This goes through the app, the tool handler and the Durable Object, so it proves
    // the limiter is enforced on the real write path, not only in the object method.
    const caller = { user: "user_tool_limit", org: COMPANY_A };
    directory.add(COMPANY_A, caller.user, "member");

    for (let call = 1; call <= 20; call += 1) {
      // A header-only add needs no database lookup, so this exercises the draft write.
      const response = await callTool(call, "add_to_draft", { source_ref: `PO-${call}` }, caller);
      expect(response.body?.error, response.raw).toBeUndefined();
      expect(toolResult(response.body)?.isError, response.raw).not.toBe(true);
    }

    const before = await stateFor(COMPANY_A, caller.user).getDraft();
    expect(before?.source_ref).toBe("PO-20");

    const denied = await callTool(21, "add_to_draft", { source_ref: "PO-denied" }, caller);
    const result = toolResult(denied.body);
    expect(denied.body?.error, denied.raw).toBeUndefined();
    expect(result?.isError, denied.raw).toBe(true);
    expect(textOf(result)).toContain("Rate limit reached");

    // The rejected call must not reach the Durable Object, so the draft is untouched.
    const after = await stateFor(COMPANY_A, caller.user).getDraft();
    expect(after?.source_ref).toBe("PO-20");
    expect(after?.updatedAt).toBe(before?.updatedAt);
  });
});

describe("UserState isolation", () => {
  it("keeps drafts apart by user and by company", async () => {
    const sharedUser = "user_shared_draft";
    const alpha = stateFor("org_drafts_a", sharedUser);
    const colleague = stateFor("org_drafts_a", "user_colleague");
    const otherCompany = stateFor("org_drafts_b", sharedUser);

    const added = await alpha.addItems([line()], { source_ref: "PO-A" });
    expect(added.ok).toBe(true);

    expect(await alpha.getDraft()).not.toBeNull();
    expect(await colleague.getDraft()).toBeNull();
    expect(await otherCompany.getDraft()).toBeNull();
  });
});

describe("UserState draft expiry", () => {
  it("deletes a draft more than 24 hours old when the alarm runs", async () => {
    const stub = stateFor("org_alarm", "user_expired");
    const old = draft(Date.now() - DRAFT_TTL_MS - 1_000);

    await runInDurableObject(stub, async (_instance, state) => {
      await state.storage.put("draft", old);
      // The runner executes any scheduled alarm, so a future time keeps it pending.
      await state.storage.setAlarm(Date.now() + 60_000);
    });

    expect(await runDurableObjectAlarm(stub)).toBe(true);
    expect(await stub.getDraft()).toBeNull();
  });

  it("re-arms the alarm when a later write moved the deadline", async () => {
    const stub = stateFor("org_alarm", "user_rescheduled");
    const fresh = draft(Date.now() - 1_000);
    const deadline = fresh.updatedAt + DRAFT_TTL_MS;

    await runInDurableObject(stub, async (_instance, state) => {
      await state.storage.put("draft", fresh);
      await state.storage.setAlarm(Date.now() + 60_000);
    });

    expect(await runDurableObjectAlarm(stub)).toBe(true);
    const alarm = await runInDurableObject(stub, async (_instance, state) =>
      state.storage.getAlarm(),
    );
    expect(alarm).toBe(deadline);
    expect(await stub.getDraft()).not.toBeNull();
  });

  it("does not serve an expired draft whose alarm was lost", async () => {
    const stub = stateFor("org_alarm", "user_lost_alarm");
    const old = draft(Date.now() - DRAFT_TTL_MS - 1_000);

    await runInDurableObject(stub, async (_instance, state) => {
      await state.storage.put("draft", old);
    });

    // The read is the safety net: no alarm is needed to stop a stale draft being served.
    expect(await stub.getDraft()).toBeNull();
    const alarm = await runInDurableObject(stub, async (_instance, state) =>
      state.storage.getAlarm(),
    );
    expect(alarm).toBeNull();
  });

  it("keeps a saved draft when scheduling the expiry alarm fails", async () => {
    const stub = stateFor("org_alarm", "user_alarm_failure");
    let alarmAttempts = 0;

    const result = await runInDurableObject(stub, async (instance, state) => {
      const spy = vi.spyOn(state.storage, "setAlarm").mockImplementation(async () => {
        alarmAttempts += 1;
        throw new Error("alarm storage unavailable");
      });
      try {
        return await instance.addItems([line()], { source_ref: "PO-2" });
      } finally {
        spy.mockRestore();
      }
    });

    // The draft was saved before the alarm call, so the tool must report success. An error
    // here would invite the user to retry and add the same line twice.
    expect(alarmAttempts).toBe(1);
    expect(result.ok).toBe(true);
    expect(await stub.getDraft()).not.toBeNull();
  });
});
