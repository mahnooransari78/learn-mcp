import { describe, expect, it } from "vitest";
import { ALICE, callTool, textOf } from "./helpers";

// Large or malformed tool input is refused at the schema, before a handler runs. The limits
// are the ones the tools advertise, so this table is also a check that the advertised cap
// is the cap the runtime enforces. The tools/call family reports a validation failure as an
// `isError` result (the 2025 idiom), never as a normal answer: the handler never gets a
// chance to reach Neon or Better Auth.

const TIMEOUT = 30_000;

const cases: Array<{ name: string; tool: string; args: Record<string, unknown> }> = [
  {
    name: "an audit log limit above 200",
    tool: "list_audit_log",
    args: { limit: 201 },
  },
  {
    name: "an audit log limit of zero",
    tool: "list_audit_log",
    args: { limit: 0 },
  },
  {
    name: "a non-integer audit log limit",
    tool: "list_audit_log",
    args: { limit: 1.5 },
  },
  {
    name: "an invitation email that is not an email",
    tool: "invite_member",
    args: { email: "not-an-email", role: "staff" },
  },
  {
    name: "an invitation email longer than 320 characters",
    tool: "invite_member",
    args: { email: `${"a".repeat(315)}@example.com`, role: "staff" },
  },
  {
    name: "an invitation role that is not staff or manager",
    tool: "invite_member",
    args: { email: "person@example.com", role: "admin" },
  },
  {
    name: "a company currency that is not a three-letter code",
    tool: "update_company_settings",
    args: { currency: "US", default_lead_time_days: 5, low_stock_email: null },
  },
  {
    name: "a lead time above 365 days",
    tool: "update_company_settings",
    args: { currency: "USD", default_lead_time_days: 366, low_stock_email: null },
  },
  {
    name: "a low-stock email that is not an email",
    tool: "update_company_settings",
    args: { currency: "USD", default_lead_time_days: 5, low_stock_email: "nope" },
  },
  {
    name: "a confirmation token that is too short to be a sealed token",
    tool: "update_company_settings",
    args: {
      currency: "USD",
      default_lead_time_days: 5,
      low_stock_email: null,
      confirmation_token: "short",
    },
  },
];

describe("oversized or malformed tool input", () => {
  for (const { name, tool, args } of cases) {
    it(`refuses ${name}`, async () => {
      const { status, body, raw } = await callTool(70, tool, args, ALICE);
      expect(status, raw).toBe(200);
      // A validation failure is an error result with the reason and nothing else. No
      // structuredContent means the handler never produced an answer.
      expect(body?.error, raw).toBeUndefined();
      const result = body?.result;
      expect(result?.isError, raw).toBe(true);
      expect(textOf(result), raw).toMatch(/Input validation error/i);
      expect(result?.structuredContent, raw).toBeUndefined();
    }, TIMEOUT);
  }
});
