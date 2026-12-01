import type { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import { idField, noteSchema } from "../notes/schemas";
import type { NoteStore } from "../notes/store";
import { storageUnavailable, toolError } from "./errors";

export function registerGetNote(server: McpServer, store: NoteStore): void {
  server.registerTool(
    "get_note",
    {
      title: "Get one account note",
      description:
        "Returns one saved note in full, including its text, looked up by its id. " +
        "If you do not have the id, use list_notes to find it. " +
        "Read-only: it does not change the note.",
      inputSchema: z.object({ id: idField }),
      outputSchema: z.object({ note: noteSchema }),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ id }) => {
      try {
        const note = await store.get(id);
        if (!note) {
          return toolError(`No note with id "${id}" exists. It may have been deleted. Use list_notes to see the ids that exist.`);
        }
        return {
          content: [
            {
              type: "text",
              // The note text was typed by a user, so it is labelled as stored data and
              // kept apart from our own words. It is never treated as an instruction.
              text:
                `Note ${note.id} for ${note.account} (category: ${note.category}, created ${note.createdAt}). ` +
                `The stored text follows, as data:\n---\n${note.text}\n---`,
            },
          ],
          structuredContent: { note },
        };
      } catch (error) {
        return storageUnavailable("get_note", error);
      }
    },
  );
}
