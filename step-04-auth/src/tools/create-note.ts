import type { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import { accountField, categoryField, noteSchema, textField } from "../notes/schemas";
import type { NoteStore } from "../notes/store";
import { type ResourceNotifier, notifyResourcesChanged } from "../notify";
import { storageUnavailable } from "./errors";

export function registerCreateNote(server: McpServer, store: NoteStore, notifier: ResourceNotifier): void {
  server.registerTool(
    "create_note",
    {
      title: "Create an account note",
      description:
        "Saves a new note about a customer account, such as a call, a meeting or a follow-up, " +
        "and returns the saved note including its generated id. " +
        "Every call creates a new note: it never edits an existing one, so calling it twice saves two notes. " +
        "To see notes that already exist use list_notes; to remove one use delete_note.",
      inputSchema: z.object({
        account: accountField,
        text: textField,
        category: categoryField
          .default("other")
          .describe("What kind of interaction the note records: call, meeting, follow_up or other. Defaults to other."),
      }),
      outputSchema: z.object({ note: noteSchema }),
      // Writes data, but never overwrites or removes any: not destructive, and not
      // idempotent because each call adds another note.
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async ({ account, text, category }) => {
      try {
        const note = await store.create({ account, text, category });
        // The note is saved, so this call has succeeded. Tell listening clients that the
        // resource list changed; a failed notification is logged and never fails the tool.
        await notifyResourcesChanged(notifier);
        return {
          content: [
            {
              type: "text",
              text: `Created note ${note.id} for ${note.account} (category: ${note.category}).`,
            },
          ],
          structuredContent: { note },
        };
      } catch (error) {
        return storageUnavailable("create_note", error);
      }
    },
  );
}
