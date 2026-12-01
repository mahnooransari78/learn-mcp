import type { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import { MAX_ACCOUNT_LENGTH, NOTE_CATEGORIES, noteSummarySchema } from "../notes/schemas";
import type { NoteStore } from "../notes/store";
import { storageUnavailable } from "./errors";

const MAX_LIMIT = 50;
const DEFAULT_LIMIT = 20;

export function registerListNotes(server: McpServer, store: NoteStore): void {
  server.registerTool(
    "list_notes",
    {
      title: "List account notes",
      description:
        "Lists saved account notes, newest first, optionally narrowed to one customer account and/or one category. " +
        "Returns each note's id, account, category and creation time, but not the note text: " +
        "use get_note with an id to read the full text. " +
        "Returns at most `limit` notes and reports the total that matched. " +
        "Read-only: it does not change any note. To save a note use create_note; to remove one use delete_note.",
      inputSchema: z.object({
        account: z
          .string()
          .trim()
          .min(1)
          .max(MAX_ACCOUNT_LENGTH)
          .optional()
          .describe(
            'Only list notes for this customer account, for example "Karachi Foods". ' +
              "Matches the whole account name, ignoring upper and lower case. Optional; omit to include every account.",
          ),
        category: z
          .enum(NOTE_CATEGORIES)
          .optional()
          .describe("Only list notes of this category. Optional; omit to include every category."),
        limit: z
          .number()
          .int()
          .min(1)
          .max(MAX_LIMIT)
          .default(DEFAULT_LIMIT)
          .describe(`Maximum number of notes to return, 1 to ${MAX_LIMIT}. Defaults to ${DEFAULT_LIMIT}.`),
      }),
      outputSchema: z.object({
        notes: z.array(noteSummarySchema),
        returned: z.number().int().describe("How many notes are in `notes`."),
        total: z.number().int().describe("How many notes matched the filters in all."),
        truncated: z.boolean().describe("True when more notes matched than `limit` allowed. Raise limit or add filters."),
        scanComplete: z
          .boolean()
          .describe("False when the store holds more notes than one scan covers, so some may not have been checked."),
      }),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ account, category, limit }) => {
      try {
        const { notes: all, complete } = await store.list();

        const wantedAccount = account?.toLowerCase();
        const matched = all
          .filter((note) => (wantedAccount ? note.account.toLowerCase() === wantedAccount : true))
          .filter((note) => (category ? note.category === category : true))
          // Newest first. KV lists keys alphabetically, so we sort ourselves.
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));

        const notes = matched.slice(0, limit);
        const output = {
          notes,
          returned: notes.length,
          total: matched.length,
          truncated: matched.length > notes.length,
          scanComplete: complete,
        };

        let text: string;
        if (notes.length === 0) {
          text =
            all.length === 0
              ? "No notes have been saved yet. Use create_note to add one."
              : "No notes matched those filters. Try again without the account or category filter.";
        } else {
          const lines = notes.map((n) => `${n.id} | ${n.account} | ${n.category} | ${n.createdAt}`);
          text =
            `Showing ${notes.length} of ${matched.length} matching notes, newest first ` +
            "(id | account | category | created):\n" +
            lines.join("\n");
          if (output.truncated) text += "\nMore notes matched. Raise limit or add filters to see the rest.";
        }
        if (!complete) {
          text += "\nThe store holds more notes than one scan covers, so some notes may be missing from this list.";
        }

        return { content: [{ type: "text", text }], structuredContent: output };
      } catch (error) {
        return storageUnavailable("list_notes", error);
      }
    },
  );
}
