import { expect, test } from "vitest";
import { listTools } from "./helpers";

// The fallback for clients without Events support: a normal, read-only tool that returns
// this company's recent events with the nextSteps that act on them. It must be on the real
// server, take no company or user argument, and never look like a write.

type ToolSummary = {
  name: string;
  description?: string;
  inputSchema?: { properties?: Record<string, unknown>; required?: string[] };
  annotations?: Record<string, unknown>;
};

test("list_recent_events is listed as the read-only fallback", async () => {
  const { body } = await listTools(1);
  const tools = (body?.result as { tools: ToolSummary[] }).tools;

  const fallback = tools.find((tool) => tool.name === "list_recent_events");
  expect(fallback, "list_recent_events must be registered").toBeDefined();
  expect(fallback?.annotations).toMatchObject({
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  });

  // The company comes from the verified token, never from the model.
  expect(Object.keys(fallback?.inputSchema?.properties ?? {})).toEqual(["name", "limit"]);
  expect(fallback?.inputSchema?.required ?? []).toEqual([]);

  // The description tells the model what to do with an event, not just what it is.
  expect(fallback?.description).toMatch(/nextSteps/);
  expect(fallback?.description).toMatch(/start_sales_report/);
});
