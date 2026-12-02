import type { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import { idField } from "../notes/schemas";
import type { NoteStore } from "../notes/store";
import { type ResourceNotifier, notifyResourcesChanged } from "../notify";
import { storageUnavailable, toolError } from "./errors";

export function registerDeleteNote(server: McpServer, store: NoteStore, notifier: ResourceNotifier): void {
  server.registerTool(
    "delete_note",
    {
      title: "Delete an account note",
      description:
        "Permanently deletes one saved note by its id. This cannot be undone. " +
        "Returns an error if no note has that id. " +
        "To find an id use list_notes; to read a note before deleting it use get_note.",
      inputSchema: z.object({ id: idField }),
      outputSchema: z.object({
        deleted: z.literal(true),
        id: z.string(),
      }),
      // destructiveHint makes hosts ask the person to confirm. Deleting an already
      // deleted note changes nothing further, so a retry is safe: idempotentHint.
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ id }) => {
      try {
        const existed = await store.delete(id);
        if (!existed) {
          return toolError(
            `No note with id "${id}" exists, so nothing was deleted. ` +
              "It may already have been deleted. Use list_notes to see the ids that exist.",
          );
        }
        // Only a delete that removed a note changes the list, so only it notifies. A failed
        // notification is logged and never turns this successful delete into an error.
        await notifyResourcesChanged(notifier);
        return {
          content: [{ type: "text", text: `Deleted note ${id}.` }],
          structuredContent: { deleted: true as const, id },
        };
      } catch (error) {
        return storageUnavailable("delete_note", error);
      }
    },
  );
}
