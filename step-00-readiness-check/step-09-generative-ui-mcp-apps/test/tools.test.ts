import { describe, expect, it } from "vitest";
import {
  type JsonRpcResponse,
  type ToolListing,
  callTool,
  listTools,
  noteOf,
  textOf,
  toolResult,
  uniqueAccount,
} from "./helpers";

// Cold start of the Worker can be slow on the first request in a file.
const TIMEOUT = 30_000;

// Invalid input must come back as something the model can read, never as a crash.
// Depending on the SDK it arrives as a tool result with isError, or as a JSON-RPC error.
// Either way it must NOT be a success, and it must carry a message.
function failureMessage(body: JsonRpcResponse | undefined): string {
  const result = toolResult(body);
  if (body?.error) return body.error.message;
  expect(result?.isError, JSON.stringify(body)).toBe(true);
  return textOf(result);
}

describe("tool definitions", () => {
  it("lists exactly the four notes tools and the admin-only members tool, each fully described and annotated", async () => {
    const { status, raw, body } = await listTools(1);
    expect(status, raw).toBe(200);
    const tools = (body?.result as { tools: ToolListing[] }).tools;

    // The deliberately bad tool in src/examples is never registered.
    expect(tools.map((t) => t.name).sort(), raw).toEqual([
      "create_note",
      "delete_note",
      "get_note",
      "list_company_members",
      "list_notes",
    ]);

    const expected: Record<string, { readOnlyHint: boolean; destructiveHint: boolean }> = {
      list_notes: { readOnlyHint: true, destructiveHint: false },
      get_note: { readOnlyHint: true, destructiveHint: false },
      create_note: { readOnlyHint: false, destructiveHint: false },
      delete_note: { readOnlyHint: false, destructiveHint: true },
      list_company_members: { readOnlyHint: true, destructiveHint: false },
    };
    for (const tool of tools) {
      expect(tool.name.length, tool.name).toBeLessThanOrEqual(64);
      expect(tool.title ?? tool.annotations?.title, tool.name).toBeTruthy();
      expect(tool.description?.length ?? 0, tool.name).toBeGreaterThan(40);
      expect(tool.outputSchema, tool.name).toBeDefined();
      expect(tool.annotations?.readOnlyHint, tool.name).toBe(expected[tool.name].readOnlyHint);
      expect(tool.annotations?.destructiveHint, tool.name).toBe(expected[tool.name].destructiveHint);
    }
  }, TIMEOUT);
});

