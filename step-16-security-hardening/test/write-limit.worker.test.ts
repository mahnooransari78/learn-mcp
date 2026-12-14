import { env } from "cloudflare:workers";
import { runInDurableObject } from "cloudflare:test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { tenantObjectName } from "../src/tenant";
import { WRITE_LIMIT, WRITE_WINDOW_MS } from "../src/user-state/rate-limit";
import { enforceWriteLimit } from "../src/tools/write-limit.js";
import { COMPANY_A, COMPANY_B, callTool, directory, textOf, toolResult } from "./helpers";

// The write limiter end to end: 21 back-to-back add_to_draft calls through the real tool
// handler into the real UserState Durable Object, one quota per user, a window that
// reopens 60 seconds later, and a Durable Object failure that blocks the write.

function stateFor(orgId: string, userId: string) {
  return env.USER_STATE.getByName(tenantObjectName({ orgId, userId }));
}

function storedWrites(orgId: string, userId: string) {
  return runInDurableObject(stateFor(orgId, userId), (_instance, state) =>
    state.storage.get<number[]>("write-limit"),
  );
}

describe("write limit on the real add_to_draft path", () => {
  it("accepts calls 1-20 fired back-to-back and rejects call 21", async () => {
    const caller = { user: "user_burst", org: COMPANY_A };
    directory.add(COMPANY_A, caller.user, "member");

    // No delay between calls: they all land inside one 60-second window, which is the
    // only situation in which the limiter can deny anything.
    for (let call = 1; call <= WRITE_LIMIT; call += 1) {
      const response = await callTool(call, "add_to_draft", { source_ref: `PO-${call}` }, caller);
      expect(response.body?.error, response.raw).toBeUndefined();
      expect(toolResult(response.body)?.isError, `call ${call} must be accepted`).not.toBe(true);
    }

    const denied = await callTool(WRITE_LIMIT + 1, "add_to_draft", { source_ref: "PO-21" }, caller);
    expect(denied.body?.error, denied.raw).toBeUndefined();
    const result = toolResult(denied.body);
    expect(result?.isError, "call 21 must be rejected").toBe(true);
    expect(textOf(result)).toContain("Rate limit reached");

    // Exactly 20 timestamps are stored: a rejected call is not recorded, so it cannot
    // extend the wait for the next allowed call.
    expect(await storedWrites(COMPANY_A, caller.user)).toHaveLength(WRITE_LIMIT);
  });

  it("gives two different users their own quota", async () => {
    const first = { user: "user_quota_first", org: COMPANY_A };
    const second = { user: "user_quota_second", org: COMPANY_A };
    const otherCompany = { user: "user_quota_first", org: COMPANY_B };
    for (const caller of [first, second, otherCompany]) directory.add(caller.org, caller.user, "member");

    const firstState = stateFor(first.org, first.user);
    for (let call = 1; call <= WRITE_LIMIT; call += 1) {
      expect((await firstState.consumeWrite()).allowed, `call ${call}`).toBe(true);
    }
    expect((await firstState.consumeWrite()).allowed).toBe(false);

    // The second user's own object still has a full minute of writes left...
    const secondCall = await stateFor(second.org, second.user).consumeWrite();
    expect(secondCall.allowed).toBe(true);
    if (secondCall.allowed) expect(secondCall.remaining).toBe(WRITE_LIMIT - 1);

    // ...so their add_to_draft goes through while the first user is still blocked.
    const blocked = await callTool(1, "add_to_draft", { source_ref: "PO-blocked" }, first);
    expect(toolResult(blocked.body)?.isError, blocked.raw).toBe(true);

    const allowed = await callTool(2, "add_to_draft", { source_ref: "PO-allowed" }, second);
    expect(toolResult(allowed.body)?.isError, allowed.raw).not.toBe(true);

    // The same person in another company is a different quota as well.
    const elsewhere = await stateFor(otherCompany.org, otherCompany.user).consumeWrite();
    expect(elsewhere.allowed).toBe(true);
    if (elsewhere.allowed) expect(elsewhere.remaining).toBe(WRITE_LIMIT - 1);
  });

  it("reopens the window 60 seconds after the oldest call", async () => {
    const caller = { user: "user_window", org: COMPANY_A };
    directory.add(COMPANY_A, caller.user, "member");
    const stub = stateFor(caller.org, caller.user);

    for (let call = 1; call <= WRITE_LIMIT; call += 1) {
      expect((await stub.consumeWrite()).allowed, `call ${call}`).toBe(true);
    }
    expect((await stub.consumeWrite()).allowed).toBe(false);

    // Advance the clock by a full window. The Durable Object reads Date.now() when it
    // decides, so moving the test clock forward is what an idle minute looks like to it.
    const now = Date.now();
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(now + WRITE_WINDOW_MS);
      const inside = await runInDurableObject(stub, () => Date.now());
      expect(inside, "the Durable Object must see the advanced clock").toBe(now + WRITE_WINDOW_MS);

      // Every earlier call has left the window, so the quota is whole again.
      const reopened = await stub.consumeWrite();
      expect(reopened.allowed).toBe(true);
      if (reopened.allowed) expect(reopened.remaining).toBe(WRITE_LIMIT - 1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("rejects the write when the Durable Object cannot answer", async () => {
    const caller = { user: "user_do_failure", org: COMPANY_A };
    directory.add(COMPANY_A, caller.user, "member");
    const stub = stateFor(caller.org, caller.user);

    const limited = await runInDurableObject(stub, async (instance, state) => {
      const spy = vi.spyOn(state.storage, "get").mockImplementation(async () => {
        throw new Error("Durable Object storage unavailable");
      });
      try {
        // The real consumeWrite(), the one add_to_draft calls, fails mid-flight.
        return await enforceWriteLimit("add_to_draft", () => instance.consumeWrite());
      } finally {
        spy.mockRestore();
      }
    });

    // Fail closed: the tool returns an error instead of running the write.
    expect(limited).toBeTruthy();
    expect(limited?.isError).toBe(true);
    expect(textOf(limited)).toMatch(/nothing was changed/);

    // And no quota was consumed by the failed attempt.
    expect(await storedWrites(caller.org, caller.user)).toBeUndefined();
  });
});

afterEach(() => {
  vi.useRealTimers();
});
