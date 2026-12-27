import { env } from "cloudflare:workers";
import { runInDurableObject } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { RATE_LIMIT_PREFIX } from "../src/tools/write-limit";
import { tenantObjectName } from "../src/tenant";
import { READ_LIMIT } from "../src/user-state/rate-limit";
import { COMPANY_A, COMPANY_B, callTool, directory, listTools, textOf, toolResult } from "./helpers";

// Calling the real server over MCP as several people, and proving that the answer depends
// only on the verified token.
//
// These run with no database, so they cover the per-user and per-company surfaces that are
// decided inside the Worker: the UserState Durable Object (drafts and rate counters), the
// company directory, and the token's company claim. Database-backed isolation (row-level
// security, cross-company reads) is proved in tests/tenancy/cross-tenant.test.ts and
// test/rls-matrix.test.ts against real Neon branches.

const DRAFTER = { user: "user_iso_drafter", org: COMPANY_A };
const COLLEAGUE = { user: "user_iso_colleague", org: COMPANY_A };
const MULTI = { user: "user_iso_multi", org: COMPANY_A }; // belongs to A and B
const ADMIN_B = { user: "user_iso_admin_b", org: COMPANY_B };
const LIMITED = { user: "user_iso_limited", org: COMPANY_A };

beforeAll(() => {
  directory.add(COMPANY_A, DRAFTER.user, "member", "Dana Drafter", "dana@company-a.example");
  directory.add(COMPANY_A, COLLEAGUE.user, "member", "Cole Colleague", "cole@company-a.example");
  directory.add(COMPANY_A, MULTI.user, "member");
  directory.add(COMPANY_B, MULTI.user, "member");
  directory.add(COMPANY_B, ADMIN_B.user, "admin", "Bea Admin", "bea@company-b.example");
  directory.add(COMPANY_A, LIMITED.user, "member");
});

function structured(body: unknown): Record<string, any> {
  return (toolResult(body)?.structuredContent ?? {}) as Record<string, any>;
}

describe("drafts belong to one person in one company", () => {
  it("shows a draft to its owner and to no one else", async () => {
    const added = await callTool(1, "add_to_draft", { source_ref: "PO-ISO-ALICE" }, DRAFTER);
    expect(added.body?.error, added.raw).toBeUndefined();
    expect(toolResult(added.body)?.isError, added.raw).not.toBe(true);

    const owner = await callTool(2, "view_draft", {}, DRAFTER);
    expect(structured(owner.body).draft?.source_ref, owner.raw).toBe("PO-ISO-ALICE");

    // A colleague in the SAME company has their own Durable Object and an empty draft.
    const colleague = await callTool(3, "view_draft", {}, COLLEAGUE);
    expect(colleague.body?.error, colleague.raw).toBeUndefined();
    expect(structured(colleague.body).draft, colleague.raw).toBeNull();
    expect(textOf(toolResult(colleague.body))).toMatch(/No draft yet/);

    // And a person in ANOTHER company, with a Durable Object of their own, sees nothing.
    const otherCompany = await callTool(4, "view_draft", {}, ADMIN_B);
    expect(otherCompany.body?.error, otherCompany.raw).toBeUndefined();
    expect(structured(otherCompany.body).draft).toBeNull();
  });

  it("cannot submit a colleague's draft, and leaves it untouched", async () => {
    // DRAFTER's draft from the previous test is header-only, so neither person's submit
    // touches the business database: COLLEAGUE has no draft at all.
    const before = await callTool(5, "view_draft", {}, DRAFTER);
    const ref = structured(before.body).draft?.source_ref;
    expect(ref).toBe("PO-ISO-ALICE");

    const attempt = await callTool(6, "submit_draft", {}, COLLEAGUE);
    const result = toolResult(attempt.body);
    expect(result?.isError, attempt.raw).toBe(true);
    expect(textOf(result)).toMatch(/There is no draft to submit/);

    // The failed attempt changed nothing for the owner.
    const after = await callTool(7, "view_draft", {}, DRAFTER);
    expect(structured(after.body).draft?.source_ref).toBe(ref);
  });

  it("keeps one person's drafts apart between two companies they belong to", async () => {
    // The same user id in another company is a different tenant and gets a different
    // Durable Object, named from the token's company.
    const addInA = await callTool(8, "add_to_draft", { source_ref: "PO-MULTI-A" }, MULTI);
    expect(toolResult(addInA.body)?.isError, addInA.raw).not.toBe(true);

    const inA = await callTool(9, "view_draft", {}, { user: MULTI.user, org: COMPANY_A });
    expect(structured(inA.body).draft?.source_ref).toBe("PO-MULTI-A");

    const inB = await callTool(10, "view_draft", {}, { user: MULTI.user, org: COMPANY_B });
    expect(inB.body?.error, inB.raw).toBeUndefined();
    expect(structured(inB.body).draft).toBeNull();

    // Ask with a different company claim and the tool cannot be told which draft to show:
    // the company comes from the token, and the tool has no argument for it. An unknown
    // field is either stripped or refused, so no argument can reach another tenant's draft.
    const asB = await callTool(11, "view_draft", { org_id: COMPANY_A }, { user: MULTI.user, org: COMPANY_B });
    expect(structured(asB.body).draft ?? null).toBeNull();
  });

  it("declares no arguments on the tools that answer about the caller", async () => {
    const { body } = await listTools(12, DRAFTER);
    const tools = (body?.result as {
      tools: { name: string; inputSchema?: { properties?: Record<string, unknown> } }[];
    }).tools;
    for (const name of ["view_draft", "list_my_companies", "list_company_members"]) {
      const tool = tools.find((candidate) => candidate.name === name);
      expect(tool, `${name} must be registered`).toBeDefined();
      expect(Object.keys(tool?.inputSchema?.properties ?? {}), name).toEqual([]);
    }
  });
});

