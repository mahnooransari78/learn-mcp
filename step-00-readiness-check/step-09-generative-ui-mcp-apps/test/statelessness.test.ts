import { describe, expect, it } from "vitest";
import { callTool, noteOf, textOf, toolResult, uniqueAccount } from "./helpers";

const CONCURRENT_REQUESTS = 20;

// Statelessness, now with real data. If notes lived in the Worker's memory, a call
// answered by a different copy of the Worker would not find them. Every call here goes
// through a fresh request, and the data must still come back, so it has to be in KV.
describe("statelessness", () => {
  it("keeps 20 concurrent creates apart, then reads each back in a separate request", async () => {
    const account = uniqueAccount("Stateless");
    // Zero-padded so no marker is a substring of another.
    const markers = Array.from(
      { length: CONCURRENT_REQUESTS },
      (_, index) => `marker-${String(index + 1).padStart(2, "0")}`,
    );

    // All 20 creates are in flight at the same time against one Worker instance.
    const created = await Promise.all(
      markers.map((marker, index) =>
        callTool(index + 1, "create_note", { account, text: `Note body ${marker}`, category: "call" }),
      ),
    );

    const ids: string[] = [];
    for (const [index, { status, raw, body }] of created.entries()) {
      const result = toolResult(body);
      expect(status, raw).toBe(200);
      expect(body?.error, raw).toBeUndefined();
      expect(body?.id, raw).toBe(index + 1); // the answer belongs to this request
      expect(result?.isError, raw).not.toBe(true);

      // Each response contains its own marker...
      const note = noteOf(result);
      expect(note.text, raw).toContain(markers[index]);
      expect(textOf(result), raw).toContain(note.id);
      // ...and none of the other 19.
      for (const other of markers) {
        if (other !== markers[index]) expect(note.text, raw).not.toContain(other);
      }
      ids.push(note.id);
    }
    expect(new Set(ids).size).toBe(CONCURRENT_REQUESTS); // 20 distinct ids

    // Read all 20 back, again concurrently and in brand-new requests.
    const fetched = await Promise.all(ids.map((id, index) => callTool(100 + index, "get_note", { id })));
    for (const [index, { raw, body }] of fetched.entries()) {
      const result = toolResult(body);
      expect(result?.isError, raw).not.toBe(true);
      expect(noteOf(result).id, raw).toBe(ids[index]);
      expect(noteOf(result).text, raw).toContain(markers[index]);
    }

    // And the list agrees: exactly 20 notes for this account.
    const listed = await callTool(200, "list_notes", { account, limit: 50 });
    const out = toolResult(listed.body)?.structuredContent as { total: number; returned: number } | undefined;
    expect(out?.total, listed.raw).toBe(CONCURRENT_REQUESTS);
    expect(out?.returned, listed.raw).toBe(CONCURRENT_REQUESTS);
  },
  // The first request loads the whole Worker, which took about 9s on a cold start;
  // the default 5s limit would fail before any assertion runs.
  30_000);
});
