import { expect, test } from "vitest";
import { listTools } from "./helpers";

// A smoke test for the three sales report tools: they exist on the real server, they take no
// company or user argument (the auth-gate suite checks that for every tool), and their
// annotations tell the model the truth. A wrong hint is not cosmetic: readOnlyHint=true on
// a tool that starts paid work would let a client call it without asking.

type ToolSummary = {
  name: string;
  inputSchema?: { properties?: Record<string, unknown>; required?: string[] };
  annotations?: Record<string, unknown>;
};

test("the sales report tools are listed with the right annotations", async () => {
  const { body } = await listTools(1);
  const tools = (body?.result as { tools: ToolSummary[] }).tools;

  const start = tools.find((tool) => tool.name === "start_sales_report");
  expect(start, "start_sales_report must be registered").toBeDefined();
  expect(start?.annotations).toMatchObject({
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: false,
  });
  // The year is optional: omitting it means "the latest year with orders".
  expect(Object.keys(start?.inputSchema?.properties ?? {})).toEqual(
    expect.arrayContaining(["year", "start_at"]),
  );
  expect(start?.inputSchema?.required ?? []).toEqual([]);

  const status = tools.find((tool) => tool.name === "get_report_status");
  expect(status, "get_report_status must be registered").toBeDefined();
  expect(status?.annotations).toMatchObject({
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  });
  expect(Object.keys(status?.inputSchema?.properties ?? {})).toEqual(["report_id"]);
  expect(status?.inputSchema?.required).toEqual(["report_id"]);

  const approve = tools.find((tool) => tool.name === "approve_report");
  expect(approve, "approve_report must be registered").toBeDefined();
  // Not destructive: it publishes a report the company already owns, and it cannot delete
  // or overwrite anything. Idempotent because a second approval cannot publish twice.
  expect(approve?.annotations).toMatchObject({
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  });
  // The approver comes from the verified token, never from an argument. The only other
  // argument is the sealed confirmation token a client without elicitation sends back.
  expect(Object.keys(approve?.inputSchema?.properties ?? {})).toEqual([
    "report_id",
    "confirmation_token",
  ]);
  expect(approve?.inputSchema?.required).toEqual(["report_id"]);
});