describe("company answers come from the token", () => {
  it("tells each person only the company they are connected to and their role there", async () => {
    const adminB = await callTool(20, "list_my_companies", {}, ADMIN_B);
    const b = structured(adminB.body).current_company;
    expect(b?.org_id, adminB.raw).toBe(COMPANY_B);
    expect(b?.role).toBe("admin");

    const memberA = await callTool(21, "list_my_companies", {}, COLLEAGUE);
    const a = structured(memberA.body).current_company;
    expect(a?.org_id).toBe(COMPANY_A);
    expect(a?.role).toBe("member");

    // The same person connected to A then B sees a different current company each time.
    const multiA = await callTool(22, "list_my_companies", {}, { user: MULTI.user, org: COMPANY_A });
    const multiB = await callTool(23, "list_my_companies", {}, { user: MULTI.user, org: COMPANY_B });
    expect(structured(multiA.body).current_company?.org_id).toBe(COMPANY_A);
    expect(structured(multiB.body).current_company?.org_id).toBe(COMPANY_B);
  });

  it("lets a company admin list that company's members and no one else", async () => {
    const listed = await callTool(24, "list_company_members", {}, ADMIN_B);
    const result = toolResult(listed.body);
    expect(result?.isError, listed.raw).not.toBe(true);
    const emails = (structured(listed.body).members as { email: string }[]).map((m) => m.email);
    expect(emails).toContain("bea@company-b.example");
    expect(emails).not.toContain("dana@company-a.example");
    expect(emails).not.toContain("cole@company-a.example");
  });
});

describe("rate limits are counted per person, in their own object", () => {
  it("refuses one user whose read window is spent while a colleague still reads", async () => {
    const stub = env.USER_STATE.getByName(
      tenantObjectName({ orgId: LIMITED.org, userId: LIMITED.user }),
    );

    // Spend the read window in one activation instead of 120 cross-isolate round trips.
    // The real request below still consumes the counter through the tool guard.
    const spent = await runInDurableObject(stub, async (instance) => {
      let allowed = 0;
      for (let call = 1; call <= READ_LIMIT; call += 1) {
        if ((await instance.consumeRead()).allowed) allowed += 1;
      }
      return allowed;
    });
    expect(spent).toBe(READ_LIMIT);

    const denied = await callTool(30, "view_draft", {}, LIMITED);
    const deniedResult = toolResult(denied.body);
    expect(denied.body?.error, denied.raw).toBeUndefined();
    expect(deniedResult?.isError, denied.raw).toBe(true);
    expect(textOf(deniedResult)).toContain(RATE_LIMIT_PREFIX);

    // A different user in the same company has an independent counter and still works.
    const colleague = await callTool(31, "view_draft", {}, COLLEAGUE);
    expect(colleague.body?.error, colleague.raw).toBeUndefined();
    expect(toolResult(colleague.body)?.isError, colleague.raw).not.toBe(true);
  });
});
