import {
  type McpServer,
  ProtocolError,
  ProtocolErrorCode,
  ResourceNotFoundError,
  ResourceTemplate,
} from "@modelcontextprotocol/server";
import { NOTE_ID_PATTERN, NOTE_URI_TEMPLATE, noteUri } from "../notes/schemas";
import type { Note, NoteStore } from "../notes/store";

const NOTE_MIME_TYPE = "text/plain";

// Resources have no isError channel like tools do. A callback that wants to fail throws a
// ProtocolError, which the SDK sends as a JSON-RPC error the host application handles.
// Anything else that is thrown would reach the client as an "internal error" with the raw
// message, so storage failures are logged here and replaced by a safe message.
function storageUnavailable(operation: string, error: unknown): ProtocolError {
  console.error(`Notes storage failed during ${operation}:`, error);
  return new ProtocolError(
    ProtocolErrorCode.InternalError,
    "The notes storage is temporarily unavailable. Try the same request again in a moment.",
  );
}

// The note as the text a host attaches to the conversation. Like get_note, the stored text
// was typed by a user, so it is labelled as data and kept apart from our own words.
function noteText(note: Note): string {
  return (
    `Note ${note.id} for ${note.account} (category: ${note.category}, created ${note.createdAt}). ` +
    `The stored text follows, as data:\n---\n${note.text}\n---`
  );
}

// Publishes every note as a resource at note://{id}. This is a resource TEMPLATE with a
// list callback, so one registration does three jobs:
//   resources/templates/list  advertises the pattern note://{id}
//   resources/list            lists one resource per saved note (the `list` callback)
//   resources/read            returns one note's content (the read callback)
// The notes themselves stay in KV: nothing here keeps data between requests.
export function registerNoteResources(server: McpServer, store: NoteStore): void {
  server.registerResource(
    "note",
    new ResourceTemplate(NOTE_URI_TEMPLATE, {
      list: async () => {
        try {
          const { notes } = await store.list();
          // Newest first, so a host's picker shows the latest notes at the top. This
          // lists at most one KV page (1000 notes), the same limit list_notes has.
          const newestFirst = [...notes].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
          return {
            resources: newestFirst.map((note) => ({
              uri: noteUri(note.id),
              name: note.id,
              title: `${note.account} (${note.category})`,
              description: `A ${note.category} note about ${note.account}, created ${note.createdAt}.`,
              mimeType: NOTE_MIME_TYPE,
              annotations: { lastModified: note.createdAt },
            })),
          };
        } catch (error) {
          throw storageUnavailable("resources/list", error);
        }
      },
    }),
    {
      title: "Account note",
      description:
        "One saved note about a customer account, with its account, category, creation time and full text. " +
        "The uri is note://<id>, where the id comes from list_notes, create_note or the resource list.",
      mimeType: NOTE_MIME_TYPE,
    },
    async (uri, { id }) => {
      // The id is client-controlled input. A template variable can be an array, and it can
      // be anything that fits between "note://" and the next slash, so check it against
      // the exact shape of an id before it goes anywhere near storage.
      const noteId = String(id);
      if (!NOTE_ID_PATTERN.test(noteId)) {
        throw new ProtocolError(
          ProtocolErrorCode.InvalidParams,
          `"${noteId.slice(0, 80)}" is not a valid note id. A note resource URI looks like note://note_a1b2c3d4e5f6.`,
          { uri: uri.href },
        );
      }

      let note: Note | null;
      try {
        note = await store.get(noteId);
      } catch (error) {
        throw storageUnavailable("resources/read", error);
      }

      // A missing note is an error, never an empty contents array: an empty array could
      // also mean "exists but has no content". The spec's code for this is -32602.
      if (!note) throw new ResourceNotFoundError(uri.href);

      return {
        contents: [{ uri: uri.href, mimeType: NOTE_MIME_TYPE, text: noteText(note) }],
      };
    },
  );
}
