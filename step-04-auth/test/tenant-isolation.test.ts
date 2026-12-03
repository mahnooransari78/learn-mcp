import { describe, expect, it } from "vitest";
import {
  ALICE,
  BOB,
  CAROL,
  callTool,
  createNote,
  listResources,
  readResource,
  textOf,
  toolResult,
  uniqueAccount,
} from "./helpers";

const TIMEOUT = 30_000;

// Notes belong to one user in one company. The same note id, asked for by anyone else, must
// look exactly like a note that does not exist, so even its existence is not revealed.
describe("tenant isolation", () => {
  it("does not let a user in the SAME company read, list or delete another user's note", async () => {
    const account = uniqueAccount("PrivateToAlice");
    const note = await createNote(1, account, "Alice's secret price list", "call", ALICE);

    const read = await callTool(2, "get_note", { id: note.id }, BOB);
    expect(toolResult(read.body)?.isError, read.raw).toBe(true);
    expect(read.raw).not.toContain("secret price list");

    const listed = await callTool(3, "list_notes", { account }, BOB);
    const out = toolResult(listed.body)?.structuredContent as { total: number };
    expect(out.total, listed.raw).toBe(0);

    const removed = await callTool(4, "delete_note", { id: note.id }, BOB);
    expect(toolResult(removed.body)?.isError, removed.raw).toBe(true);

    // Alice's note is untouched by Bob's attempt to delete it.
    const still = await callTool(5, "get_note", { id: note.id }, ALICE);
    expect(toolResult(still.body)?.isError, still.raw).not.toBe(true);
  }, TIMEOUT);

  it("does not let a user in ANOTHER company read, list or delete the note", async () => {
    const account = uniqueAccount("PrivateToCompanyA");
    const note = await createNote(10, account, "Company A only", "meeting", ALICE);

    const read = await callTool(11, "get_note", { id: note.id }, CAROL);
    expect(toolResult(read.body)?.isError, read.raw).toBe(true);
    expect(read.raw).not.toContain("Company A only");

    const listed = await callTool(12, "list_notes", { account }, CAROL);
    expect((toolResult(listed.body)?.structuredContent as { total: number }).total).toBe(0);

    const removed = await callTool(13, "delete_note", { id: note.id }, CAROL);
    expect(toolResult(removed.body)?.isError, removed.raw).toBe(true);
  }, TIMEOUT);

  it("gives an unknown note and someone else's note the same answer", async () => {
    const note = await createNote(20, uniqueAccount("SameAnswer"), "Hidden", "other", ALICE);
    const someoneElses = await callTool(21, "get_note", { id: note.id }, BOB);
    const missing = await callTool(22, "get_note", { id: "note_000000000000" }, BOB);
    expect(textOf(toolResult(someoneElses.body)).replaceAll(note.id, "ID")).toBe(
      textOf(toolResult(missing.body)).replaceAll("note_000000000000", "ID"),
    );
  }, TIMEOUT);

  it("keeps each user's notes apart even for the same account name", async () => {
    const account = uniqueAccount("SharedName");
    await createNote(30, account, "From Alice", "call", ALICE);
    await createNote(31, account, "From Bob", "call", BOB);
    await createNote(32, account, "From Carol", "call", CAROL);

    for (const caller of [ALICE, BOB, CAROL]) {
      const listed = await callTool(33, "list_notes", { account }, caller);
      expect((toolResult(listed.body)?.structuredContent as { total: number }).total, caller.user).toBe(1);
    }
  }, TIMEOUT);

  it("applies the same scoping to resources", async () => {
    const account = uniqueAccount("ResourceScope");
    const note = await createNote(40, account, "Resource secret", "call", ALICE);

    const asBob = await readResource(41, `note://${note.id}`, BOB);
    expect(asBob.body?.error !== undefined, asBob.raw).toBe(true);
    expect(asBob.raw).not.toContain("Resource secret");

    const bobsList = await listResources(42, BOB);
    expect(bobsList.raw).not.toContain(note.id);

    const alicesRead = await readResource(43, `note://${note.id}`, ALICE);
    expect(alicesRead.raw).toContain("Resource secret");
  }, TIMEOUT);

  it("ignores a company or user id smuggled into a tool call", async () => {
    const account = uniqueAccount("Smuggle");
    const note = await createNote(50, account, "Not for Carol", "call", ALICE);
    // Extra fields are not part of any tool's input. Whatever they say, Carol still acts as Carol.
    const attempt = await callTool(51, "get_note", { id: note.id, orgId: ALICE.org, userId: ALICE.user }, CAROL);
    expect(toolResult(attempt.body)?.isError !== false, attempt.raw).toBe(true);
    expect(attempt.raw).not.toContain("Not for Carol");
  }, TIMEOUT);
});
