/**
 * Plain-text rendering for values that came from company records.
 *
 * React already escapes text nodes, so `<script>` in a customer name is shown as those
 * characters rather than run. This helper closes the remaining display trick: control
 * characters and bidirectional overrides can reorder what a person sees so it differs from
 * what the model read. Removing them keeps the screen and the data in step.
 *
 * Use it for every free-text value (names, references, notes, cities), never
 * `dangerouslySetInnerHTML`. The widget is a viewer, not a renderer of stored markup.
 */

// C0 and C1 controls, except tab and newline.
const CONTROL_CHARACTERS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g;

// Directional formatting characters (U+061C, U+200E/F, U+202A-E, U+2066-9).
const BIDI_CHARACTERS = /[\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/g;

export function displayText(value: string | null | undefined): string {
  if (value === null || value === undefined) return "";
  return value.replace(/\r\n?/g, "\n").replace(CONTROL_CHARACTERS, "").replace(BIDI_CHARACTERS, "");
}