describe("notes tools", () => {
  it("creates a note and reads it back in a separate request", async () => {
    const account = uniqueAccount("Karachi Foods");
    const created = await callTool(1, "create_note", {
      account,
      text: "Called Ali, wants a price list on Friday",
      category: "call",
    });
    const createdResult = toolResult(created.body);
    expect(createdResult?.isError, created.raw).not.toBe(true);
    const note = noteOf(createdResult);
    expect(note.id, created.raw).toMatch(/^note_[a-z0-9]{12}$/);
    expect(textOf(createdResult)).toContain(note.id);

    const fetched = await callTool(2, "get_note", { id: note.id });
    const fetchedResult = toolResult(fetched.body);
    expect(fetchedResult?.isError, fetched.raw).not.toBe(true);
    expect(noteOf(fetchedResult)).toEqual(note);
    expect(textOf(fetchedResult)).toContain("Called Ali, wants a price list on Friday");
  }, TIMEOUT);

  it("defaults the category to other and trims whitespace", async () => {
    const account = uniqueAccount("Defaults");
    const created = await callTool(1, "create_note", { account: `  ${account}  `, text: "  hello  " });
    const note = noteOf(toolResult(created.body));
    expect(note.category, created.raw).toBe("other");
    expect(note.account).toBe(account);
    expect(note.text).toBe("hello");
  }, TIMEOUT);

  it("lists newest first, filters by account and category, and reports truncation", async () => {
    const account = uniqueAccount("Lister");
    const other = uniqueAccount("Other");
    // Small pauses so the creation times differ.
    const pause = () => new Promise((resolve) => setTimeout(resolve, 15));
    await callTool(1, "create_note", { account, text: "first", category: "call" });
    await pause();
    await callTool(2, "create_note", { account, text: "second", category: "meeting" });
    await pause();
    await callTool(3, "create_note", { account, text: "third", category: "call" });
    await callTool(4, "create_note", { account: other, text: "not mine", category: "call" });

    type Listing = { notes: { account: string; category: string; createdAt: string }[]; returned: number; total: number; truncated: boolean };
    const list = async (args: Record<string, unknown>) => {
      const r = await callTool(10, "list_notes", args);
      expect(toolResult(r.body)?.isError, r.raw).not.toBe(true);
      return toolResult(r.body)?.structuredContent as Listing;
    };

    const all = await list({ account });
    expect(all.total).toBe(3);
    expect(all.truncated).toBe(false);
    expect(all.notes.every((n) => n.account === account)).toBe(true);
    const times = all.notes.map((n) => n.createdAt);
    expect(times).toEqual([...times].sort().reverse()); // newest first

    // The account filter ignores upper and lower case.
    expect((await list({ account: account.toUpperCase() })).total).toBe(3);

    const calls = await list({ account, category: "call" });
    expect(calls.total).toBe(2);

    const capped = await list({ account, limit: 2 });
    expect(capped.returned).toBe(2);
    expect(capped.total).toBe(3);
    expect(capped.truncated).toBe(true);

    // No match is an ordinary answer, not an error.
    const none = await callTool(11, "list_notes", { account: uniqueAccount("Nobody") });
    expect(toolResult(none.body)?.isError, none.raw).not.toBe(true);
    expect(textOf(toolResult(none.body))).toContain("No notes");
  }, TIMEOUT);

  it("deletes a note, and a second delete or a get says what to do next", async () => {
    const created = await callTool(1, "create_note", { account: uniqueAccount("Deleter"), text: "temporary" });
    const { id } = noteOf(toolResult(created.body));

    const deleted = await callTool(2, "delete_note", { id });
    expect(toolResult(deleted.body)?.isError, deleted.raw).not.toBe(true);
    expect(toolResult(deleted.body)?.structuredContent).toEqual({ deleted: true, id });

    const gone = await callTool(3, "get_note", { id });
    expect(toolResult(gone.body)?.isError, gone.raw).toBe(true);
    expect(textOf(toolResult(gone.body))).toContain("list_notes");

    const again = await callTool(4, "delete_note", { id });
    expect(toolResult(again.body)?.isError, again.raw).toBe(true);
    expect(textOf(toolResult(again.body))).toContain("list_notes");
  }, TIMEOUT);

  it("returns a readable error, not a success, for invalid input", async () => {
    const account = uniqueAccount("Invalid");
    const cases: [string, Record<string, unknown>][] = [
      ["create_note", { account, text: "" }],
      ["create_note", { account, text: "x".repeat(2001) }],
      ["create_note", { account, text: "ok", category: "urgent" }],
      ["create_note", { account: "   ", text: "ok" }],
      ["list_notes", { limit: 0 }],
      ["list_notes", { limit: 51 }],
      ["get_note", { id: "abc" }],
      ["delete_note", { id: "NOTE_UPPERCASE00" }],
    ];
    for (const [index, [tool, args]] of cases.entries()) {
      const { raw, body } = await callTool(index + 1, tool, args);
      const message = failureMessage(body);
      expect(message.length, `${tool} ${JSON.stringify(args)} -> ${raw}`).toBeGreaterThan(10);
    }

    // For a bad id, the message points at the format and the tool that finds valid ids.
    const badId = await callTool(50, "get_note", { id: "abc" });
    expect(failureMessage(badId.body)).toContain("note_");
  }, TIMEOUT);
});
