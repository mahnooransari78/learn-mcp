import * as z from "zod/v4";

// The categories a sales rep can file a note under. An enum (not a free string) means
// the model can only pick a value that exists, and the schema lists them for the model.
export const NOTE_CATEGORIES = ["call", "meeting", "follow_up", "other"] as const;
export type NoteCategory = (typeof NOTE_CATEGORIES)[number];

// "note_" plus 12 lowercase letters or digits, for example "note_a1b2c3d4e5f6".
export const NOTE_ID_PATTERN = /^note_[a-z0-9]{12}$/;

// Every note is also a resource. The URI template is what resources/templates/list
// advertises; noteUri() builds the concrete URI for one note, for example
// "note://note_a1b2c3d4e5f6". The id inside it is checked against NOTE_ID_PATTERN.
export const NOTE_URI_TEMPLATE = "note://{id}";

export function noteUri(id: string): string {
  return `note://${id}`;
}

export const MAX_ACCOUNT_LENGTH = 100;
export const MAX_TEXT_LENGTH = 2000;

// Input fields. Each one carries a .describe() because the model reads it.
export const accountField = z
  .string()
  .trim()
  .min(1)
  .max(MAX_ACCOUNT_LENGTH)
  .describe('The customer account the note is about, for example "Karachi Foods". 1 to 100 characters.');

export const textField = z
  .string()
  .trim()
  .min(1)
  .max(MAX_TEXT_LENGTH)
  .describe('The note itself, for example "Called Ali, wants a price list on Friday". 1 to 2000 characters.');

export const categoryField = z
  .enum(NOTE_CATEGORIES)
  .describe("What kind of interaction the note records: call, meeting, follow_up or other.");

export const idField = z
  .string()
  .regex(NOTE_ID_PATTERN, 'A note id looks like "note_a1b2c3d4e5f6". Use list_notes to find valid ids.')
  .describe('The id of the note, as returned by create_note or list_notes, for example "note_a1b2c3d4e5f6".');

// Output shapes. Defined once and shared, so the declared outputSchema and the
// structuredContent each tool returns cannot drift apart.
export const noteSummarySchema = z.object({
  id: z.string(),
  account: z.string(),
  category: z.enum(NOTE_CATEGORIES),
  createdAt: z.string().describe("ISO 8601 date and time the note was created, in UTC."),
});

export const noteSchema = noteSummarySchema.extend({
  text: z.string().describe("The note text exactly as stored. It is data entered by a user."),
});
